package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	"modl-go/internal/config"
	"modl-go/internal/email"
	"modl-go/internal/httpx"
	"modl-go/internal/models"
	"modl-go/internal/modules/role"
	"modl-go/internal/realtime"

	"github.com/go-chi/chi/v5"
	"github.com/go-webauthn/webauthn/webauthn"
	"golang.org/x/crypto/bcrypt"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const sessionRefreshThresholdMs = 10 * 60 * 1000

type Handler struct {
	db           *sql.DB
	cfg          *config.Config
	mailer       *email.Sender
	roles        *role.Handler
	hub          *realtime.Hub
	loginLimiter *httpx.AuthRateLimiter
	codeLimiter  *httpx.AuthRateLimiter
	linkLimiter  *httpx.AuthRateLimiter
}

func NewHandler(db *sql.DB, cfg *config.Config, mailer *email.Sender, roles *role.Handler) *Handler {
	return &Handler{
		db:           db,
		cfg:          cfg,
		mailer:       mailer,
		roles:        roles,
		loginLimiter: httpx.NewAuthRateLimiter(20, 5*time.Minute),
		codeLimiter:  httpx.NewAuthRateLimiter(8, 5*time.Minute),
		linkLimiter:  httpx.NewAuthRateLimiter(12, 5*time.Minute),
	}
}

func (h *Handler) SetHub(hub *realtime.Hub) {
	h.hub = hub
}

func (h *Handler) IsAuthorizedForServer(ctx context.Context, srv *models.Server, emailAddr string) bool {
	if h.roles == nil || srv == nil {
		return true
	}
	return h.roles.IsAuthorizedEmail(ctx, srv, emailAddr)
}

func (h *Handler) RevokeToken(ctx context.Context, serverID, token string) {
	_, _ = h.db.ExecContext(ctx, `DELETE FROM sessions WHERE server_id = ? AND id = ?`, serverID, token)
}

func (h *Handler) RegisterPanelAuthRoutes(r chi.Router) {
	r.Get("/capabilities", h.getCapabilities)
	r.Get("/presence", h.presence)
	r.Post("/send-email-code", h.sendEmailCode)
	r.Post("/verify-email-code", h.verifyEmailCode)
	r.Post("/login-password", h.loginPassword)
	r.Post("/link", h.consumeLoginLink)
	r.Post("/password", h.updatePassword)
	r.Get("/security-status", h.getSecurityStatus)
	r.Post("/logout", h.logout)
	r.Get("/me", h.getCurrentUser)
	r.Patch("/profile", h.updateProfile)
	r.Post("/email/send-code", h.sendEmailChangeCode)
	r.Patch("/email", h.updateEmail)
	r.Get("/sessions", h.getSessions)
	r.Delete("/sessions", h.revokeAllSessions)
	r.Delete("/sessions/{publicId}", h.revokeSession)
	r.Get("/permissions", h.getUserPermissions)

	r.Route("/webauthn", func(r chi.Router) {
		r.Post("/register/options", h.webauthnRegisterOptions)
		r.Post("/register/verify", h.webauthnRegisterVerify)
		r.Get("/credentials", h.webauthnListCredentials)
		r.Patch("/credentials/{id}", h.webauthnRenameCredential)
		r.Delete("/credentials/{id}", h.webauthnDeleteCredential)
		r.Post("/login/start", h.webauthnLoginStart)
		r.Post("/login/options", h.webauthnLoginOptions)
		r.Post("/login/verify", h.webauthnLoginVerify)
	})
}

func (h *Handler) getCapabilities(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	smtpConfigured := h.mailer != nil && h.mailer.IsConfigured()
	if srv == nil {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{
			"serverExists":      false,
			"smtpConfigured":    smtpConfigured,
			"passkeysSupported": true,
			"passwordSupported": true,
		})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"serverExists":      true,
		"serverName":        srv.ServerName,
		"domain":            srv.CustomDomain,
		"smtpConfigured":    smtpConfigured,
		"passkeysSupported": true,
		"passwordSupported": true,
	})
}

func (h *Handler) loginPassword(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Server not found")
		return
	}
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request")
		return
	}
	em := strings.ToLower(strings.TrimSpace(body.Email))
	pw := body.Password
	if !h.loginLimiter.Allow("pw:" + httpx.GetClientIP(r) + ":" + em) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many sign-in attempts; please wait a few minutes")
		return
	}
	if em == "" || pw == "" || !h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{
			Success: false,
			Message: "Invalid email or password",
		})
		return
	}

	var storedHash string
	_ = h.db.QueryRowContext(r.Context(),
		`SELECT COALESCE(password_hash, '') FROM staff WHERE server_id = ? AND LOWER(email) = ? LIMIT 1`,
		srv.ID, em,
	).Scan(&storedHash)

	authenticated := false
	if storedHash != "" {
		if bcrypt.CompareHashAndPassword([]byte(storedHash), []byte(pw)) == nil {
			authenticated = true
		}
	} else if h.roles.IsSuperAdmin(srv, em) && h.cfg != nil && strings.TrimSpace(h.cfg.BootstrapAdminPassword) != "" {
		if subtle.ConstantTimeCompare([]byte(pw), []byte(h.cfg.BootstrapAdminPassword)) == 1 {
			authenticated = true
		}
	}

	if !authenticated {
		msg := "Invalid email or password"
		if storedHash == "" && (h.cfg == nil || strings.TrimSpace(h.cfg.BootstrapAdminPassword) == "") {
			msg = "No password set for this account yet — sign in once with Email OTP or Passkey, then set a password in Account Security."
		}
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{
			Success: false,
			Message: msg,
		})
		return
	}

	sess, err := h.CreateSession(r.Context(), srv.ID, em, httpx.GetClientIP(r), r.UserAgent())
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create session")
		return
	}
	http.SetCookie(w, httpx.CreateSessionCookie(h.cfg, sess.ID))
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{
		Success: true,
		Message: "Authenticated successfully",
	})
}

func (h *Handler) updatePassword(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if srv == nil || emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request")
		return
	}
	if len(body.NewPassword) < 8 {
		httpx.WriteError(w, r, http.StatusBadRequest, "Password must be at least 8 characters")
		return
	}
	em := strings.ToLower(strings.TrimSpace(emailAddr))
	var existingHash string
	_ = h.db.QueryRowContext(r.Context(),
		`SELECT COALESCE(password_hash, '') FROM staff WHERE server_id = ? AND LOWER(email) = ? LIMIT 1`,
		srv.ID, em,
	).Scan(&existingHash)

	if existingHash != "" {
		if bcrypt.CompareHashAndPassword([]byte(existingHash), []byte(body.CurrentPassword)) != nil {
			httpx.WriteError(w, r, http.StatusUnauthorized, "Current password is incorrect")
			return
		}
	}

	hashed, err := bcrypt.GenerateFromPassword([]byte(body.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to hash password")
		return
	}

	h.ensureStaffRowForUser(r.Context(), srv, em)
	_, err = h.db.ExecContext(r.Context(),
		`UPDATE staff SET password_hash = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`,
		string(hashed), httpx.NowMs(), srv.ID, em,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to save password")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true, "message": "Password updated"})
}

func (h *Handler) getSecurityStatus(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if srv == nil || emailAddr == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Not authenticated")
		return
	}
	em := strings.ToLower(strings.TrimSpace(emailAddr))
	var existingHash, mcUUID, mcUser string
	_ = h.db.QueryRowContext(r.Context(),
		`SELECT COALESCE(password_hash, ''), COALESCE(assigned_minecraft_uuid, ''), COALESCE(assigned_minecraft_username, '') FROM staff WHERE server_id = ? AND LOWER(email) = ? LIMIT 1`,
		srv.ID, em,
	).Scan(&existingHash, &mcUUID, &mcUser)
	var passkeyCount int
	_ = h.db.QueryRowContext(r.Context(),
		`SELECT COUNT(*) FROM webauthn_credentials WHERE server_id = ? AND LOWER(email) = ?`,
		srv.ID, em,
	).Scan(&passkeyCount)

	hasPassword := existingHash != "" || (h.roles.IsSuperAdmin(srv, em) && h.cfg != nil && strings.TrimSpace(h.cfg.BootstrapAdminPassword) != "")
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"hasPassword":       hasPassword,
		"passkeyCount":      passkeyCount,
		"minecraftUuid":     mcUUID,
		"minecraftUsername": mcUser,
		"isSuperAdmin":      h.roles.IsSuperAdmin(srv, em),
	})
}

func (h *Handler) ensureStaffRowForUser(ctx context.Context, srv *models.Server, emailAddr string) {
	em := strings.ToLower(strings.TrimSpace(emailAddr))
	if srv == nil || em == "" {
		return
	}
	var cnt int
	_ = h.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM staff WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, em).Scan(&cnt)
	if cnt > 0 {
		return
	}
	if h.roles.IsSuperAdmin(srv, em) {
		now := httpx.NowMs()
		uname := strings.Split(em, "@")[0]
		if uname == "" {
			uname = "Admin"
		}
		_, _ = h.db.ExecContext(ctx, `
			INSERT INTO staff (id, server_id, email, username, role_id, language, date_format, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, 'en', 'MM/dd/yyyy', ?, ?)
			ON CONFLICT(server_id, email) DO NOTHING`,
			httpx.NewID(), srv.ID, em, uname, role.SuperAdminRoleID, now, now,
		)
	}
}

func (h *Handler) CreateSession(ctx context.Context, serverID, emailAddr, ip, ua string) (*models.AuthSession, error) {
	now := httpx.NowMs()
	pubID := httpx.NewID()
	sess := &models.AuthSession{
		ID:        httpx.RandomToken(32),
		ServerID:  serverID,
		Email:     strings.ToLower(strings.TrimSpace(emailAddr)),
		CreatedAt: now,
		ExpiresAt: now + h.cfg.SessionDurationSec*1000,
		IPAddress: ip,
		UserAgent: ua,
	}
	_, err := h.db.ExecContext(ctx, `
		INSERT INTO sessions (id, public_id, server_id, email, created_at, expires_at, ip_address, user_agent)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		sess.ID, pubID, sess.ServerID, sess.Email, sess.CreatedAt, sess.ExpiresAt, sess.IPAddress, sess.UserAgent,
	)
	if err != nil {
		return nil, err
	}
	return sess, nil
}

func (h *Handler) FindAndRefresh(ctx context.Context, serverID, token string) (*models.AuthSession, error) {
	now := httpx.NowMs()
	var s models.AuthSession
	err := h.db.QueryRowContext(ctx, `
		SELECT id, server_id, email, created_at, expires_at, ip_address, user_agent
		FROM sessions WHERE id = ? AND server_id = ? AND expires_at > ? LIMIT 1`,
		token, serverID, now,
	).Scan(&s.ID, &s.ServerID, &s.Email, &s.CreatedAt, &s.ExpiresAt, &s.IPAddress, &s.UserAgent)
	if err != nil {
		return nil, err
	}
	newExp := now + h.cfg.SessionDurationSec*1000
	if newExp-s.ExpiresAt >= sessionRefreshThresholdMs {
		_, _ = h.db.ExecContext(ctx, `UPDATE sessions SET expires_at = ? WHERE id = ?`, newExp, s.ID)
		s.ExpiresAt = newExp
	}
	return &s, nil
}

func (h *Handler) sendEmailCode(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PanelSendEmailCodeRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	em := strings.ToLower(strings.TrimSpace(req.Email))
	if !h.codeLimiter.Allow("otp-send:" + httpx.GetClientIP(r) + ":" + em) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many verification code requests; please wait a few minutes")
		return
	}
	if h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
		code := httpx.GenerateNumericCode(6)
		hash := httpx.HashOneTimeCode(code, h.cfg.AuthCodeHashSecret)
		exp := time.Now().Add(5 * time.Minute).UnixMilli()
		if _, err := h.db.ExecContext(r.Context(), `
			INSERT INTO auth_codes (server_id, email, code_hash, failed_attempts, expires_at)
			VALUES (?, ?, ?, 0, ?)
			ON CONFLICT(server_id, email) DO UPDATE SET code_hash=excluded.code_hash, failed_attempts=0, expires_at=excluded.expires_at`,
			srv.ID, em, hash, exp,
		); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to issue verification code")
			return
		}
		_ = h.mailer.SendAuthCode(em, srv.ServerName, code)
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{
		Success: true,
		Message: "If that email is registered, a verification code has been sent.",
	})
}

func (h *Handler) verifyEmailCode(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PanelVerifyEmailCodeRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	em := strings.ToLower(strings.TrimSpace(req.Email))
	if !h.loginLimiter.Allow("otp-verify:" + httpx.GetClientIP(r) + ":" + em) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many verification attempts; please wait a few minutes")
		return
	}
	var hash string
	var attempts int
	var exp int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT code_hash, failed_attempts, expires_at FROM auth_codes WHERE server_id = ? AND email = ? LIMIT 1`,
		srv.ID, em).Scan(&hash, &attempts, &exp)
	if err != nil || exp < httpx.NowMs() || attempts >= 5 {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Invalid or expired verification code"})
		return
	}
	if !httpx.VerifyOneTimeCode(strings.TrimSpace(req.Code), hash, h.cfg.AuthCodeHashSecret) {
		_, _ = h.db.ExecContext(r.Context(), `UPDATE auth_codes SET failed_attempts = failed_attempts + 1 WHERE server_id = ? AND email = ?`, srv.ID, em)
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Invalid verification code"})
		return
	}
	if !h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
		_, _ = h.db.ExecContext(r.Context(), `DELETE FROM auth_codes WHERE server_id = ? AND email = ?`, srv.ID, em)
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Account is no longer authorized"})
		return
	}
	if _, err := h.db.ExecContext(r.Context(), `DELETE FROM auth_codes WHERE server_id = ? AND email = ?`, srv.ID, em); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to consume verification code")
		return
	}

	sess, err := h.CreateSession(r.Context(), srv.ID, em, httpx.GetClientIP(r), r.UserAgent())
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create session")
		return
	}
	http.SetCookie(w, httpx.CreateSessionCookie(h.cfg, sess.ID))
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{
		Success: true,
		Message: "Authenticated successfully",
	})
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	curEmail := httpx.GetSessionEmail(r)
	for _, c := range r.Cookies() {
		if c.Name == h.cfg.SessionCookieName && c.Value != "" && srv != nil {
			_, _ = h.db.ExecContext(r.Context(), `DELETE FROM sessions WHERE server_id = ? AND id = ?`, srv.ID, c.Value)
		}
	}
	if h.hub != nil && srv != nil && curEmail != "" {
		h.hub.DisconnectEmail(srv.ID, curEmail)
	}
	httpx.WriteExpiredSessionCookies(w, h.cfg)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{Success: true, Message: "Logged out successfully"})
}

func (h *Handler) getCurrentUser(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	var id, username, roleID, mcUser, lang, df string
	err := h.db.QueryRowContext(r.Context(), `
		SELECT id, username, role_id, assigned_minecraft_username, language, date_format
		FROM staff WHERE server_id = ? AND LOWER(email) = ? LIMIT 1`,
		srv.ID, strings.ToLower(emailAddr)).Scan(&id, &username, &roleID, &mcUser, &lang, &df)
	if err != nil {
		if h.roles.IsSuperAdmin(srv, emailAddr) {
			id = role.SuperAdminRoleID
			username = strings.Split(emailAddr, "@")[0]
			roleID = "Super Admin"
			lang = "en"
			df = "MM/dd/yyyy"
		} else {
			httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
			return
		}
	} else {
		var rName string
		if h.db.QueryRowContext(r.Context(), `SELECT name FROM staff_roles WHERE server_id = ? AND id = ?`, srv.ID, roleID).Scan(&rName) == nil && rName != "" {
			roleID = rName
		}
		if h.roles.IsSuperAdmin(srv, emailAddr) {
			roleID = "Super Admin"
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelProfileResponse{
		Id:                &id,
		Email:             emailAddr,
		Username:          username,
		Role:              roleID,
		MinecraftUsername: mcUser,
		Language:          lang,
		DateFormat:        df,
	})
}

func (h *Handler) updateProfile(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	var req modlv1.PanelUpdateProfileRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	normEmail := strings.ToLower(strings.TrimSpace(emailAddr))
	now := httpx.NowMs()
	h.ensureStaffRowForUser(r.Context(), srv, emailAddr)
	if req.Username != nil {
		if _, err := h.db.ExecContext(r.Context(), `UPDATE staff SET username = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`,
			strings.TrimSpace(*req.Username), now, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update profile")
			return
		}
	}
	if req.Language != nil {
		if _, err := h.db.ExecContext(r.Context(), `UPDATE staff SET language = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`,
			strings.TrimSpace(*req.Language), now, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update profile")
			return
		}
	}
	if req.DateFormat != nil {
		if _, err := h.db.ExecContext(r.Context(), `UPDATE staff SET date_format = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`,
			strings.TrimSpace(*req.DateFormat), now, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update profile")
			return
		}
	}
	h.getCurrentUser(w, r)
}

func emailChangeCodeKey(curEmail, newEmail string) string {
	return "change:" + strings.ToLower(strings.TrimSpace(curEmail)) + "->" + strings.ToLower(strings.TrimSpace(newEmail))
}

func (h *Handler) sendEmailChangeCode(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	curEmail := httpx.GetSessionEmail(r)
	if curEmail == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	var req modlv1.PanelUpdateEmailRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	newEmail := strings.ToLower(strings.TrimSpace(req.NewEmail))
	if newEmail == "" || !strings.Contains(newEmail, "@") {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid email address")
		return
	}
	if strings.EqualFold(curEmail, newEmail) {
		httpx.WriteError(w, r, http.StatusBadRequest, "New email matches current email")
		return
	}
	if h.roles.IsAuthorizedEmail(r.Context(), srv, newEmail) {
		httpx.WriteError(w, r, http.StatusConflict, "Email address is already in use")
		return
	}
	code := httpx.GenerateNumericCode(6)
	hash := httpx.HashOneTimeCode(code, h.cfg.AuthCodeHashSecret)
	exp := time.Now().Add(5 * time.Minute).UnixMilli()
	key := emailChangeCodeKey(curEmail, newEmail)
	if _, err := h.db.ExecContext(r.Context(), `
		INSERT INTO auth_codes (server_id, email, code_hash, failed_attempts, expires_at)
		VALUES (?, ?, ?, 0, ?)
		ON CONFLICT(server_id, email) DO UPDATE SET code_hash=excluded.code_hash, failed_attempts=0, expires_at=excluded.expires_at`,
		srv.ID, key, hash, exp,
	); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to issue verification code")
		return
	}
	_ = h.mailer.SendAuthCode(newEmail, srv.ServerName, code)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{Success: true, Message: "Verification code sent"})
}

func (h *Handler) updateEmail(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	curEmail := httpx.GetSessionEmail(r)
	if curEmail == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	var req modlv1.PanelUpdateEmailWithCodeRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	newEmail := strings.ToLower(strings.TrimSpace(req.NewEmail))
	if newEmail == "" || !strings.Contains(newEmail, "@") {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid email address")
		return
	}
	if !strings.EqualFold(curEmail, newEmail) && h.roles.IsAuthorizedEmail(r.Context(), srv, newEmail) {
		httpx.WriteError(w, r, http.StatusConflict, "Email address is already in use")
		return
	}

	key := emailChangeCodeKey(curEmail, newEmail)
	var hash string
	var attempts int
	var exp int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT code_hash, failed_attempts, expires_at FROM auth_codes WHERE server_id = ? AND email = ?`,
		srv.ID, key,
	).Scan(&hash, &attempts, &exp)
	if err != nil || exp < httpx.NowMs() || attempts >= 5 {
		httpx.WriteProto(w, r, http.StatusBadRequest, &modlv1.PanelAuthResponse{Success: false, Message: "Invalid or expired code"})
		return
	}
	if !httpx.VerifyOneTimeCode(strings.TrimSpace(req.Code), hash, h.cfg.AuthCodeHashSecret) {
		_, _ = h.db.ExecContext(r.Context(), `UPDATE auth_codes SET failed_attempts = failed_attempts + 1 WHERE server_id = ? AND email = ?`, srv.ID, key)
		httpx.WriteProto(w, r, http.StatusBadRequest, &modlv1.PanelAuthResponse{Success: false, Message: "Invalid or expired code"})
		return
	}

	tx, err := h.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
		return
	}
	defer func() { _ = tx.Rollback() }()

	normCur := strings.ToLower(strings.TrimSpace(curEmail))
	now := httpx.NowMs()
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM auth_codes WHERE server_id = ? AND email = ?`, srv.ID, key); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE staff SET email = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`, newEmail, now, srv.ID, normCur); err != nil {
		httpx.WriteError(w, r, http.StatusConflict, "Email address is already in use")
		return
	}
	if strings.EqualFold(srv.AdminEmail, curEmail) {
		if _, err := tx.ExecContext(r.Context(), `UPDATE servers SET admin_email = ?, updated_at = ? WHERE id = ?`, newEmail, now, srv.ID); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
			return
		}
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE sessions SET email = ? WHERE server_id = ? AND LOWER(email) = ?`, newEmail, srv.ID, normCur); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE webauthn_credentials SET email = ?, user_handle = ? WHERE server_id = ? AND LOWER(email) = ?`, newEmail, newEmail, srv.ID, normCur); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update email")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{Success: true, Message: "Email updated successfully"})
}

func (h *Handler) getSessions(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	curSess := httpx.GetSession(r)
	if curSess == nil {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	rows, err := h.db.QueryContext(r.Context(), `
		SELECT id, public_id, ip_address, user_agent, created_at, expires_at
		FROM sessions WHERE server_id = ? AND LOWER(email) = ? AND expires_at > ? ORDER BY created_at DESC`,
		srv.ID, strings.ToLower(curSess.Email), httpx.NowMs())
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to list sessions")
		return
	}
	defer rows.Close()
	var list []*modlv1.PanelSessionInfoResponse
	for rows.Next() {
		var id, pubID, ip, ua string
		var created, exp int64
		if rows.Scan(&id, &pubID, &ip, &ua, &created, &exp) == nil {
			cStr := time.UnixMilli(created).UTC().Format(time.RFC3339)
			eStr := time.UnixMilli(exp).UTC().Format(time.RFC3339)
			if pubID == "" {
				pubID = httpx.HashTokenSHA256(id)[:16]
			}
			list = append(list, &modlv1.PanelSessionInfoResponse{
				Id:        pubID,
				IpAddress: ip,
				UserAgent: ua,
				CreatedAt: &cStr,
				ExpiresAt: &eStr,
				IsCurrent: id == curSess.ID,
			})
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelSessionsResponse{Sessions: list})
}

func (h *Handler) revokeSession(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	pubID := strings.TrimSpace(chi.URLParam(r, "publicId"))
	if len(pubID) < 8 || len(pubID) > 64 {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid session ID")
		return
	}
	res, err := h.db.ExecContext(r.Context(),
		`DELETE FROM sessions WHERE server_id = ? AND LOWER(email) = ? AND public_id = ? AND public_id != ''`,
		srv.ID, strings.ToLower(emailAddr), pubID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke session")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// Fallback for legacy rows created before public_id existed: match exact sha256 prefix
		rows, qErr := h.db.QueryContext(r.Context(),
			`SELECT id FROM sessions WHERE server_id = ? AND LOWER(email) = ? AND public_id = ''`,
			srv.ID, strings.ToLower(emailAddr))
		if qErr == nil {
			var matchedID string
			for rows.Next() {
				var sid string
				if rows.Scan(&sid) == nil && httpx.HashTokenSHA256(sid)[:16] == pubID {
					matchedID = sid
					break
				}
			}
			_ = rows.Close()
			if matchedID != "" {
				_, _ = h.db.ExecContext(r.Context(), `DELETE FROM sessions WHERE server_id = ? AND id = ?`, srv.ID, matchedID)
			} else {
				httpx.WriteError(w, r, http.StatusNotFound, "Session not found")
				return
			}
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{Success: true, Message: "Session revoked"})
}

func (h *Handler) revokeAllSessions(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelAuthResponse{Success: false, Message: "Not authenticated"})
		return
	}
	if _, err := h.db.ExecContext(r.Context(), `DELETE FROM sessions WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, strings.ToLower(emailAddr)); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke sessions")
		return
	}
	if h.hub != nil {
		h.hub.DisconnectEmail(srv.ID, emailAddr)
	}
	httpx.WriteExpiredSessionCookies(w, h.cfg)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelAuthResponse{Success: true, Message: "All sessions revoked"})
}

func (h *Handler) getUserPermissions(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if emailAddr == "" {
		httpx.WriteProto(w, r, http.StatusUnauthorized, &modlv1.PanelPermissionsResponse{})
		return
	}
	perms := h.roles.GetEffectivePermissions(r.Context(), srv, emailAddr)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelPermissionsResponse{Permissions: perms})
}

// --- WebAuthn Passkeys ---

type webAuthnUser struct {
	email string
	creds []webauthn.Credential
}

func (u *webAuthnUser) WebAuthnID() []byte                         { return []byte(u.email) }
func (u *webAuthnUser) WebAuthnName() string                       { return u.email }
func (u *webAuthnUser) WebAuthnDisplayName() string                { return u.email }
func (u *webAuthnUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

func (h *Handler) newWebAuthn(r *http.Request, srv *models.Server) (*webauthn.WebAuthn, error) {
	rpID := httpx.NormalizeServerDomain(srv.CustomDomainOverride)
	if rpID == "" {
		rpID = httpx.NormalizeServerDomain(srv.CustomDomain)
	}
	reqHost := httpx.NormalizeServerDomain(r.Host)
	if reqHost != "" && (httpx.IsDevLocalhost(reqHost) && (h.cfg.DevelopmentMode || !h.cfg.CookieSecure)) {
		rpID = reqHost
	} else if rpID == "" {
		rpID = reqHost
	}
	if rpID == "" {
		rpID = "localhost"
	}

	originSet := make(map[string]bool)
	addOrigin := func(o string) {
		o = strings.TrimRight(strings.TrimSpace(o), "/")
		if o != "" {
			originSet[o] = true
		}
	}
	addOrigin("https://" + rpID)
	if !h.cfg.CookieSecure || h.cfg.DevelopmentMode || httpx.IsDevLocalhost(rpID) {
		addOrigin("http://" + rpID)
	}
	if srv.CustomDomain != "" {
		d := httpx.NormalizeServerDomain(srv.CustomDomain)
		addOrigin("https://" + d)
		if !h.cfg.CookieSecure || h.cfg.DevelopmentMode {
			addOrigin("http://" + d)
		}
	}
	if srv.CustomDomainOverride != "" {
		d := httpx.NormalizeServerDomain(srv.CustomDomainOverride)
		addOrigin("https://" + d)
	}
	// Only trust the incoming Origin header if it is already allowlisted by IsOriginAllowed
	if orig := strings.TrimSpace(r.Header.Get("Origin")); orig != "" && httpx.IsOriginAllowed(h.cfg, r, orig) {
		addOrigin(orig)
		if oh := httpx.ExtractOriginHost(orig); oh != "" && (oh == rpID || strings.HasSuffix(oh, "."+rpID)) {
			// valid subdomain of rpID; keep rpID
		} else if oh != "" && httpx.IsDevLocalhost(oh) && (h.cfg.DevelopmentMode || !h.cfg.CookieSecure) {
			rpID = oh
		}
	}

	origins := make([]string, 0, len(originSet))
	for o := range originSet {
		origins = append(origins, o)
	}
	return webauthn.New(&webauthn.Config{
		RPDisplayName: srv.ServerName,
		RPID:          rpID,
		RPOrigins:     origins,
	})
}

func (h *Handler) loadUserCreds(ctx context.Context, serverID, emailAddr string) []webauthn.Credential {
	rows, err := h.db.QueryContext(ctx, `SELECT raw_json FROM webauthn_credentials WHERE server_id = ? AND LOWER(email) = ?`, serverID, strings.ToLower(emailAddr))
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []webauthn.Credential
	for rows.Next() {
		var raw string
		if rows.Scan(&raw) == nil && raw != "" {
			var c webauthn.Credential
			if json.Unmarshal([]byte(raw), &c) == nil {
				out = append(out, c)
			}
		}
	}
	return out
}

func extractWebAuthnPayload(respRaw, credRaw json.RawMessage) string {
	decodeField := func(raw json.RawMessage) string {
		trimmed := strings.TrimSpace(string(raw))
		if trimmed == "" || trimmed == "null" {
			return ""
		}
		if strings.HasPrefix(trimmed, `"`) {
			var s string
			if json.Unmarshal(raw, &s) == nil {
				return strings.TrimSpace(s)
			}
		}
		return trimmed
	}
	if p := decodeField(respRaw); p != "" {
		return p
	}
	return decodeField(credRaw)
}

func (h *Handler) webauthnRegisterOptions(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	em := httpx.GetSessionEmail(r)
	if em == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	wa, err := h.newWebAuthn(r, srv)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	user := &webAuthnUser{email: em, creds: h.loadUserCreds(r.Context(), srv.ID, em)}
	opts, sessData, err := wa.BeginRegistration(user)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	challengeID := httpx.NewID()
	sessBytes, _ := json.Marshal(sessData)
	if _, err := h.db.ExecContext(r.Context(), `INSERT INTO webauthn_challenges (id, server_id, challenge_json, email, expires_at) VALUES (?, ?, ?, ?, ?)`,
		challengeID, srv.ID, string(sessBytes), strings.ToLower(em), time.Now().Add(5*time.Minute).UnixMilli()); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create registration challenge")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"challengeId": challengeID,
		"options":     opts.Response,
	})
}

func (h *Handler) webauthnRegisterVerify(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	em := httpx.GetSessionEmail(r)
	if em == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	var body struct {
		ChallengeID string          `json:"challengeId"`
		Name        string          `json:"name"`
		Response    json.RawMessage `json:"response"`
		Credential  json.RawMessage `json:"credential"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request")
		return
	}
	payload := extractWebAuthnPayload(body.Response, body.Credential)
	if body.ChallengeID == "" || payload == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Missing challenge or credential payload")
		return
	}
	var challJSON string
	var exp int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT challenge_json, expires_at FROM webauthn_challenges WHERE id = ? AND server_id = ? AND LOWER(email) = ?`,
		body.ChallengeID, srv.ID, strings.ToLower(em),
	).Scan(&challJSON, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusBadRequest, "Challenge expired or not found")
		return
	}
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM webauthn_challenges WHERE id = ? AND server_id = ?`, body.ChallengeID, srv.ID)

	var sessData webauthn.SessionData
	if err := json.Unmarshal([]byte(challJSON), &sessData); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid challenge state")
		return
	}
	wa, err := h.newWebAuthn(r, srv)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	user := &webAuthnUser{email: em, creds: h.loadUserCreds(r.Context(), srv.ID, em)}
	fakeReq, _ := http.NewRequest(http.MethodPost, r.URL.String(), strings.NewReader(payload))
	cred, err := wa.FinishRegistration(user, sessData, fakeReq)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, fmt.Sprintf("WebAuthn verification failed: %v", err))
		return
	}
	rawCred, _ := json.Marshal(cred)
	credName := strings.TrimSpace(body.Name)
	if credName == "" {
		credName = "Passkey"
	}
	_, err = h.db.ExecContext(r.Context(), `
		INSERT INTO webauthn_credentials (id, server_id, email, credential_id, public_key_cose, signature_count, user_handle, name, raw_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		httpx.NewID(), srv.ID, strings.ToLower(em), base64.RawURLEncoding.EncodeToString(cred.ID), cred.PublicKey, int64(cred.Authenticator.SignCount), strings.ToLower(em), credName, string(rawCred), httpx.NowMs(),
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to save passkey")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true})
}

func (h *Handler) webauthnListCredentials(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	em := httpx.GetSessionEmail(r)
	if em == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	rows, err := h.db.QueryContext(r.Context(), `SELECT id, name, created_at, COALESCE(last_used_at, 0) FROM webauthn_credentials WHERE server_id = ? AND LOWER(email) = ? ORDER BY created_at DESC`, srv.ID, strings.ToLower(em))
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load credentials")
		return
	}
	defer rows.Close()
	var list []*modlv1.WebAuthnCredentialMetadata
	for rows.Next() {
		var id, name string
		var created, used int64
		if rows.Scan(&id, &name, &created, &used) == nil {
			item := &modlv1.WebAuthnCredentialMetadata{
				Id:        id,
				Name:      name,
				CreatedAt: timestamppb.New(time.UnixMilli(created)),
			}
			if used > 0 {
				item.LastUsedAt = timestamppb.New(time.UnixMilli(used))
			}
			list = append(list, item)
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.WebAuthnCredentialsResponse{Credentials: list})
}

func (h *Handler) webauthnRenameCredential(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	em := httpx.GetSessionEmail(r)
	if em == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	var req modlv1.RenameWebAuthnCredentialRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE webauthn_credentials SET name = ? WHERE id = ? AND server_id = ? AND LOWER(email) = ?`,
		strings.TrimSpace(req.Name), chi.URLParam(r, "id"), srv.ID, strings.ToLower(em))
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to rename credential")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		httpx.WriteError(w, r, http.StatusNotFound, "Credential not found")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.WebAuthnCredentialMutationResponse{Success: true})
}

func (h *Handler) webauthnDeleteCredential(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	em := httpx.GetSessionEmail(r)
	if em == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	res, err := h.db.ExecContext(r.Context(), `DELETE FROM webauthn_credentials WHERE id = ? AND server_id = ? AND LOWER(email) = ?`,
		chi.URLParam(r, "id"), srv.ID, strings.ToLower(em))
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to delete credential")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		httpx.WriteError(w, r, http.StatusNotFound, "Credential not found")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.WebAuthnCredentialMutationResponse{Success: true})
}

func (h *Handler) webauthnLoginStart(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	wa, err := h.newWebAuthn(r, srv)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	opts, sessData, err := wa.BeginDiscoverableLogin()
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	challengeID := httpx.NewID()
	b, _ := json.Marshal(sessData)
	if _, err := h.db.ExecContext(r.Context(), `INSERT INTO webauthn_challenges (id, server_id, challenge_json, email, expires_at) VALUES (?, ?, ?, '', ?)`,
		challengeID, srv.ID, string(b), time.Now().Add(5*time.Minute).UnixMilli()); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create login challenge")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"challengeId": challengeID,
		"options":     opts.Response,
	})
}

func (h *Handler) webauthnLoginOptions(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var body struct {
		Email string `json:"email"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request")
		return
	}
	em := strings.ToLower(strings.TrimSpace(body.Email))
	if em == "" || !h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"hasPasskeys": false})
		return
	}
	creds := h.loadUserCreds(r.Context(), srv.ID, em)
	if len(creds) == 0 {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"hasPasskeys": false})
		return
	}
	wa, err := h.newWebAuthn(r, srv)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	user := &webAuthnUser{email: em, creds: creds}
	opts, sessData, err := wa.BeginLogin(user)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	challengeID := httpx.NewID()
	b, _ := json.Marshal(sessData)
	if _, err := h.db.ExecContext(r.Context(), `INSERT INTO webauthn_challenges (id, server_id, challenge_json, email, expires_at) VALUES (?, ?, ?, ?, ?)`,
		challengeID, srv.ID, string(b), em, time.Now().Add(5*time.Minute).UnixMilli()); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create login challenge")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"hasPasskeys": true,
		"challengeId": challengeID,
		"options":     opts.Response,
	})
}

func (h *Handler) webauthnLoginVerify(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var body struct {
		ChallengeID string          `json:"challengeId"`
		Response    json.RawMessage `json:"response"`
		Credential  json.RawMessage `json:"credential"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request")
		return
	}
	payload := extractWebAuthnPayload(body.Response, body.Credential)
	if body.ChallengeID == "" || payload == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Missing challenge or credential payload")
		return
	}
	var challJSON, emailAddr string
	var exp int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT challenge_json, email, expires_at FROM webauthn_challenges WHERE id = ? AND server_id = ?`,
		body.ChallengeID, srv.ID,
	).Scan(&challJSON, &emailAddr, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusBadRequest, "Challenge expired or not found")
		return
	}
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM webauthn_challenges WHERE id = ? AND server_id = ?`, body.ChallengeID, srv.ID)

	var sessData webauthn.SessionData
	if err := json.Unmarshal([]byte(challJSON), &sessData); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid challenge state")
		return
	}
	wa, err := h.newWebAuthn(r, srv)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}
	fakeReq, _ := http.NewRequest(http.MethodPost, r.URL.String(), strings.NewReader(payload))
	var matchedEmail string
	var matchedCred *webauthn.Credential
	if emailAddr != "" {
		user := &webAuthnUser{email: emailAddr, creds: h.loadUserCreds(r.Context(), srv.ID, emailAddr)}
		cred, err := wa.FinishLogin(user, sessData, fakeReq)
		if err != nil {
			httpx.WriteError(w, r, http.StatusUnauthorized, "Passkey authentication failed")
			return
		}
		matchedEmail = emailAddr
		matchedCred = cred
	} else {
		_, cred, err := wa.FinishPasskeyLogin(func(rawID, _ []byte) (webauthn.User, error) {
			var em string
			if qErr := h.db.QueryRowContext(r.Context(),
				`SELECT email FROM webauthn_credentials WHERE server_id = ? AND credential_id = ? LIMIT 1`,
				srv.ID, base64.RawURLEncoding.EncodeToString(rawID),
			).Scan(&em); qErr != nil || em == "" {
				return nil, fmt.Errorf("unknown credential")
			}
			matchedEmail = em
			return &webAuthnUser{email: em, creds: h.loadUserCreds(r.Context(), srv.ID, em)}, nil
		}, sessData, fakeReq)
		if err != nil || matchedEmail == "" {
			httpx.WriteError(w, r, http.StatusUnauthorized, "Passkey authentication failed")
			return
		}
		matchedCred = cred
	}

	if !h.roles.IsAuthorizedEmail(r.Context(), srv, matchedEmail) {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Account is no longer authorized")
		return
	}
	if matchedCred != nil {
		_, _ = h.db.ExecContext(r.Context(), `UPDATE webauthn_credentials SET last_used_at = ?, signature_count = ? WHERE server_id = ? AND credential_id = ?`,
			httpx.NowMs(), int64(matchedCred.Authenticator.SignCount), srv.ID, base64.RawURLEncoding.EncodeToString(matchedCred.ID))
	}
	sess, err := h.CreateSession(r.Context(), srv.ID, matchedEmail, httpx.GetClientIP(r), r.UserAgent())
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create session")
		return
	}
	http.SetCookie(w, httpx.CreateSessionCookie(h.cfg, sess.ID))
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true, "email": matchedEmail})
}

// presence is safe on the login screen and avoids opening a disabled WebSocket.
func (h *Handler) presence(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if httpx.GetSession(r) == nil {
		httpx.WriteJSON(w, 200, map[string]bool{"authenticated": false})
		return
	}
	srv := httpx.GetServer(r)
	var last, online, permissions, types int64
	if err := h.db.QueryRowContext(r.Context(), `SELECT coalesce(last_activity_at,0),coalesce(online_player_count,0),coalesce(staff_permissions_updated_at,0),coalesce(punishment_types_updated_at,0) FROM servers WHERE id=?`, srv.ID).Scan(&last, &online, &permissions, &types); err != nil {
		httpx.WriteError(w, r, 503, "Unable to read server activity")
		return
	}
	httpx.WriteJSON(w, 200, map[string]any{"authenticated": true, "realtime": h.cfg.RealtimeEnabled, "lastSync": last, "online": online, "permissionsVersion": permissions, "typesVersion": types, "now": httpx.NowMs()})
}
