package staff

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	modlv3 "modl-go/gen/modlv3/v1"
	"modl-go/internal/config"
	"modl-go/internal/email"
	"modl-go/internal/httpx"
	"modl-go/internal/models"
	"modl-go/internal/modules/role"
	"modl-go/internal/realtime"

	"github.com/go-chi/chi/v5"
	"golang.org/x/crypto/bcrypt"
)

type Handler struct {
	db     *sql.DB
	cfg    *config.Config
	mailer *email.Sender
	hub    *realtime.Hub
	roles  *role.Handler
}


func decodedParam(r *http.Request, key string) string {
	raw := chi.URLParam(r, key)
	if u, err := url.PathUnescape(raw); err == nil {
		return strings.TrimSpace(u)
	}
	return strings.TrimSpace(raw)
}

func NewHandler(db *sql.DB, cfg *config.Config, mailer *email.Sender, hub *realtime.Hub, roles *role.Handler) *Handler {
	return &Handler{db: db, cfg: cfg, mailer: mailer, hub: hub, roles: roles}
}

func (h *Handler) RegisterPanelRoutes(r chi.Router) {
	r.Route("/staff", func(r chi.Router) {
		r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{
			Rule:   models.RuleRequirePermission,
			View:   "admin.staff.manage.members",
			Modify: "admin.staff.manage.members",
		}))
		r.Get("/", h.getAllPanelStaff)
		r.Get("/check-username/{username}", h.checkUsername)
		r.Get("/available-players", h.getAvailablePlayers)
		r.Get("/{username}", h.getStaffByUsername)
		r.Post("/", h.createStaff)
		r.Patch("/{username}", h.updateStaff)
		r.Patch("/{id}/role", h.updateStaffRole)
		r.Delete("/{id}", h.deleteStaff)
		r.Post("/invite", h.inviteStaff)
		r.Post("/invitations/{id}/resend", h.resendInvitation)
		r.Patch("/{email}/minecraft-player", h.assignMinecraftPlayer)
	})
}

func (h *Handler) RegisterPublicRoutes(r chi.Router) {
	r.Route("/staff", func(r chi.Router) {
		r.Get("/invitations/accept", h.acceptInvitationGet)
		r.Post("/invitations/inspect", h.inspectInvitationPost)
		r.Post("/invitations/accept", h.acceptInvitationPost)
		r.Post("/2fa/verify/{token}", h.verify2FAToken)
	})
}

func (h *Handler) RegisterMinecraftV1Routes(r chi.Router) {
	r.Route("/staff", func(r chi.Router) {
		r.Get("/", h.getMinecraftStaffV1)
		r.Get("/permissions", h.getMinecraftStaffPermsV1)
		r.Patch("/{id}/role", h.updateMinecraftStaffRoleV1)
		r.Post("/disconnect", h.staffDisconnectV1)
		r.Post("/2fa/generate", h.generate2FATokenV1)
	})
}

func (h *Handler) RegisterMinecraftV3Routes(r chi.Router) {
	r.Route("/staff", func(r chi.Router) {
		r.Get("/", h.getMinecraftStaffV3)
		r.Get("/permissions", h.getMinecraftStaffPermsV3)
		r.Patch("/{id}/role", h.updateMinecraftStaffRoleV3)
		r.Put("/{id}/role", h.updateMinecraftStaffRoleV3Put)
		r.Post("/disconnect", h.staffDisconnectV3)
	})
}

type staffRow struct {
	ID                        string
	ServerID                  string
	Email                     string
	Username                  string
	RoleID                    string
	AssignedMinecraftUUID     string
	AssignedMinecraftUsername string
	Language                  string
	DateFormat                string
	LastSeen                  int64
	CreatedAt                 int64
	UpdatedAt                 int64
}

func (h *Handler) listStaff(ctx context.Context, serverID string) ([]staffRow, error) {
	rows, err := h.db.QueryContext(ctx, `
		SELECT id, server_id, email, username, role_id, assigned_minecraft_uuid, assigned_minecraft_username,
		       language, date_format, COALESCE(last_seen, 0), created_at, updated_at
		FROM staff WHERE server_id = ? ORDER BY created_at ASC`, serverID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []staffRow
	for rows.Next() {
		var s staffRow
		if err := rows.Scan(&s.ID, &s.ServerID, &s.Email, &s.Username, &s.RoleID, &s.AssignedMinecraftUUID,
			&s.AssignedMinecraftUsername, &s.Language, &s.DateFormat, &s.LastSeen, &s.CreatedAt, &s.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (h *Handler) roleNameMap(ctx context.Context, serverID string) map[string]string {
	roles, _ := h.roles.EnsureDefaultRoles(ctx, serverID)
	m := make(map[string]string, len(roles))
	for _, rl := range roles {
		m[rl.ID] = rl.Name
	}
	m[role.SuperAdminRoleID] = "Super Admin"
	return m
}

func (h *Handler) resolveRole(ctx context.Context, serverID, roleInput string) (*models.StaffRole, bool) {
	roleInput = strings.TrimSpace(roleInput)
	if roleInput == "" || strings.EqualFold(roleInput, role.SuperAdminRoleID) || strings.EqualFold(roleInput, "super admin") {
		return nil, false
	}
	roles, _ := h.roles.EnsureDefaultRoles(ctx, serverID)
	for i := range roles {
		if roles[i].ID == roleInput || strings.EqualFold(roles[i].Name, roleInput) {
			return &roles[i], true
		}
	}
	return nil, false
}

func (h *Handler) callerRoleOrder(ctx context.Context, srv *models.Server, callerEmail string) (int, bool) {
	if h.roles.IsSuperAdmin(srv, callerEmail) {
		return -1, true
	}
	roleID := h.roles.PanelRoleID(ctx, srv, callerEmail)
	if roleID == "" {
		return 0, false
	}
	rl, err := h.roles.GetRoleByID(ctx, srv.ID, roleID)
	if err != nil || rl == nil {
		return 0, false
	}
	return rl.Order, false
}

func (h *Handler) canManageRole(ctx context.Context, srv *models.Server, callerEmail string, targetRole *models.StaffRole) bool {
	if targetRole == nil {
		return false
	}
	callerOrd, isSuper := h.callerRoleOrder(ctx, srv, callerEmail)
	if isSuper {
		return true
	}
	return callerOrd < targetRole.Order
}

func (h *Handler) canManageStaffRow(ctx context.Context, srv *models.Server, callerEmail string, target staffRow) bool {
	if strings.EqualFold(target.Email, srv.AdminEmail) {
		return false
	}
	if strings.EqualFold(target.Email, callerEmail) {
		return h.roles.IsSuperAdmin(srv, callerEmail)
	}
	callerOrd, isSuper := h.callerRoleOrder(ctx, srv, callerEmail)
	if isSuper {
		return true
	}
	if target.RoleID == "" {
		return true
	}
	rl, err := h.roles.GetRoleByID(ctx, srv.ID, target.RoleID)
	if err != nil || rl == nil {
		return true
	}
	return callerOrd < rl.Order
}

func (h *Handler) publicScheme() string {
	if h.cfg != nil && !h.cfg.CookieSecure {
		return "http"
	}
	return "https"
}

func (h *Handler) toProtoStaff(srv *models.Server, s staffRow, roleNames map[string]string) *modlv1.StaffResponse {
	rName := roleNames[s.RoleID]
	if rName == "" {
		rName = s.RoleID
	}
	if srv != nil && h.roles.IsSuperAdmin(srv, s.Email) {
		rName = "Super Admin"
	}
	return &modlv1.StaffResponse{
		Id:                        s.ID,
		Email:                     s.Email,
		Username:                  s.Username,
		Role:                      rName,
		Status:                    "active",
		AssignedMinecraftUuid:     s.AssignedMinecraftUUID,
		AssignedMinecraftUsername: s.AssignedMinecraftUsername,
		CreatedAt:                 s.CreatedAt,
	}
}

func (h *Handler) getAllPanelStaff(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	list, err := h.listStaff(r.Context(), srv.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load staff")
		return
	}
	roleNames := h.roleNameMap(r.Context(), srv.ID)
	pb := make([]*modlv1.StaffResponse, 0, len(list)+1)

	adminFound := false
	for _, s := range list {
		if strings.EqualFold(s.Email, srv.AdminEmail) {
			adminFound = true
			resp := h.toProtoStaff(srv, s, roleNames)
			resp.Role = "Super Admin"
			pb = append(pb, resp)
			continue
		}
		pb = append(pb, h.toProtoStaff(srv, s, roleNames))
	}
	if !adminFound && srv.AdminEmail != "" {
		pb = append([]*modlv1.StaffResponse{{
			Id:        role.SuperAdminRoleID,
			Email:     srv.AdminEmail,
			Username:  strings.Split(srv.AdminEmail, "@")[0],
			Role:      "Super Admin",
			Status:    "active",
			CreatedAt: srv.CreatedAt,
		}}, pb...)
	}

	invRows, err := h.db.QueryContext(r.Context(), `SELECT id, email, role_id, created_at FROM invitations WHERE server_id = ? AND expires_at > ?`, srv.ID, httpx.NowMs())
	if err == nil {
		defer invRows.Close()
		for invRows.Next() {
			var id, em, rID string
			var created int64
			if invRows.Scan(&id, &em, &rID, &created) == nil {
				rName := roleNames[rID]
				if rName == "" {
					rName = rID
				}
				pb = append(pb, &modlv1.StaffResponse{
					Id:        id,
					Email:     em,
					Username:  strings.Split(em, "@")[0],
					Role:      rName,
					Status:    "pending",
					CreatedAt: created,
				})
			}
		}
	}

	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelStaffListResponse{Staff: pb})
}

func (h *Handler) checkUsername(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	username := decodedParam(r, "username")
	var c int
	_ = h.db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM staff WHERE server_id = ? AND LOWER(username) = ?`, srv.ID, strings.ToLower(username)).Scan(&c)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.CheckUsernameResponse{Exists: c > 0})
}

func (h *Handler) getStaffByUsername(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	username := decodedParam(r, "username")
	list, err := h.listStaff(r.Context(), srv.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load staff")
		return
	}
	roleNames := h.roleNameMap(r.Context(), srv.ID)
	for _, s := range list {
		if strings.EqualFold(s.Username, username) || s.ID == username || strings.EqualFold(s.Email, username) {
			httpx.WriteProto(w, r, http.StatusOK, h.toProtoStaff(srv, s, roleNames))
			return
		}
	}
	if srv.AdminEmail != "" && (strings.EqualFold(username, role.SuperAdminRoleID) || strings.EqualFold(username, srv.AdminEmail) || strings.EqualFold(username, strings.Split(srv.AdminEmail, "@")[0])) {
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffResponse{
			Id:        role.SuperAdminRoleID,
			Email:     srv.AdminEmail,
			Username:  strings.Split(srv.AdminEmail, "@")[0],
			Role:      "Super Admin",
			Status:    "active",
			CreatedAt: srv.CreatedAt,
		})
		return
	}
	httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
}

func (h *Handler) createStaff(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	callerEmail := httpx.GetSessionEmail(r)
	var req modlv1.CreateStaffRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	em := strings.ToLower(strings.TrimSpace(req.Email))
	if em == "" || !strings.Contains(em, "@") {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid email address")
		return
	}
	if strings.EqualFold(em, srv.AdminEmail) {
		httpx.WriteError(w, r, http.StatusConflict, "Email belongs to the server owner")
		return
	}
	rID := ""
	if req.Role != nil && strings.TrimSpace(*req.Role) != "" {
		rl, ok := h.resolveRole(r.Context(), srv.ID, *req.Role)
		if !ok {
			httpx.WriteError(w, r, http.StatusBadRequest, "Invalid role")
			return
		}
		if !h.canManageRole(r.Context(), srv, callerEmail, rl) {
			httpx.WriteError(w, r, http.StatusForbidden, "Cannot assign a role equal to or higher than your own")
			return
		}
		rID = rl.ID
	}
	now := httpx.NowMs()
	s := staffRow{
		ID:         httpx.NewID(),
		ServerID:   srv.ID,
		Email:      em,
		Username:   strings.TrimSpace(req.Username),
		RoleID:     rID,
		Language:   "en",
		DateFormat: "MM/dd/yyyy",
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	_, err := h.db.ExecContext(r.Context(), `
		INSERT INTO staff (id, server_id, email, username, role_id, language, date_format, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		s.ID, s.ServerID, s.Email, s.Username, s.RoleID, s.Language, s.DateFormat, s.CreatedAt, s.UpdatedAt,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusConflict, "Staff member already exists")
		return
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, s.ID, "")
	httpx.WriteProto(w, r, http.StatusCreated, h.toProtoStaff(srv, s, h.roleNameMap(r.Context(), srv.ID)))
}

func (h *Handler) updateStaff(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	callerEmail := httpx.GetSessionEmail(r)
	target := decodedParam(r, "username")
	var req modlv1.UpdateStaffRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	list, err := h.listStaff(r.Context(), srv.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load staff")
		return
	}
	var found *staffRow
	for i := range list {
		if strings.EqualFold(list[i].Username, target) || list[i].ID == target || strings.EqualFold(list[i].Email, target) {
			found = &list[i]
			break
		}
	}
	if found == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
		return
	}
	if !h.canManageStaffRow(r.Context(), srv, callerEmail, *found) {
		httpx.WriteError(w, r, http.StatusForbidden, "Cannot modify a staff member with equal or higher role")
		return
	}
	oldEmail := found.Email
	if req.Email != nil && strings.TrimSpace(*req.Email) != "" {
		newEm := strings.ToLower(strings.TrimSpace(*req.Email))
		if !strings.EqualFold(newEm, oldEmail) && h.roles.IsAuthorizedEmail(r.Context(), srv, newEm) {
			httpx.WriteError(w, r, http.StatusConflict, "Email address is already in use")
			return
		}
		found.Email = newEm
	}
	if req.Role != nil && strings.TrimSpace(*req.Role) != "" {
		rl, ok := h.resolveRole(r.Context(), srv.ID, *req.Role)
		if !ok {
			httpx.WriteError(w, r, http.StatusBadRequest, "Invalid role")
			return
		}
		if !h.canManageRole(r.Context(), srv, callerEmail, rl) {
			httpx.WriteError(w, r, http.StatusForbidden, "Cannot assign a role equal to or higher than your own")
			return
		}
		found.RoleID = rl.ID
	}
	found.UpdatedAt = httpx.NowMs()
	_, err = h.db.ExecContext(r.Context(), `UPDATE staff SET email = ?, role_id = ?, updated_at = ? WHERE server_id = ? AND id = ?`,
		found.Email, found.RoleID, found.UpdatedAt, srv.ID, found.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update staff")
		return
	}
	if !strings.EqualFold(oldEmail, found.Email) {
		_, _ = h.db.ExecContext(r.Context(), `DELETE FROM sessions WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, strings.ToLower(oldEmail))
		if h.hub != nil {
			h.hub.DisconnectEmail(srv.ID, oldEmail)
		}
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, found.ID, found.AssignedMinecraftUUID)
	httpx.WriteProto(w, r, http.StatusOK, h.toProtoStaff(srv, *found, h.roleNameMap(r.Context(), srv.ID)))
}

func (h *Handler) updateStaffRole(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	callerEmail := httpx.GetSessionEmail(r)
	id := decodedParam(r, "id")
	var req modlv1.UpdateStaffRoleRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	rl, ok := h.resolveRole(r.Context(), srv.ID, req.Role)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid role")
		return
	}
	if !h.canManageRole(r.Context(), srv, callerEmail, rl) {
		httpx.WriteError(w, r, http.StatusForbidden, "Cannot assign a role equal to or higher than your own")
		return
	}
	var target staffRow
	err := h.db.QueryRowContext(r.Context(),
		`SELECT id, server_id, email, username, role_id, assigned_minecraft_uuid FROM staff WHERE server_id = ? AND (id = ? OR LOWER(email) = ?) LIMIT 1`,
		srv.ID, id, strings.ToLower(id),
	).Scan(&target.ID, &target.ServerID, &target.Email, &target.Username, &target.RoleID, &target.AssignedMinecraftUUID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
		return
	}
	if !h.canManageStaffRow(r.Context(), srv, callerEmail, target) {
		httpx.WriteError(w, r, http.StatusForbidden, "Cannot modify this staff member's role")
		return
	}
	now := httpx.NowMs()
	if _, err := h.db.ExecContext(r.Context(), `UPDATE staff SET role_id = ?, updated_at = ? WHERE server_id = ? AND id = ?`,
		rl.ID, now, srv.ID, target.ID); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update staff role")
		return
	}
	if h.hub != nil {
		h.hub.DisconnectEmail(srv.ID, target.Email)
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, target.ID, target.AssignedMinecraftUUID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffMutationResponse{Message: "Staff role updated"})
}

func (h *Handler) deleteStaff(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	callerEmail := httpx.GetSessionEmail(r)
	id := decodedParam(r, "id")
	if strings.EqualFold(id, role.SuperAdminRoleID) || strings.EqualFold(id, srv.AdminEmail) {
		httpx.WriteError(w, r, http.StatusForbidden, "Cannot remove the server owner")
		return
	}

	var target staffRow
	err := h.db.QueryRowContext(r.Context(),
		`SELECT id, server_id, email, username, role_id, assigned_minecraft_uuid FROM staff WHERE server_id = ? AND (id = ? OR LOWER(email) = ?) LIMIT 1`,
		srv.ID, id, strings.ToLower(id),
	).Scan(&target.ID, &target.ServerID, &target.Email, &target.Username, &target.RoleID, &target.AssignedMinecraftUUID)
	if err == nil {
		if !h.canManageStaffRow(r.Context(), srv, callerEmail, target) {
			httpx.WriteError(w, r, http.StatusForbidden, "Cannot remove a staff member with equal or higher role")
			return
		}
		tx, txErr := h.db.BeginTx(r.Context(), nil)
		if txErr != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to remove staff member")
			return
		}
		defer func() { _ = tx.Rollback() }()
		normEmail := strings.ToLower(strings.TrimSpace(target.Email))
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM staff WHERE server_id = ? AND id = ?`, srv.ID, target.ID); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to remove staff member")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke staff sessions")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM webauthn_credentials WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke staff passkeys")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM auth_codes WHERE server_id = ? AND LOWER(email) = ?`, srv.ID, normEmail); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke auth codes")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to remove staff member")
			return
		}
		if h.hub != nil {
			h.hub.DisconnectEmail(srv.ID, target.Email)
		}
		h.invalidateStaff(r.Context(), srv.ID, target.ID, target.AssignedMinecraftUUID)
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffMutationResponse{Message: "Staff member removed"})
		return
	}

	res2, err2 := h.db.ExecContext(r.Context(), `DELETE FROM invitations WHERE server_id = ? AND id = ?`, srv.ID, id)
	if err2 != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to revoke invitation")
		return
	}
	if n, _ := res2.RowsAffected(); n > 0 {
		h.invalidateStaff(r.Context(), srv.ID, id, "")
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffMutationResponse{Message: "Invitation revoked"})
		return
	}
	httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
}

func (h *Handler) inviteStaff(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	callerEmail := httpx.GetSessionEmail(r)
	var req modlv1.InviteStaffRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	emails := make([]string, 0, len(req.Emails)+1)
	if req.Email != nil && strings.TrimSpace(*req.Email) != "" {
		emails = append(emails, *req.Email)
	}
	emails = append(emails, req.Emails...)

	rl, ok := h.resolveRole(r.Context(), srv.ID, req.Role)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid role")
		return
	}
	if !h.canManageRole(r.Context(), srv, callerEmail, rl) {
		httpx.WriteError(w, r, http.StatusForbidden, "Cannot invite staff to a role equal to or higher than your own")
		return
	}
	var succeeded []string
	var failed []*modlv1.InviteResultResponse_FailedInvite
	now := httpx.NowMs()
	exp := now + 7*24*3600*1000

	for _, raw := range emails {
		em := strings.ToLower(strings.TrimSpace(raw))
		if em == "" || !strings.Contains(em, "@") {
			failed = append(failed, &modlv1.InviteResultResponse_FailedInvite{Email: raw, Reason: "Invalid email"})
			continue
		}
		if h.roles.IsAuthorizedEmail(r.Context(), srv, em) {
			failed = append(failed, &modlv1.InviteResultResponse_FailedInvite{Email: em, Reason: "Already a staff member"})
			continue
		}
		token := httpx.RandomToken(24)
		_, err := h.db.ExecContext(r.Context(), `
			INSERT INTO invitations (id, server_id, email, role_id, token, expires_at, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			httpx.NewID(), srv.ID, em, rl.ID, token, exp, now, now,
		)
		if err != nil {
			failed = append(failed, &modlv1.InviteResultResponse_FailedInvite{Email: em, Reason: "Database error"})
			continue
		}
		inviteURL := fmt.Sprintf("%s://%s/accept-invitation?token=%s", h.publicScheme(), srv.CustomDomain, token)
		_ = h.mailer.SendInvitation(em, srv.ServerName, inviteURL)
		succeeded = append(succeeded, em)
	}
	h.invalidateStaff(r.Context(), srv.ID, "", "")
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.InviteResultResponse{
		Message: "Invitations processed",
		Success: succeeded,
		Failed:  failed,
	})
}

func (h *Handler) resendInvitation(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	id := decodedParam(r, "id")
	var em, token string
	err := h.db.QueryRowContext(r.Context(), `SELECT email, token FROM invitations WHERE server_id = ? AND id = ? LIMIT 1`, srv.ID, id).Scan(&em, &token)
	if err != nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Invitation not found")
		return
	}
	inviteURL := fmt.Sprintf("%s://%s/accept-invitation?token=%s", h.publicScheme(), srv.CustomDomain, token)
	_ = h.mailer.SendInvitation(em, srv.ServerName, inviteURL)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffMutationResponse{Message: "Invitation resent"})
}

// acceptInvitationGet is read-only so email link scanners cannot consume invitations.
func (h *Handler) acceptInvitationGet(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if token == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid invitation link.")
		return
	}
	srv := httpx.GetServer(r)
	var em, roleID string
	var exp int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT email, role_id, expires_at FROM invitations WHERE server_id = ? AND token = ? LIMIT 1`,
		srv.ID, token,
	).Scan(&em, &roleID, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid or expired invitation.")
		return
	}
	username := strings.Split(em, "@")[0]
	roleName := h.roleNameMap(r.Context(), srv.ID)[roleID]
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"valid":    true,
		"email":    em,
		"username": username,
		"role":     roleName,
		"staffMember": map[string]any{
			"email":    em,
			"username": username,
			"role":     roleName,
		},
	})
}

func (h *Handler) inspectInvitationPost(w http.ResponseWriter, r *http.Request) {
	var req modlv3.InspectInvitationRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid invitation link.")
		return
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid invitation link.")
		return
	}
	srv := httpx.GetServer(r)
	var em string
	var exp int64
	err := h.db.QueryRowContext(r.Context(), `SELECT email, expires_at FROM invitations WHERE server_id = ? AND token = ? LIMIT 1`, srv.ID, token).Scan(&em, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid or expired invitation.")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv3.InspectInvitationResponse{
		Email:  em,
		Method: modlv3.SignInMethod_SIGN_IN_METHOD_PASSWORD,
	})
}

func (h *Handler) acceptInvitationPost(w http.ResponseWriter, r *http.Request) {
	tok := strings.TrimSpace(r.URL.Query().Get("token"))
	var desiredUsername string
	var desiredPassword string
	if r.Body != nil {
		ct := strings.ToLower(r.Header.Get("Content-Type"))
		if strings.Contains(ct, "application/x-protobuf") || strings.Contains(ct, "application/protobuf") {
			var req modlv3.AcceptInvitationRequest
			if err := httpx.ReadProto(r, &req); err == nil {
				if tok == "" {
					tok = strings.TrimSpace(req.Token)
				}
				desiredPassword = req.GetPassword()
			}
		} else {
			var body struct {
				Token    string `json:"token"`
				Username string `json:"username"`
				Password string `json:"password"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
				if tok == "" {
					tok = strings.TrimSpace(body.Token)
				}
				desiredUsername = strings.TrimSpace(body.Username)
				desiredPassword = body.Password
			}
		}
	}
	h.acceptInvitationInternal(w, r, tok, desiredUsername, desiredPassword)
}

func (h *Handler) acceptInvitationInternal(w http.ResponseWriter, r *http.Request, token string, desiredUsername string, desiredPassword string) {
	token = strings.TrimSpace(token)
	if token == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid invitation link.")
		return
	}
	srv := httpx.GetServer(r)
	tx, err := h.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to accept invitation")
		return
	}
	defer func() { _ = tx.Rollback() }()

	var id, em, roleID string
	var exp int64
	err = tx.QueryRowContext(r.Context(),
		`SELECT id, email, role_id, expires_at FROM invitations WHERE server_id = ? AND token = ? LIMIT 1`,
		srv.ID, token,
	).Scan(&id, &em, &roleID, &exp)
	if err != nil || exp < httpx.NowMs() {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid or expired invitation.")
		return
	}
	now := httpx.NowMs()
	username := strings.TrimSpace(desiredUsername)
	if username == "" {
		username = strings.Split(em, "@")[0]
	}
	if _, err := tx.ExecContext(r.Context(), `
		INSERT INTO staff (id, server_id, email, username, role_id, language, date_format, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, 'en', 'MM/dd/yyyy', ?, ?)
		ON CONFLICT(server_id, email) DO UPDATE SET username=excluded.username, role_id=excluded.role_id, updated_at=excluded.updated_at`,
		httpx.NewID(), srv.ID, em, username, roleID, now, now,
	); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to accept invitation")
		return
	}
	if len(desiredPassword) >= 8 {
		if hashed, herr := bcrypt.GenerateFromPassword([]byte(desiredPassword), bcrypt.DefaultCost); herr == nil {
			_, _ = tx.ExecContext(r.Context(), `UPDATE staff SET password_hash = ?, updated_at = ? WHERE server_id = ? AND LOWER(email) = ?`,
				string(hashed), now, srv.ID, strings.ToLower(strings.TrimSpace(em)))
		}
	}
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM invitations WHERE id = ? AND server_id = ?`, id, srv.ID); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to finalize invitation")
		return
	}
	durSec := h.cfg.SessionDurationSec
	if durSec <= 0 {
		durSec = 7 * 24 * 3600
	}
	sessID := httpx.RandomToken(32)
	pubID := httpx.NewID()
	sessCreated := false
	if _, sessErr := tx.ExecContext(r.Context(), `
		INSERT INTO sessions (id, public_id, server_id, email, created_at, expires_at, ip_address, user_agent)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		sessID, pubID, srv.ID, strings.ToLower(strings.TrimSpace(em)), now, now+durSec*1000, httpx.GetClientIP(r), r.UserAgent(),
	); sessErr == nil {
		sessCreated = true
	}
	if err := tx.Commit(); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to accept invitation")
		return
	}
	if sessCreated {
		http.SetCookie(w, httpx.CreateSessionCookie(h.cfg, sessID))
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, "", "")
	roleName := h.roleNameMap(r.Context(), srv.ID)[roleID]
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.AcceptInvitationResponse{
		Message: "Invitation accepted successfully.",
		StaffMember: &modlv1.AcceptInvitationResponse_StaffInviteAcceptedMember{
			Email:    em,
			Username: username,
			Role:     roleName,
		},
	})
}

func (h *Handler) assignMinecraftPlayer(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	emailParam := strings.ToLower(decodedParam(r, "email"))
	var req modlv1.AssignMinecraftPlayerRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	uuidStr := ""
	userStr := ""
	if req.MinecraftUuid != nil {
		uuidStr = strings.TrimSpace(*req.MinecraftUuid)
	}
	if req.MinecraftUsername != nil {
		userStr = strings.TrimSpace(*req.MinecraftUsername)
	}
	now := httpx.NowMs()
	res, err := h.db.ExecContext(r.Context(),
		`UPDATE staff SET assigned_minecraft_uuid = ?, assigned_minecraft_username = ?, updated_at = ? WHERE server_id = ? AND (LOWER(email) = ? OR LOWER(id) = ?)`,
		uuidStr, userStr, now, srv.ID, emailParam, emailParam)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to assign Minecraft player")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		adminEmail := strings.ToLower(strings.TrimSpace(srv.AdminEmail))
		if adminEmail != "" && (strings.EqualFold(emailParam, adminEmail) || strings.EqualFold(emailParam, role.SuperAdminRoleID)) {
			username := strings.Split(adminEmail, "@")[0]
			if username == "" {
				username = "Admin"
			}
			_, upErr := h.db.ExecContext(r.Context(), `
				INSERT INTO staff (
					id, server_id, email, username, role_id,
					assigned_minecraft_uuid, assigned_minecraft_username,
					language, date_format, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, 'en', 'MM/dd/yyyy', ?, ?)
				ON CONFLICT(server_id, email) DO UPDATE SET
					assigned_minecraft_uuid = excluded.assigned_minecraft_uuid,
					assigned_minecraft_username = excluded.assigned_minecraft_username,
					updated_at = excluded.updated_at`,
				httpx.NewID(), srv.ID, adminEmail, username, role.SuperAdminRoleID,
				uuidStr, userStr, now, now,
			)
			if upErr != nil {
				httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create Super Admin staff record")
				return
			}
		} else {
			httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
			return
		}
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, "", uuidStr)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffMutationResponse{Message: "Minecraft player assigned"})
}

func (h *Handler) touchPermissionsTimestamp(ctx context.Context, serverID string) {
	now := httpx.NowMs()
	_, _ = h.db.ExecContext(ctx, `UPDATE servers SET staff_permissions_updated_at = MAX(COALESCE(staff_permissions_updated_at,0)+1,?), updated_at = ? WHERE id = ?`, now, now, serverID)
}

func (h *Handler) getAvailablePlayers(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	rows, err := h.db.QueryContext(r.Context(), `
		SELECT minecraft_uuid, current_username FROM players
		WHERE server_id = ? AND current_username != ''
		ORDER BY last_seen DESC LIMIT 200`, srv.ID)
	if err != nil {
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.AvailablePlayersResponse{})
		return
	}
	defer rows.Close()
	var out []*modlv1.AvailablePlayerResponse
	for rows.Next() {
		var u, n string
		if rows.Scan(&u, &n) == nil {
			out = append(out, &modlv1.AvailablePlayerResponse{Uuid: u, Username: n})
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.AvailablePlayersResponse{Players: out})
}

func (h *Handler) buildMinecraftStaffSummary(ctx context.Context, srv *models.Server) []*modlv1.MinecraftStaffSummaryResponse {
	list, _ := h.listStaff(ctx, srv.ID)
	roleNames := h.roleNameMap(ctx, srv.ID)
	out := make([]*modlv1.MinecraftStaffSummaryResponse, 0, len(list))
	for _, s := range list {
		rName := roleNames[s.RoleID]
		if strings.EqualFold(s.Email, srv.AdminEmail) {
			rName = "Super Admin"
		} else if rName == "" {
			rName = s.RoleID
		}
		if h.roles.IsSuperAdmin(srv, s.Email) {
			rName = "Super Admin"
		}
		out = append(out, &modlv1.MinecraftStaffSummaryResponse{
			Id:                s.ID,
			Username:          s.Username,
			Email:             s.Email,
			Role:              rName,
			MinecraftUuid:     s.AssignedMinecraftUUID,
			MinecraftUsername: s.AssignedMinecraftUsername,
			Permissions:       h.roles.GetEffectivePermissions(ctx, srv, s.Email),
			LastSeen:          s.LastSeen,
			CreatedAt:         s.CreatedAt,
			UpdatedAt:         s.UpdatedAt,
		})
	}
	return out
}

func (h *Handler) buildMinecraftStaffPerms(ctx context.Context, srv *models.Server) []*modlv1.MinecraftStaffPermissionsResponse {
	list, _ := h.listStaff(ctx, srv.ID)
	roleNames := h.roleNameMap(ctx, srv.ID)
	out := make([]*modlv1.MinecraftStaffPermissionsResponse, 0, len(list))
	for _, s := range list {
		if s.AssignedMinecraftUUID == "" {
			continue
		}
		rName := roleNames[s.RoleID]
		if strings.EqualFold(s.Email, srv.AdminEmail) {
			rName = "Super Admin"
		} else if rName == "" {
			rName = s.RoleID
		}
		if h.roles.IsSuperAdmin(srv, s.Email) {
			rName = "Super Admin"
		}
		out = append(out, &modlv1.MinecraftStaffPermissionsResponse{
			MinecraftUuid:     s.AssignedMinecraftUUID,
			MinecraftUsername: s.AssignedMinecraftUsername,
			StaffUsername:     s.Username,
			StaffId:           s.ID,
			StaffRole:         rName,
			Permissions:       h.roles.GetEffectivePermissions(ctx, srv, s.Email),
			Email:             s.Email,
		})
	}
	return out
}

func (h *Handler) getMinecraftStaffV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	staffList := h.buildMinecraftStaffSummary(r.Context(), srv)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": 200, "staff": staffList})
}

func (h *Handler) getMinecraftStaffPermsV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	staffList := h.buildMinecraftStaffPerms(r.Context(), srv)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": 200, "data": map[string]any{"staff": staffList}})
}

func (h *Handler) updateMinecraftStaffRoleV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	id := decodedParam(r, "id")
	var body struct {
		Role string `json:"role"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid JSON")
		return
	}
	rl, ok := h.resolveRole(r.Context(), srv.ID, body.Role)
	if !ok {
		httpx.WriteJSON(w, http.StatusBadRequest, map[string]any{"status": 400, "message": "Invalid role"})
		return
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE staff SET role_id = ?, updated_at = ? WHERE server_id = ? AND (id = ? OR assigned_minecraft_uuid = ?) AND LOWER(email) != LOWER(?)`,
		rl.ID, httpx.NowMs(), srv.ID, id, id, srv.AdminEmail)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update staff role")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteJSON(w, http.StatusNotFound, map[string]any{"status": 404, "message": "Staff member not found"})
		return
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, id, "")
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": 200, "success": true})
}

func (h *Handler) staffDisconnectV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var body struct {
		MinecraftUUID string `json:"minecraftUuid"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid JSON")
		return
	}
	now := httpx.NowMs()
	res, err := h.db.ExecContext(r.Context(), `UPDATE staff SET last_seen = ?, updated_at = ? WHERE server_id = ? AND assigned_minecraft_uuid = ?`,
		now, now, srv.ID, body.MinecraftUUID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to record disconnect")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteJSON(w, http.StatusNotFound, map[string]any{"status": 404, "message": "Staff member not found"})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": 200, "success": true})
}

func (h *Handler) getMinecraftStaffV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffListResponse{
		Status: 200,
		Staff:  h.buildMinecraftStaffSummary(r.Context(), srv),
	})
}

func (h *Handler) getMinecraftStaffPermsV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.StaffPermissionsListResponse{
		Status: 200,
		Data: &modlv1.StaffPermissionsListResponse_StaffPermissionsData{
			Staff: h.buildMinecraftStaffPerms(r.Context(), srv),
		},
	})
}

func (h *Handler) updateMinecraftStaffRoleV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	id := decodedParam(r, "id")
	var req modlv1.UpdateStaffRoleRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	rl, ok := h.resolveRole(r.Context(), srv.ID, req.Role)
	if !ok {
		httpx.WriteProto(w, r, http.StatusBadRequest, &modlv1.MinecraftStaffOperationResponse{Status: 400, Success: false})
		return
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE staff SET role_id = ?, updated_at = ? WHERE server_id = ? AND (id = ? OR assigned_minecraft_uuid = ?) AND LOWER(email) != LOWER(?)`,
		rl.ID, httpx.NowMs(), srv.ID, id, id, srv.AdminEmail)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update staff role")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteProto(w, r, http.StatusNotFound, &modlv1.MinecraftStaffOperationResponse{Status: 404, Success: false})
		return
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, id, "")
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.MinecraftStaffOperationResponse{Status: 200, Success: true})
}

func (h *Handler) updateMinecraftStaffRoleV3Put(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	id := decodedParam(r, "id")
	var req modlv3.MinecraftUpdateStaffRoleRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	var targetRoleID string
	if req.Console && (strings.EqualFold(strings.TrimSpace(req.Role), role.SuperAdminRoleID) || strings.EqualFold(strings.TrimSpace(req.Role), "super admin")) {
		targetRoleID = role.SuperAdminRoleID
	} else {
		rl, ok := h.resolveRole(r.Context(), srv.ID, req.Role)
		if !ok {
			httpx.WriteProto(w, r, http.StatusBadRequest, &modlv3.MinecraftStaffOperationResponse{Status: 400, Success: false})
			return
		}
		targetRoleID = rl.ID
	}
	q := `UPDATE staff SET role_id = ?, updated_at = ? WHERE server_id = ? AND (id = ? OR assigned_minecraft_uuid = ?)`
	args := []any{targetRoleID, httpx.NowMs(), srv.ID, id, id}
	if !req.Console {
		q += ` AND LOWER(email) != LOWER(?)`
		args = append(args, srv.AdminEmail)
	}
	res, err := h.db.ExecContext(r.Context(), q, args...)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update staff role")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteProto(w, r, http.StatusNotFound, &modlv3.MinecraftStaffOperationResponse{Status: 404, Success: false})
		return
	}
	h.touchPermissionsTimestamp(r.Context(), srv.ID)
	h.invalidateStaff(r.Context(), srv.ID, id, "")
	httpx.WriteProto(w, r, http.StatusOK, &modlv3.MinecraftStaffOperationResponse{Status: 200, Success: true})
}

func (h *Handler) staffDisconnectV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.StaffDisconnectRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	now := httpx.NowMs()
	res, err := h.db.ExecContext(r.Context(), `UPDATE staff SET last_seen = ?, updated_at = ? WHERE server_id = ? AND assigned_minecraft_uuid = ?`,
		now, now, srv.ID, req.MinecraftUuid)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to record disconnect")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteProto(w, r, http.StatusNotFound, &modlv1.MinecraftStaffOperationResponse{Status: 404, Success: false})
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.MinecraftStaffOperationResponse{Status: 200, Success: true})
}

func (h *Handler) generate2FATokenV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var body struct {
		MinecraftUUID string `json:"minecraftUuid"`
		IP            string `json:"ip"`
	}
	if err := httpx.ReadJSON(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid JSON")
		return
	}
	tok := httpx.RandomToken(24)
	now := httpx.NowMs()
	res, err := h.db.ExecContext(r.Context(),
		`UPDATE staff SET two_factor_token = ?, two_factor_token_ip = ?, two_factor_token_created_at = ?, two_factor_pending_delivery = 0, updated_at = ? WHERE server_id = ? AND assigned_minecraft_uuid = ?`,
		tok, body.IP, now, now, srv.ID, body.MinecraftUUID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to generate 2FA token")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		httpx.WriteError(w, r, http.StatusNotFound, "Staff member not found")
		return
	}
	verifyURL := fmt.Sprintf("%s/verify/%s", httpx.PanelOrigin(srv, h.cfg), tok)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"token":     tok,
		"verifyUrl": verifyURL,
	})
}

func (h *Handler) verify2FAToken(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	token := strings.TrimSpace(chi.URLParam(r, "token"))
	if token == "" {
		httpx.WriteError(w, r, http.StatusNotFound, "Invalid or expired 2FA token")
		return
	}
	var staffID, staffEmail, mcUUID, tokenIP string
	var createdAt int64
	err := h.db.QueryRowContext(r.Context(),
		`SELECT id, email, assigned_minecraft_uuid, two_factor_token_ip, COALESCE(two_factor_token_created_at, 0) FROM staff WHERE server_id = ? AND two_factor_token = ? LIMIT 1`,
		srv.ID, token).Scan(&staffID, &staffEmail, &mcUUID, &tokenIP, &createdAt)
	if err != nil || httpx.NowMs()-createdAt > 15*60*1000 {
		httpx.WriteError(w, r, http.StatusNotFound, "Invalid or expired 2FA token")
		return
	}
	if sessionEmail := httpx.GetSessionEmail(r); sessionEmail != "" && !strings.EqualFold(sessionEmail, staffEmail) {
		httpx.WriteError(w, r, http.StatusForbidden, "This verification link belongs to a different staff account")
		return
	}
	exp := time.Now().Add(7 * 24 * time.Hour).UnixMilli()
	if _, err := h.db.ExecContext(r.Context(),
		`UPDATE staff SET two_factor_token = '', two_factor_pending_delivery = 1, two_factor_session_ip = ?, two_factor_session_expires_at = ?, updated_at = ? WHERE server_id = ? AND id = ?`,
		tokenIP, exp, httpx.NowMs(), srv.ID, staffID); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to verify 2FA token")
		return
	}

	if h.hub != nil && mcUUID != "" {
		item := &modlv3.SyncStaff2FaVerification{MinecraftUuid: mcUUID}
		if ip := strings.TrimSpace(tokenIP); ip != "" {
			item.Ip = &ip
		}
		h.hub.PushStaff2FAV3(srv.ID, []*modlv3.SyncStaff2FaVerification{item})
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.Staff2FaVerifyResponse{Status: "verified"})
}

func (h *Handler) invalidateStaff(ctx context.Context, serverID, staffID, mcUUID string) {
	now := httpx.NowMs()
	_, _ = h.db.ExecContext(ctx, `UPDATE servers SET staff_permissions_updated_at = MAX(COALESCE(staff_permissions_updated_at,0)+1,?), updated_at = ? WHERE id = ?`, now, now, serverID)
	if h.hub != nil {
		h.hub.InvalidatePanel(serverID, modlv1.PanelResource_PANEL_RESOURCE_STAFF, staffID)
		h.hub.PublishPermissionInvalidated(serverID, staffID, mcUUID)
	}
}
