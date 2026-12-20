package auth

import (
	"crypto/rand"
	"encoding/hex"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	modlv3 "modl-go/gen/modlv3/v1"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
)

const (
	linkCodeTTLSeconds  = 600 // 10 minutes
	loginLinkTTLSeconds = 120 // 2 minutes
)

var (
	v3UUIDRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	v3UserRe = regexp.MustCompile(`^([A-Za-z0-9_]{1,16}|[.*+][A-Za-z0-9_]{1,15})$`)
)

func (h *Handler) RegisterPanelAccountRoutes(r chi.Router) {
	r.Route("/account", func(r chi.Router) {
		r.Post("/minecraft-link", h.createMinecraftLinkCode)
		r.Delete("/minecraft-link", h.unlinkMinecraftAccount)
	})
}

func (h *Handler) RegisterMinecraftPanelRoutes(r chi.Router) {
	r.Route("/panel", func(r chi.Router) {
		r.Post("/link-account", h.mcLinkAccountV1)
		r.Post("/login-link", h.mcLoginLinkV1)
	})
}

func randomLinkCode() string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	out := make([]byte, 6)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out)
}

func randomHexToken(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func panelOriginFor(srv *models.Server) string {
	if srv == nil || strings.TrimSpace(srv.CustomDomain) == "" {
		return "https://localhost"
	}
	dom := strings.TrimRight(strings.TrimSpace(srv.CustomDomain), "/")
	if strings.HasPrefix(dom, "http://") || strings.HasPrefix(dom, "https://") {
		return dom
	}
	if strings.HasPrefix(dom, "localhost") || strings.HasPrefix(dom, "127.0.0.1") {
		return "http://" + dom
	}
	return "https://" + dom
}

func (h *Handler) createMinecraftLinkCode(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if srv == nil || emailAddr == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	em := strings.ToLower(strings.TrimSpace(emailAddr))
	h.ensureStaffRowForUser(r.Context(), srv, em)

	code := randomLinkCode()
	codeHash := httpx.HashOneTimeCode(code, h.cfg.AuthCodeHashSecret)
	now := httpx.NowMs()
	exp := now + linkCodeTTLSeconds*1000

	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM minecraft_link_codes WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, em)
	_, err := h.db.ExecContext(r.Context(), `
		INSERT INTO minecraft_link_codes (code_hash, server_id, email, expires_at, created_at)
		VALUES (?, ?, ?, ?, ?)`,
		codeHash, srv.ID, em, exp, now,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to issue link code")
		return
	}

	httpx.WriteProto(w, r, http.StatusOK, &modlv3.PanelMinecraftLinkCodeResponse{
		Code:             code,
		ExpiresInSeconds: linkCodeTTLSeconds,
		Command:          "/modl link " + code,
	})
}

func (h *Handler) unlinkMinecraftAccount(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailAddr := httpx.GetSessionEmail(r)
	if srv == nil || emailAddr == "" {
		httpx.WriteError(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	now := httpx.NowMs()
	em := strings.ToLower(strings.TrimSpace(emailAddr))
	_, _ = h.db.ExecContext(r.Context(), `
		UPDATE staff SET assigned_minecraft_uuid = '', assigned_minecraft_username = '', updated_at = ?
		WHERE server_id = ? AND LOWER(email) = ?`,
		now, srv.ID, em,
	)
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM panel_login_tokens WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, em)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE servers SET staff_permissions_updated_at = MAX(COALESCE(staff_permissions_updated_at,0)+1,?), updated_at = ? WHERE id = ?`, now, now, srv.ID)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) consumeLoginLink(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Server not found")
		return
	}
	if !h.loginLimiter.Allow("link:" + httpx.GetClientIP(r)) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many attempts; please wait before trying again")
		return
	}
	var req modlv3.PanelConsumeLoginLinkRequest
	if err := httpx.ReadProto(r, &req); err != nil || strings.TrimSpace(req.Token) == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Token is required")
		return
	}
	tokenHash := httpx.HashOneTimeCode(strings.TrimSpace(req.Token), h.cfg.AuthCodeHashSecret)
	var em, mcUUID string
	var exp int64
	err := h.db.QueryRowContext(r.Context(), `
		SELECT email, minecraft_uuid, expires_at FROM panel_login_tokens
		WHERE token_hash = ? AND server_id = ? LIMIT 1`,
		tokenHash, srv.ID,
	).Scan(&em, &mcUUID, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusUnauthorized, "The login link is invalid or has expired")
		return
	}
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM panel_login_tokens WHERE token_hash = ?`, tokenHash)

	// Confirm the Minecraft account is still linked to this authorized staff account.
	var assignedUUID string
	_ = h.db.QueryRowContext(r.Context(), `
		SELECT COALESCE(assigned_minecraft_uuid, '') FROM staff
		WHERE server_id = ? AND LOWER(email) = LOWER(?) LIMIT 1`,
		srv.ID, em,
	).Scan(&assignedUUID)
	if !h.roles.IsAuthorizedEmail(r.Context(), srv, em) || !strings.EqualFold(strings.TrimSpace(assignedUUID), strings.TrimSpace(mcUUID)) {
		httpx.WriteError(w, r, http.StatusUnauthorized, "The login link is invalid or has expired")
		return
	}

	sess, err := h.CreateSession(r.Context(), srv.ID, em, httpx.GetClientIP(r), r.UserAgent())
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create session")
		return
	}
	http.SetCookie(w, httpx.CreateSessionCookie(h.cfg, sess.ID))
	httpx.WriteProto(w, r, http.StatusOK, &modlv3.PanelAuthResponse{
		Success: true,
		Message: "Authenticated successfully",
	})
}

// ServeLoginLinkPage renders a minimal dark confirmation button for /auth/link?token=...
// so GET prefetchers never burn a single-use /modl panel token, and one click POSTs to /api/v1/panel/auth/link.
func (h *Handler) ServeLoginLinkPage(w http.ResponseWriter, r *http.Request) {
	tok := strings.TrimSpace(r.URL.Query().Get("token"))
	if tok == "" {
		http.Redirect(w, r, "/login", http.StatusFound)
		return
	}
	escaped := html.EscapeString(tok)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign In · Orbital Control</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0b0f;color:#f4f4f6;font-family:system-ui,-apple-system,sans-serif}.card{max-width:400px;width:90%;padding:28px;border-radius:16px;background:rgba(24,25,32,.9);border:1px solid rgba(255,255,255,.08);text-align:center}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#9ca3af;margin:0 0 20px}button{width:100%;padding:11px 16px;border-radius:10px;border:0;background:#6366f1;color:#fff;font-weight:600;font-size:14px;cursor:pointer}button:disabled{opacity:.6}#err{margin-top:14px;font-size:13px;color:#f87171;display:none}</style></head><body><div class="card"><h1>Minecraft Sign-In Link</h1><p>Confirm to open Orbital Control with your linked staff account.</p><button id="btn">Continue to Panel</button><div id="err"></div></div><script>const tok="` + escaped + `";const btn=document.getElementById("btn");const err=document.getElementById("err");btn.onclick=async()=>{btn.disabled=true;err.style.display="none";try{const res=await fetch("/api/v1/panel/auth/link",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:tok})});if(res.ok){window.location.replace("/");return;}const d=await res.json().catch(()=>({}));err.textContent=d.message||"This login link is invalid or has expired.";err.style.display="block";btn.disabled=false;}catch(e){err.textContent="Network error while signing in.";err.style.display="block";btn.disabled=false;}};</script></body></html>`))
}

func (h *Handler) mcLinkAccountV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req struct {
		MinecraftUUID     string `json:"minecraftUuid"`
		MinecraftUsername string `json:"minecraftUsername"`
		Code              string `json:"code"`
	}
	if err := httpx.ReadJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uuidStr := strings.ToLower(strings.TrimSpace(req.MinecraftUUID))
	userStr := strings.TrimSpace(req.MinecraftUsername)
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if !v3UUIDRe.MatchString(uuidStr) || !v3UserRe.MatchString(userStr) || code == "" {
		httpx.WriteErrorCode(w, r, http.StatusBadRequest, "PANEL_LINK_CODE_INVALID", "The link code is not valid or has expired")
		return
	}
	if !h.linkLimiter.Allow("mc-link:" + uuidStr) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many attempts; please wait")
		return
	}

	codeHash := httpx.HashOneTimeCode(code, h.cfg.AuthCodeHashSecret)
	var em string
	var exp int64
	err := h.db.QueryRowContext(r.Context(), `
		SELECT email, expires_at FROM minecraft_link_codes
		WHERE code_hash = ? AND server_id = ? LIMIT 1`,
		codeHash, srv.ID,
	).Scan(&em, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteErrorCode(w, r, http.StatusBadRequest, "PANEL_LINK_CODE_INVALID", "The link code is not valid or has expired")
		return
	}

	// Ensure this MC UUID isn't already linked to a different staff member.
	var existingEmail string
	_ = h.db.QueryRowContext(r.Context(), `
		SELECT email FROM staff
		WHERE server_id = ? AND LOWER(assigned_minecraft_uuid) = LOWER(?) LIMIT 1`,
		srv.ID, uuidStr,
	).Scan(&existingEmail)
	if existingEmail != "" && !strings.EqualFold(existingEmail, em) {
		httpx.WriteErrorCode(w, r, http.StatusConflict, "PANEL_LINK_ALREADY_LINKED", "This Minecraft account is already linked to a panel account")
		return
	}

	now := httpx.NowMs()
	h.ensureStaffRowForUser(r.Context(), srv, em)
	_, err = h.db.ExecContext(r.Context(), `
		UPDATE staff SET assigned_minecraft_uuid = ?, assigned_minecraft_username = ?, updated_at = ?
		WHERE server_id = ? AND LOWER(email) = LOWER(?)`,
		uuidStr, userStr, now, srv.ID, em,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to link Minecraft account")
		return
	}
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM minecraft_link_codes WHERE code_hash = ?`, codeHash)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE servers SET staff_permissions_updated_at = MAX(COALESCE(staff_permissions_updated_at,0)+1,?), updated_at = ? WHERE id = ?`, now, now, srv.ID)

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"linked": true})
}

func (h *Handler) mcLoginLinkV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req struct {
		MinecraftUUID string `json:"minecraftUuid"`
	}
	if err := httpx.ReadJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid JSON")
		return
	}
	uuidStr := strings.ToLower(strings.TrimSpace(req.MinecraftUUID))
	if !v3UUIDRe.MatchString(uuidStr) {
		httpx.WriteErrorCode(w, r, http.StatusNotFound, "PANEL_LINK_NOT_LINKED", "This Minecraft account is not linked to a panel account")
		return
	}
	if !h.linkLimiter.Allow("mc-login:" + uuidStr) {
		httpx.WriteError(w, r, http.StatusTooManyRequests, "Too many attempts; please wait")
		return
	}

	var em string
	err := h.db.QueryRowContext(r.Context(), `
		SELECT email FROM staff
		WHERE server_id = ? AND LOWER(assigned_minecraft_uuid) = LOWER(?) LIMIT 1`,
		srv.ID, uuidStr,
	).Scan(&em)
	if err != nil || !h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
		httpx.WriteErrorCode(w, r, http.StatusNotFound, "PANEL_LINK_NOT_LINKED", "This Minecraft account is not linked to a panel account")
		return
	}

	var isOnline int
	_ = h.db.QueryRowContext(r.Context(), `
		SELECT COALESCE(json_extract(data_json, '$.isOnline'), 0) FROM players
		WHERE server_id = ? AND LOWER(minecraft_uuid) = LOWER(?) LIMIT 1`,
		srv.ID, uuidStr,
	).Scan(&isOnline)
	if isOnline == 0 {
		httpx.WriteErrorCode(w, r, http.StatusConflict, "PANEL_LINK_NOT_ONLINE", "The player must be online to get a panel login link")
		return
	}

	token := randomHexToken(24)
	tokenHash := httpx.HashOneTimeCode(token, h.cfg.AuthCodeHashSecret)
	now := httpx.NowMs()
	exp := now + loginLinkTTLSeconds*1000
	_, err = h.db.ExecContext(r.Context(), `
		INSERT INTO panel_login_tokens (token_hash, server_id, email, minecraft_uuid, expires_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`,
		tokenHash, srv.ID, strings.ToLower(strings.TrimSpace(em)), uuidStr, exp, now,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create login link")
		return
	}
	// Clean expired tokens opportunistically
	_, _ = h.db.ExecContext(r.Context(), `DELETE FROM panel_login_tokens WHERE expires_at < ?`, now-int64((5*time.Minute)/time.Millisecond))

	loginURL := panelOriginFor(srv) + "/auth/link?token=" + url.QueryEscape(token)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"url":              loginURL,
		"expiresInSeconds": loginLinkTTLSeconds,
	})
}
