package settings

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	"modl-go/internal/ai"
	"modl-go/internal/config"
	"modl-go/internal/httpx"
	"modl-go/internal/models"
	"modl-go/internal/modules/role"
	"modl-go/internal/realtime"
	"modl-go/internal/storage"

	"github.com/go-chi/chi/v5"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type ApplyAIPunishmentInput struct {
	TicketID      string `json:"ticketId"`
	TypeOrdinal   *int   `json:"typeOrdinal,omitempty"`
	Severity      string `json:"severity,omitempty"`
	Reason        string `json:"reason,omitempty"`
	ResolveTicket *bool  `json:"resolveTicket,omitempty"`
}

type AIApplyFunc func(ctx context.Context, srv *models.Server, staffEmail string, in ApplyAIPunishmentInput) (string, error)
type AIDismissFunc func(ctx context.Context, srv *models.Server, staffEmail, ticketID string, resolveTicket bool, reason string) error

type Handler struct {
	db        *sql.DB
	cfg       *config.Config
	hub       *realtime.Hub
	roles     *role.Handler
	storage   *storage.LocalStore
	aiApply   AIApplyFunc
	aiDismiss AIDismissFunc
}

func (h *Handler) SetAIActionExecutor(applyFn AIApplyFunc, dismissFn AIDismissFunc) {
	h.aiApply = applyFn
	h.aiDismiss = dismissFn
}

func (h *Handler) EnsureDefaultPunishmentTypes(ctx context.Context, serverID string) {
	_ = h.loadPunishmentTypes(ctx, serverID)
}

func NewHandler(db *sql.DB, cfg *config.Config, hub *realtime.Hub, roles *role.Handler, store *storage.LocalStore) *Handler {
	return &Handler{db: db, cfg: cfg, hub: hub, roles: roles, storage: store}
}

func (h *Handler) RegisterPanelRoutes(r chi.Router) {
	r.Route("/settings", func(r chi.Router) {
		// General settings routes
		r.Group(func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{
				Rule:   models.RuleRequirePermission,
				View:   "admin.settings.view",
				Modify: "admin.settings.modify",
			}))
			r.Get("/general", h.getGeneralSettings)
			r.Patch("/general", h.patchGeneralSettings)
			r.Get("/ticket-labels", h.getTicketLabels)
			r.Patch("/ticket-labels", h.patchTicketLabels)
			r.Get("/status-thresholds", h.getStatusThresholds)
			r.Patch("/status-thresholds", h.patchStatusThresholds)
			r.Get("/replay-retention", h.getReplayRetention)
			r.Patch("/replay-retention", h.patchReplayRetention)
			r.Get("/webhooks", h.getWebhooks)
			r.Patch("/webhooks", h.patchWebhooks)
			r.Post("/webhooks/test", h.testWebhook)
			r.Get("/ticket-forms", h.getTicketForms)
			r.Patch("/ticket-forms", h.patchTicketForms)
			r.Get("/ticket-forms/{type}", h.getTicketFormByType)
			r.Get("/quick-responses", h.getQuickResponses)
			r.Patch("/quick-responses", h.patchQuickResponses)
			r.Post("/upload-icon", h.uploadIcon)
		})

		// AI moderation routes
		r.Group(func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{
				Rule:   models.RuleRequirePermission,
				View:   "admin.settings.view.punishments",
				Modify: "admin.settings.modify.punishments",
			}))
			r.Get("/ai-moderation", h.getAIModeration)
			r.Patch("/ai-moderation", h.patchAIModeration)
			r.Get("/ai-punishment-types", h.getAIPunishmentTypes)
			r.Get("/ai-credentials", h.getAICredentials)
			r.Patch("/ai-credentials", h.patchAICredentials)
			r.Post("/ai-credentials/test", h.testAICredentials)
			r.Post("/ai-dismiss-suggestion/{ticketId}", h.dismissAISuggestion)
		})

		r.With(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{Rule: models.RulePermitAll})).
			Post("/ai-apply-punishment/{ticketId}", h.applyAIPunishment)

		// Punishment types
		r.Route("/punishment-types", func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{Rule: models.RulePunishmentTypeAccess}))
			r.Get("/", h.getPanelPunishmentTypes)
			r.Get("/{ordinal}", h.getPanelPunishmentType)
			r.Patch("/{ordinal}", h.updatePunishmentType)
			r.Post("/", h.createPunishmentType)
			r.Post("/reset", h.resetPunishmentTypes)
			r.Post("/reorder", h.reorderPunishmentTypes)
			r.Delete("/{ordinal}", h.deletePunishmentType)
		})

		// API keys (super admin only)
		r.Group(func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{Rule: models.RuleSuperAdmin}))
			r.Post("/api-keys/{type}/generate", h.generateAPIKey)
			r.Get("/api-keys/{type}/reveal", h.revealAPIKey)
			r.Delete("/api-keys/{type}", h.deleteAPIKey)
			r.Get("/api-keys/{type}/exists", h.existsAPIKey)
		})

		// Domain settings
		r.Route("/domain", func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.roles, models.AccessPolicy{
				Rule:   models.RuleRequirePermission,
				View:   "admin.settings.view.domain",
				Modify: "admin.settings.modify.domain",
			}))
			r.Get("/", h.getDomainSettings)
			r.Post("/", h.configureDomain)
			r.Post("/verify", h.verifyDomain)
			r.Delete("/", h.removeDomain)
		})
	})
}

func (h *Handler) RegisterPublicRoutes(r chi.Router) {
	r.Get("/settings", h.getPublicSettings)
}

func (h *Handler) RegisterMinecraftV1Routes(r chi.Router) {
	r.Get("/punishments/types", h.getMinecraftPunishmentTypesV1)
}

func (h *Handler) RegisterMinecraftV3Routes(r chi.Router) {
	r.Get("/punishments/types", h.getMinecraftPunishmentTypesV3)
}

// --- Versioned settings persistence helpers ---

func (h *Handler) loadSetting(ctx context.Context, serverID, typ string, msg proto.Message) (int64, int64, bool) {
	var dataJSON string
	var version, updatedAt int64
	err := h.db.QueryRowContext(ctx,
		`SELECT data_json, version, updated_at FROM settings WHERE server_id = ? AND type = ? LIMIT 1`,
		serverID, typ).Scan(&dataJSON, &version, &updatedAt)
	if err != nil {
		return 1, httpx.NowMs(), false
	}
	if msg != nil && dataJSON != "" {
		_ = (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal([]byte(dataJSON), msg)
	}
	return version, updatedAt, true
}

func (h *Handler) saveSetting(ctx context.Context, serverID, typ string, msg proto.Message, expectedVersion *int64) (int64, int64, error) {
	now := httpx.NowMs()
	var currentVer int64
	err := h.db.QueryRowContext(ctx, `SELECT version FROM settings WHERE server_id = ? AND type = ? LIMIT 1`, serverID, typ).Scan(&currentVer)
	exists := err == nil
	if !exists {
		currentVer = 1
	}
	if expectedVersion != nil && *expectedVersion > 0 && exists && *expectedVersion != currentVer {
		return currentVer, 0, fmt.Errorf("CONFLICT:%d", currentVer)
	}
	newVer := currentVer + 1
	if !exists {
		newVer = 1
	}
	b, _ := (protojson.MarshalOptions{EmitUnpopulated: true}).Marshal(msg)
	_, err = h.db.ExecContext(ctx, `
		INSERT INTO settings (id, server_id, type, data_json, version, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(server_id, type) DO UPDATE SET data_json=excluded.data_json, version=excluded.version, updated_at=excluded.updated_at`,
		httpx.NewID(), serverID, typ, string(b), newVer, now,
	)
	return newVer, now, err
}

func metaPB(ver, updatedAt int64) *modlv1.SettingsMeta {
	return &modlv1.SettingsMeta{
		Version:   ver,
		UpdatedAt: timestamppb.New(time.UnixMilli(updatedAt)),
	}
}

func (h *Handler) invalidate(serverID string) {
	if h.hub != nil {
		h.hub.InvalidatePanel(serverID, modlv1.PanelResource_PANEL_RESOURCE_SETTINGS, "")
	}
}

// --- General settings ---

func defaultGeneralSettings(srv *models.Server) *modlv1.GeneralSettings {
	name := "OrbitalSMP"
	if srv != nil && srv.ServerName != "" {
		name = srv.ServerName
	}
	return &modlv1.GeneralSettings{
		ServerDisplayName: name,
		DefaultLanguage:   "en",
	}
}

func (h *Handler) getGeneralSettings(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	gs := defaultGeneralSettings(srv)
	ver, upd, _ := h.loadSetting(r.Context(), srv.ID, "general", gs)
	if strings.EqualFold(strings.TrimSpace(gs.ServerDisplayName), "modl") {
		gs.ServerDisplayName = "OrbitalSMP"
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.GeneralSettingsEnvelope{Data: gs, Meta: metaPB(ver, upd)})
}

func (h *Handler) patchGeneralSettings(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PatchGeneralSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	gs := defaultGeneralSettings(srv)
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "general", gs)
	if req.ServerDisplayName != nil {
		gs.ServerDisplayName = *req.ServerDisplayName
	}
	if req.DiscordWebhookUrl != nil {
		gs.DiscordWebhookUrl = *req.DiscordWebhookUrl
	}
	if req.HomepageIconUrl != nil {
		gs.HomepageIconUrl = *req.HomepageIconUrl
	}
	if req.PanelIconUrl != nil {
		gs.PanelIconUrl = *req.PanelIconUrl
	}
	if req.DefaultLanguage != nil {
		gs.DefaultLanguage = *req.DefaultLanguage
	}
	ver, upd, err := h.saveSetting(r.Context(), srv.ID, "general", gs, &req.ExpectedVersion)
	if err != nil {
		h.handleSaveErr(w, r, err)
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.GeneralSettingsEnvelope{Data: gs, Meta: metaPB(ver, upd)})
}

// --- Ticket Labels ---

func (h *Handler) getTicketLabels(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	tl := &modlv1.TicketLabelSettings{Labels: []*modlv1.Label{}}
	ver, upd, _ := h.loadSetting(r.Context(), srv.ID, "ticketLabels", tl)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.TicketLabelSettingsEnvelope{Data: tl, Meta: metaPB(ver, upd)})
}

func (h *Handler) patchTicketLabels(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PatchTicketLabelSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	tl := &modlv1.TicketLabelSettings{Labels: req.Labels}
	ver, upd, err := h.saveSetting(r.Context(), srv.ID, "ticketLabels", tl, &req.ExpectedVersion)
	if err != nil {
		h.handleSaveErr(w, r, err)
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.TicketLabelSettingsEnvelope{Data: tl, Meta: metaPB(ver, upd)})
}

// --- Offender Thresholds ---

func defaultThresholds() *modlv1.OffenderThresholdSettings {
	return &modlv1.OffenderThresholdSettings{
		Social:   &modlv1.CategoryThresholds{Medium: 10, Habitual: 25, PointExpiryMonths: 6},
		Gameplay: &modlv1.CategoryThresholds{Medium: 15, Habitual: 35, PointExpiryMonths: 12},
	}
}

func (h *Handler) getStatusThresholds(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	st := defaultThresholds()
	ver, upd, _ := h.loadSetting(r.Context(), srv.ID, "statusThresholds", st)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.OffenderThresholdSettingsEnvelope{Data: st, Meta: metaPB(ver, upd)})
}

func (h *Handler) patchStatusThresholds(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PatchStatusThresholdSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	st := req.Settings
	if st == nil {
		st = defaultThresholds()
	}
	ver, upd, err := h.saveSetting(r.Context(), srv.ID, "statusThresholds", st, &req.ExpectedVersion)
	if err != nil {
		h.handleSaveErr(w, r, err)
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.OffenderThresholdSettingsEnvelope{Data: st, Meta: metaPB(ver, upd)})
}

// --- Replay Retention (stripped -> disabled stub for panel settings compatibility) ---

func (h *Handler) getReplayRetention(w http.ResponseWriter, r *http.Request) {
	rr := &modlv1.ReplayRetentionSettings{Enabled: false, Days: 0}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ReplayRetentionSettingsEnvelope{Data: rr, Meta: metaPB(1, httpx.NowMs())})
}

func (h *Handler) patchReplayRetention(w http.ResponseWriter, r *http.Request) {
	rr := &modlv1.ReplayRetentionSettings{Enabled: false, Days: 0}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ReplayRetentionSettingsEnvelope{Data: rr, Meta: metaPB(1, httpx.NowMs())})
}

// --- AI Moderation ---

func (h *Handler) getAIModeration(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	aiSet := &modlv1.AIModerationSettings{AiPunishmentConfigs: map[string]*modlv1.AIPunishmentConfig{}}
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "aiModeration", aiSet)
	httpx.WriteProto(w, r, http.StatusOK, aiSet)
}

func (h *Handler) patchAIModeration(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.UpdateAIModerationSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	aiSet := &modlv1.AIModerationSettings{AiPunishmentConfigs: map[string]*modlv1.AIPunishmentConfig{}}
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "aiModeration", aiSet)
	if req.EnableAiReview != nil {
		aiSet.EnableAiReview = *req.EnableAiReview
	}
	if req.EnableAutomatedActions != nil {
		aiSet.EnableAutomatedActions = *req.EnableAutomatedActions
	}
	if req.AiPunishmentConfigs != nil {
		m := make(map[string]*modlv1.AIPunishmentConfig, len(req.AiPunishmentConfigs))
		for k, v := range req.AiPunishmentConfigs {
			en := false
			if v.Enabled != nil {
				en = *v.Enabled
			}
			m[k] = &modlv1.AIPunishmentConfig{Id: v.Id, Name: v.Name, AiDescription: v.AiDescription, Enabled: en}
		}
		aiSet.AiPunishmentConfigs = m
	}
	_, _, _ = h.saveSetting(r.Context(), srv.ID, "aiModeration", aiSet, nil)
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, aiSet)
}

func (h *Handler) getAIPunishmentTypes(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	aiSet := &modlv1.AIModerationSettings{AiPunishmentConfigs: map[string]*modlv1.AIPunishmentConfig{}}
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "aiModeration", aiSet)

	out := make([]map[string]any, 0, len(types))
	for _, pt := range types {
		ord := int32(0)
		if pt.Ordinal != nil {
			ord = *pt.Ordinal
		}
		key := strconv.Itoa(int(ord))
		cfg := aiSet.AiPunishmentConfigs[key]
		enabled := false
		aiDesc := pt.StaffDescription
		if cfg != nil {
			enabled = cfg.Enabled
			if strings.TrimSpace(cfg.AiDescription) != "" {
				aiDesc = cfg.AiDescription
			}
		}
		out = append(out, map[string]any{
			"id":               ord,
			"ordinal":          ord,
			"name":             pt.Name,
			"category":         pt.Category,
			"staffDescription": pt.StaffDescription,
			"aiDescription":    aiDesc,
			"enabled":          enabled,
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"types": out})
}

func (h *Handler) applyAIPunishment(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	email := httpx.GetSessionEmail(r)
	ticketID := chi.URLParam(r, "ticketId")
	var in ApplyAIPunishmentInput
	_ = json.NewDecoder(r.Body).Decode(&in)
	in.TicketID = ticketID

	if h.aiApply != nil {
		msg, err := h.aiApply(r.Context(), srv, email, in)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
			return
		}
		if msg == "" {
			msg = "AI recommended punishment applied and ticket resolved"
		}
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.AISuggestionActionResponse{
			Success: true,
			Message: msg,
		})
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.AISuggestionActionResponse{
		Success: true,
		Message: "AI suggestion applied",
	})
}

func (h *Handler) dismissAISuggestion(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	email := httpx.GetSessionEmail(r)
	ticketID := chi.URLParam(r, "ticketId")
	var req struct {
		ResolveTicket bool   `json:"resolveTicket"`
		Reason        string `json:"reason"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	if h.aiDismiss != nil {
		if err := h.aiDismiss(r.Context(), srv, email, ticketID, req.ResolveTicket, req.Reason); err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
			return
		}
	} else {
		_, _ = h.db.ExecContext(r.Context(), `UPDATE tickets SET ai_analysis_json = NULL, updated_at = ? WHERE server_id = ? AND id = ?`, httpx.NowMs(), srv.ID, ticketID)
	}
	msg := "AI suggestion dismissed"
	if req.ResolveTicket {
		msg = "AI suggestion dismissed and report resolved"
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.AISuggestionActionResponse{
		Success: true,
		Message: msg,
	})
}

// --- Webhooks ---

func defaultWebhooks() *modlv1.WebhookSettings {
	return &modlv1.WebhookSettings{
		BotName:       "OrbitalSMP Moderation",
		Notifications: &modlv1.WebhookNotificationSettings{},
		EmbedTemplates: &modlv1.WebhookEmbedTemplates{
			NewTickets:     &modlv1.WebhookEmbedTemplate{},
			NewPunishments: &modlv1.WebhookEmbedTemplate{},
			AuditLogs:      &modlv1.WebhookEmbedTemplate{},
		},
	}
}

func (h *Handler) getWebhooks(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	ws := defaultWebhooks()
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "webhooks", ws)
	if strings.EqualFold(strings.TrimSpace(ws.BotName), "modl") {
		ws.BotName = "OrbitalSMP Moderation"
	}
	httpx.WriteProto(w, r, http.StatusOK, ws)
}

func (h *Handler) patchWebhooks(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.UpdateWebhookSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	ws := defaultWebhooks()
	ws.DiscordWebhookUrl = req.DiscordWebhookUrl
	ws.DiscordAdminRoleId = req.DiscordAdminRoleId
	ws.BotName = req.BotName
	ws.AvatarUrl = req.AvatarUrl
	if req.Enabled != nil {
		ws.Enabled = *req.Enabled
	}
	if req.Notifications != nil {
		ws.Notifications = &modlv1.WebhookNotificationSettings{
			NewTickets:     req.Notifications.NewTickets != nil && *req.Notifications.NewTickets,
			NewPunishments: req.Notifications.NewPunishments != nil && *req.Notifications.NewPunishments,
			AuditLogs:      req.Notifications.AuditLogs != nil && *req.Notifications.AuditLogs,
		}
	}
	_, _, _ = h.saveSetting(r.Context(), srv.ID, "webhooks", ws, nil)
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, ws)
}

func (h *Handler) testWebhook(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	ws := defaultWebhooks()
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "webhooks", ws)
	if strings.TrimSpace(ws.DiscordWebhookUrl) == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Failed to send webhook test")
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"username": ws.BotName,
		"embeds": []map[string]any{{
			"title":       "OrbitalSMP Webhook Test",
			"description": "Your Discord webhook is configured correctly.",
			"color":       5793266,
		}},
	})
	resp, err := (&http.Client{Timeout: 8 * time.Second}).Post(ws.DiscordWebhookUrl, "application/json", bytes.NewReader(payload))
	if err != nil || resp.StatusCode >= 300 {
		if resp != nil {
			_ = resp.Body.Close()
		}
		httpx.WriteError(w, r, http.StatusBadRequest, "Failed to send webhook test")
		return
	}
	_ = resp.Body.Close()
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.WebhookTestResponse{Message: "Webhook test sent successfully"})
}

// --- Ticket Forms ---

func defaultTicketForms() *modlv1.TicketFormSettings {
	mk := func() *modlv1.TicketForm {
		return &modlv1.TicketForm{
			Fields:   []*modlv1.FormField{},
			Sections: []*modlv1.FormSection{},
		}
	}
	return &modlv1.TicketFormSettings{
		Bug:         mk(),
		Support:     mk(),
		Application: mk(),
		Player:      mk(),
		Chat:        mk(),
	}
}

func (h *Handler) getTicketForms(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	tf := defaultTicketForms()
	ver, upd, _ := h.loadSetting(r.Context(), srv.ID, "ticketForms", tf)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.TicketFormSettingsEnvelope{Data: tf, Meta: metaPB(ver, upd)})
}

func (h *Handler) patchTicketForms(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PatchTicketFormSettingsRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	tf := req.Settings
	if tf == nil {
		tf = defaultTicketForms()
	}
	ver, upd, err := h.saveSetting(r.Context(), srv.ID, "ticketForms", tf, &req.ExpectedVersion)
	if err != nil {
		h.handleSaveErr(w, r, err)
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.TicketFormSettingsEnvelope{Data: tf, Meta: metaPB(ver, upd)})
}

func (h *Handler) getTicketFormByType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	tf := defaultTicketForms()
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "ticketForms", tf)
	typ := strings.ToLower(chi.URLParam(r, "type"))
	var out *modlv1.TicketForm
	switch typ {
	case "bug":
		out = tf.Bug
	case "support":
		out = tf.Support
	case "application":
		out = tf.Application
	case "player":
		out = tf.Player
	case "chat":
		out = tf.Chat
	}
	if out == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Ticket form not found")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, out)
}

// --- Quick Responses ---

func (h *Handler) getQuickResponses(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	qr := &modlv1.QuickResponseSettings{Categories: []*modlv1.QuickResponseCategory{}}
	ver, upd, _ := h.loadSetting(r.Context(), srv.ID, "quickResponses", qr)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.QuickResponseSettingsEnvelope{Data: qr, Meta: metaPB(ver, upd)})
}

func (h *Handler) patchQuickResponses(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PatchQuickResponsesRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	qr := &modlv1.QuickResponseSettings{Categories: req.Categories}
	ver, upd, err := h.saveSetting(r.Context(), srv.ID, "quickResponses", qr, &req.ExpectedVersion)
	if err != nil {
		h.handleSaveErr(w, r, err)
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.QuickResponseSettingsEnvelope{Data: qr, Meta: metaPB(ver, upd)})
}

// --- Icon Upload ---

func (h *Handler) uploadIcon(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid multipart form")
		return
	}
	file, header, err := r.FormFile("icon")
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Missing icon file")
		return
	}
	defer file.Close()
	iconType := strings.ToLower(strings.TrimSpace(r.FormValue("iconType")))
	ct := header.Header.Get("Content-Type")
	if ct == "" {
		ct = "image/png"
	}
	rec, err := h.storage.Save(r.Context(), srv.ID, "icons", header.Filename, ct, file)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to save icon")
		return
	}
	urlPath := "/v1/public/media/file/" + rec.ID
	gs := defaultGeneralSettings(srv)
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "general", gs)
	if iconType == "homepage" {
		gs.HomepageIconUrl = urlPath
	} else {
		gs.PanelIconUrl = urlPath
	}
	_, _, _ = h.saveSetting(r.Context(), srv.ID, "general", gs, nil)
	h.invalidate(srv.ID)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"url": urlPath, "iconUrl": urlPath})
}

// --- Punishment Types ---

func defaultPunishmentTypes() []*modlv1.PunishmentType {
	dur := func(v int32, u, t string) *modlv1.DurationDetail {
		return &modlv1.DurationDetail{Value: v, Unit: u, Type: t}
	}
	lvl := func(f, m, hb *modlv1.DurationDetail) *modlv1.OffenseLevelDurations {
		return &modlv1.OffenseLevelDurations{First: f, Medium: m, Habitual: hb}
	}
	boolPtr := func(b bool) *bool { return &b }
	mk := func(ord int32, name, cat, staffDesc, playerDesc string, cust, appeal, altBlock, wipe bool, durs *modlv1.PunishmentDurations, pts *modlv1.PunishmentPoints) *modlv1.PunishmentType {
		return &modlv1.PunishmentType{
			Id:                &ord,
			Ordinal:           &ord,
			Name:              name,
			Category:          cat,
			Customizable:      &cust,
			Appealable:        &appeal,
			CanBeAltBlocking:  &altBlock,
			CanBeStatWiping:   &wipe,
			StaffDescription:  staffDesc,
			PlayerDescription: playerDesc,
			Durations:         durs,
			Points:            pts,
		}
	}
	permMute := dur(0, "", "permanent_mute")
	permBan := dur(0, "", "permanent_ban")

	securityBan := mk(3, "Security Ban", "Administrative", "Lock a compromised or suspicious account until secured", "Your account has been locked for security reasons. Please secure it and appeal.", false, true, false, false, nil, nil)
	securityBan.SingleSeverityPunishment = boolPtr(true)
	securityBan.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	badUsername := mk(10, "Bad Username", "Social", "Restrict player until their offensive or impersonating username is changed", "Your username violates OrbitalSMP rules. Change your username and appeal to rejoin.", true, true, false, false, nil, &modlv1.PunishmentPoints{Low: 2, Regular: 4, Severe: 8})
	badUsername.SingleSeverityPunishment = boolPtr(true)
	badUsername.PermanentUntilUsernameChange = boolPtr(true)
	badUsername.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	badSkin := mk(11, "Bad Skin", "Social", "Restrict player until their offensive or inappropriate skin/cape is changed", "Your skin violates OrbitalSMP rules. Change your skin and appeal to rejoin.", true, true, false, false, nil, &modlv1.PunishmentPoints{Low: 2, Regular: 4, Severe: 8})
	badSkin.SingleSeverityPunishment = boolPtr(true)
	badSkin.PermanentUntilSkinChange = boolPtr(true)
	badSkin.SingleSeverityDurations = lvl(permBan, permBan, permBan)

	return []*modlv1.PunishmentType{
		// Administrative Actions (0..5)
		mk(0, "Kick", "Administrative", "Kick a player from the server", "You were kicked from OrbitalSMP", false, false, false, false, nil, nil),
		mk(1, "Manual Mute", "Administrative", "Manually mute a player with a custom duration and reason", "You are muted in chat on OrbitalSMP", false, true, true, false, nil, nil),
		mk(2, "Manual Ban", "Administrative", "Manually ban a player with a custom duration and reason", "You are banned from OrbitalSMP", false, true, true, true, nil, nil),
		securityBan,
		mk(4, "Linked Ban", "Administrative", "Ban an alt account linked to an existing banned account", "Your account was banned for being linked to a punished account", false, true, true, false, nil, nil),
		mk(5, "Blacklist", "Administrative", "Permanently blacklist a player and all associated alt accounts", "You are permanently blacklisted from OrbitalSMP", false, false, true, true, nil, nil),

		// Chat & Social (6..11)
		mk(6, "Chat Abuse", "Social", "Spam, flooding, cap abuse, or disruptive chat behavior", "You were muted for Chat Abuse (spam/flooding)", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(30, "minutes", "mute"), dur(2, "hours", "mute"), dur(6, "hours", "mute")),
			Regular: lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(3, "days", "mute")),
			Severe:  lvl(dur(3, "days", "mute"), dur(7, "days", "mute"), dur(14, "days", "mute")),
		}, &modlv1.PunishmentPoints{Low: 1, Regular: 3, Severe: 6}),
		mk(7, "Anti Social", "Social", "Harassment, hate speech, slurs, toxicity, or bullying", "You were punished for Anti-Social behavior (toxicity/harassment)", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(3, "days", "mute")),
			Regular: lvl(dur(3, "days", "mute"), dur(7, "days", "mute"), dur(14, "days", "mute")),
			Severe:  lvl(dur(14, "days", "mute"), dur(30, "days", "mute"), permMute),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		mk(8, "Targeting", "Social", "Targeted harassment, doxxing threats, or witch-hunting", "You were punished for Targeting / Harassment", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "mute"), dur(3, "days", "mute"), dur(7, "days", "mute")),
			Regular: lvl(dur(7, "days", "mute"), dur(14, "days", "mute"), dur(30, "days", "mute")),
			Severe:  lvl(dur(30, "days", "ban"), permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 4, Regular: 8, Severe: 15}),
		mk(9, "Bad Content", "Social", "NSFW content, advertising server IPs, or scam/phishing links", "You were punished for sharing inappropriate content or advertising", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(6, "hours", "mute"), dur(1, "days", "mute"), dur(7, "days", "mute")),
			Regular: lvl(dur(3, "days", "mute"), dur(14, "days", "mute"), dur(30, "days", "mute")),
			Severe:  lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		badUsername,
		badSkin,

		// Game & Account (12..17)
		mk(12, "Team Abuse", "Gameplay", "Inside-griefing teammates, cross-teaming abuse, or team rule violations", "You were banned for Team Abuse", true, true, false, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "ban"), dur(3, "days", "ban"), dur(7, "days", "ban")),
			Regular: lvl(dur(3, "days", "ban"), dur(7, "days", "ban"), dur(14, "days", "ban")),
			Severe:  lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 3, Regular: 6, Severe: 12}),
		mk(13, "Game Abuse", "Gameplay", "Bug abuse, glitching, lag machines, or spawn-trapping exploits", "You were banned for Game Abuse / Exploiting", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(1, "days", "ban"), dur(7, "days", "ban"), dur(14, "days", "ban")),
			Regular: lvl(dur(7, "days", "ban"), dur(14, "days", "ban"), dur(30, "days", "ban")),
			Severe:  lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 5, Regular: 10, Severe: 18}),
		mk(14, "Cheating", "Gameplay", "Hacked clients, KillAura, Fly, X-Ray, ESP, macros, or unfair modifications", "You were banned for Cheating / Unfair Advantage", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(14, "days", "ban"), dur(30, "days", "ban")),
			Regular: lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), dur(90, "days", "ban")),
			Severe:  lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
		}, &modlv1.PunishmentPoints{Low: 8, Regular: 15, Severe: 25}),
		mk(15, "Game Trading", "Gameplay", "IRL trading (RMT), real-money scamming, or payment chargebacks", "You were banned for IRL Trading / Illegal Game Trading", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), permBan),
			Regular: lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 10, Regular: 18, Severe: 30}),
		mk(16, "Account Abuse", "Gameplay", "Ban evasion, alt farming, or account sharing abuse", "You were banned for Account Abuse / Ban Evasion", true, true, true, false, &modlv1.PunishmentDurations{
			Low:     lvl(dur(7, "days", "ban"), dur(30, "days", "ban"), dur(90, "days", "ban")),
			Regular: lvl(dur(30, "days", "ban"), dur(90, "days", "ban"), permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 8, Regular: 15, Severe: 25}),
		mk(17, "Systems Abuse", "Gameplay", "Item duplication, economy exploits, server crashing, or DDoS threats", "You were banned for Systems Abuse / Severe Exploiting", true, true, true, true, &modlv1.PunishmentDurations{
			Low:     lvl(dur(14, "days", "ban"), dur(30, "days", "ban"), permBan),
			Regular: lvl(dur(30, "days", "ban"), permBan, permBan),
			Severe:  lvl(permBan, permBan, permBan),
		}, &modlv1.PunishmentPoints{Low: 12, Regular: 20, Severe: 35}),
	}
}

func (h *Handler) loadPunishmentTypes(ctx context.Context, serverID string) []*modlv1.PunishmentType {
	var dataJSON string
	err := h.db.QueryRowContext(ctx, `SELECT data_json FROM settings WHERE server_id = ? AND type = 'punishmentTypes' LIMIT 1`, serverID).Scan(&dataJSON)
	if err != nil || dataJSON == "" {
		defs := defaultPunishmentTypes()
		h.savePunishmentTypes(ctx, serverID, defs)
		return defs
	}
	var wrap modlv1.PanelPunishmentTypesResponse
	if (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal([]byte(dataJSON), &wrap) == nil && len(wrap.PunishmentTypes) > 0 {
		return wrap.PunishmentTypes
	}
	return defaultPunishmentTypes()
}

func (h *Handler) savePunishmentTypes(ctx context.Context, serverID string, types []*modlv1.PunishmentType) {
	wrap := &modlv1.PanelPunishmentTypesResponse{PunishmentTypes: types}
	b, _ := (protojson.MarshalOptions{EmitUnpopulated: true}).Marshal(wrap)
	now := httpx.NowMs()
	_, _ = h.db.ExecContext(ctx, `
		INSERT INTO settings (id, server_id, type, data_json, version, updated_at)
		VALUES (?, ?, 'punishmentTypes', ?, 1, ?)
		ON CONFLICT(server_id, type) DO UPDATE SET data_json=excluded.data_json, version=settings.version+1, updated_at=excluded.updated_at`,
		httpx.NewID(), serverID, string(b), now,
	)
	_, _ = h.db.ExecContext(ctx, `UPDATE servers SET punishment_types_updated_at = ?, staff_permissions_updated_at = ?, updated_at = ? WHERE id = ?`, now, now, now, serverID)
}

func (h *Handler) getPanelPunishmentTypes(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelPunishmentTypesResponse{PunishmentTypes: types})
}

func (h *Handler) getPanelPunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	ord, err := strconv.Atoi(chi.URLParam(r, "ordinal"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid ordinal")
		return
	}
	for _, t := range h.loadPunishmentTypes(r.Context(), srv.ID) {
		if t.Ordinal != nil && int(*t.Ordinal) == ord {
			httpx.WriteProto(w, r, http.StatusOK, t)
			return
		}
	}
	httpx.WriteError(w, r, http.StatusNotFound, "Punishment type not found")
}

func (h *Handler) createPunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.PunishmentTypeRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	maxOrd := int32(4)
	for _, t := range types {
		if t.Ordinal != nil && *t.Ordinal > maxOrd {
			maxOrd = *t.Ordinal
		}
	}
	newOrd := maxOrd + 1
	cust := true
	pt := fromPunishmentTypeReq(&req, newOrd, cust)
	types = append(types, pt)
	h.savePunishmentTypes(r.Context(), srv.ID, types)
	if h.hub != nil {
		h.hub.InvalidatePanel(srv.ID, modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES, "")
	}
	httpx.WriteProto(w, r, http.StatusOK, pt)
}

func (h *Handler) updatePunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	ord, err := strconv.Atoi(chi.URLParam(r, "ordinal"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid ordinal")
		return
	}
	var req modlv1.PunishmentTypeRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	for i, t := range types {
		if t.Ordinal != nil && int(*t.Ordinal) == ord {
			cust := t.Customizable != nil && *t.Customizable
			updated := fromPunishmentTypeReq(&req, int32(ord), cust)
			types[i] = updated
			h.savePunishmentTypes(r.Context(), srv.ID, types)
			if h.hub != nil {
				h.hub.InvalidatePanel(srv.ID, modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES, "")
			}
			httpx.WriteProto(w, r, http.StatusOK, updated)
			return
		}
	}
	httpx.WriteError(w, r, http.StatusNotFound, "Punishment type not found")
}

func (h *Handler) resetPunishmentTypes(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	defs := defaultPunishmentTypes()
	h.savePunishmentTypes(r.Context(), srv.ID, defs)
	if h.hub != nil {
		h.hub.InvalidatePanel(srv.ID, modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES, "")
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelPunishmentTypesResponse{PunishmentTypes: defs})
}

func (h *Handler) reorderPunishmentTypes(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req struct {
		Category string  `json:"category"` // "Social" or "Gameplay"
		Ordinals []int32 `json:"ordinals"` // Existing ordinals in desired new slot order
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Ordinals) == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "category and ordinals are required")
		return
	}
	cat := strings.TrimSpace(req.Category)
	if cat != "Social" && cat != "Gameplay" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Only 'Social' or 'Gameplay' categories can be reordered")
		return
	}

	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	byOrd := make(map[int32]*modlv1.PunishmentType, len(types))
	var catOldOrds []int32
	for _, pt := range types {
		if pt.Ordinal == nil {
			continue
		}
		byOrd[*pt.Ordinal] = pt
		if pt.Category == cat && *pt.Ordinal >= 6 {
			catOldOrds = append(catOldOrds, *pt.Ordinal)
		}
	}
	if len(req.Ordinals) != len(catOldOrds) {
		httpx.WriteError(w, r, http.StatusBadRequest, "ordinals list must include all custom types in category")
		return
	}
	// Sort target slot ordinals ascending (e.g. 6..11 for Social, 12..17 for Gameplay)
	for i := 0; i < len(catOldOrds); i++ {
		for j := i + 1; j < len(catOldOrds); j++ {
			if catOldOrds[j] < catOldOrds[i] {
				catOldOrds[i], catOldOrds[j] = catOldOrds[j], catOldOrds[i]
			}
		}
	}
	cloned := make(map[int32]*modlv1.PunishmentType, len(req.Ordinals))
	for idx, oldOrd := range req.Ordinals {
		src, ok := byOrd[oldOrd]
		if !ok || src.Category != cat || oldOrd < 6 {
			httpx.WriteError(w, r, http.StatusBadRequest, "invalid ordinal in reorder request")
			return
		}
		cp := proto.Clone(src).(*modlv1.PunishmentType)
		newOrd := catOldOrds[idx]
		cp.Id = &newOrd
		cp.Ordinal = &newOrd
		cloned[newOrd] = cp
	}

	rebuilt := make([]*modlv1.PunishmentType, 0, len(types))
	for _, pt := range types {
		if pt.Ordinal != nil && pt.Category == cat && *pt.Ordinal >= 6 {
			if repl, ok := cloned[*pt.Ordinal]; ok {
				rebuilt = append(rebuilt, repl)
				continue
			}
		}
		rebuilt = append(rebuilt, pt)
	}

	h.savePunishmentTypes(r.Context(), srv.ID, rebuilt)
	if h.hub != nil {
		h.hub.InvalidatePanel(srv.ID, modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES, "")
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelPunishmentTypesResponse{PunishmentTypes: rebuilt})
}

func (h *Handler) deletePunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	ord, err := strconv.Atoi(chi.URLParam(r, "ordinal"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid ordinal")
		return
	}
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	var kept []*modlv1.PunishmentType
	found := false
	for _, t := range types {
		if t.Ordinal != nil && int(*t.Ordinal) == ord {
			found = true
			continue
		}
		kept = append(kept, t)
	}
	if !found {
		httpx.WriteError(w, r, http.StatusNotFound, "Punishment type not found")
		return
	}
	h.savePunishmentTypes(r.Context(), srv.ID, kept)
	if h.hub != nil {
		h.hub.InvalidatePanel(srv.ID, modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES, "")
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true})
}

func fromPunishmentTypeReq(req *modlv1.PunishmentTypeRequest, ord int32, cust bool) *modlv1.PunishmentType {
	return &modlv1.PunishmentType{
		Id:                           &ord,
		Ordinal:                      &ord,
		Name:                         req.Name,
		Category:                     req.Category,
		Customizable:                 &cust,
		Durations:                    req.Durations,
		SingleSeverityPunishment:     req.SingleSeverityPunishment,
		SingleSeverityDurations:      req.SingleSeverityDurations,
		SingleSeverityPoints:         req.SingleSeverityPoints,
		Points:                       req.Points,
		CustomPoints:                 req.CustomPoints,
		StaffDescription:             req.StaffDescription,
		PlayerDescription:            req.PlayerDescription,
		CanBeAltBlocking:             req.CanBeAltBlocking,
		CanBeStatWiping:              req.CanBeStatWiping,
		Appealable:                   req.Appealable,
		AppealForm:                   req.AppealForm,
		PermanentUntilSkinChange:     req.PermanentUntilSkinChange,
		PermanentUntilUsernameChange: req.PermanentUntilUsernameChange,
	}
}

func (h *Handler) getMinecraftPunishmentTypesV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"status": 200, "punishmentTypes": types})
}

func (h *Handler) getMinecraftPunishmentTypesV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	types := h.loadPunishmentTypes(r.Context(), srv.ID)
	pbData := make([]*modlv1.PunishmentTypesResponse_PunishmentTypeData, 0, len(types))
	for _, t := range types {
		var idVal, ordVal int32
		if t.Id != nil {
			idVal = *t.Id
		}
		if t.Ordinal != nil {
			ordVal = *t.Ordinal
		}
		cust := t.Customizable != nil && *t.Customizable
		item := &modlv1.PunishmentTypesResponse_PunishmentTypeData{
			Id:                           idVal,
			Ordinal:                      ordVal,
			Name:                         t.Name,
			Category:                     t.Category,
			StaffDescription:             t.StaffDescription,
			PlayerDescription:            t.PlayerDescription,
			Durations:                    protoToStruct(t.Durations),
			Points:                       protoToStruct(t.Points),
			CustomPoints:                 t.CustomPoints,
			CanBeAltBlocking:             t.CanBeAltBlocking,
			CanBeStatWiping:              t.CanBeStatWiping,
			SingleSeverityPunishment:     t.SingleSeverityPunishment,
			PermanentUntilSkinChange:     t.PermanentUntilSkinChange,
			PermanentUntilUsernameChange: t.PermanentUntilUsernameChange,
			IsCustomizable:               cust,
		}
		pbData = append(pbData, item)
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PunishmentTypesResponse{
		Status: 200,
		Data:   pbData,
	})
}

func protoToStruct(m proto.Message) *structpb.Struct {
	if m == nil {
		return nil
	}
	b, err := (protojson.MarshalOptions{EmitUnpopulated: true}).Marshal(m)
	if err != nil {
		return nil
	}
	var mp map[string]any
	if json.Unmarshal(b, &mp) != nil {
		return nil
	}
	st, _ := structpb.NewStruct(mp)
	return st
}

// --- API Keys ---

func (h *Handler) generateAPIKey(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	newKey := httpx.RandomAPIKey()
	_, err := h.db.ExecContext(r.Context(), `UPDATE servers SET api_key = ?, updated_at = ? WHERE id = ?`, newKey, httpx.NowMs(), srv.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to generate API key")
		return
	}
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ApiKeyGenerateResponse{
		Message: "API key generated successfully",
		ApiKey:  newKey,
	})
}

func (h *Handler) revealAPIKey(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv.APIKey == "" {
		httpx.WriteError(w, r, http.StatusNotFound, "API key not configured")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ApiKeyRevealResponse{ApiKey: srv.APIKey})
}

func (h *Handler) deleteAPIKey(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE servers SET api_key = '', updated_at = ? WHERE id = ?`, httpx.NowMs(), srv.ID)
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ApiKeyDeleteResponse{Message: "API key deleted"})
}

func (h *Handler) existsAPIKey(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ApiKeyExistsResponse{Exists: srv.APIKey != ""})
}

// --- Domain Settings (self-hosted local DNS/override, no Cloudflare SaaS dependency) ---

func (h *Handler) getDomainSettings(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	domain := srv.CustomDomainOverride
	if domain == "" {
		domain = srv.CustomDomain
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.DomainSettings{
		CustomDomain: domain,
		Status: &modlv1.DomainStatus{
			Domain:          domain,
			Status:          "active",
			CnameConfigured: true,
			SslStatus:       "active",
			LastChecked:     time.Now().UTC().Format(time.RFC3339),
		},
		AccessingFromCustomDomain: strings.EqualFold(httpx.NormalizeServerDomain(r.Host), domain),
		ModlSubdomainUrl:          "https://" + srv.CustomDomain,
		CanManageCustomDomain:     true,
	})
}

func (h *Handler) configureDomain(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv1.ConfigureDomainRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	norm := httpx.NormalizeServerDomain(req.CustomDomain)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE servers SET custom_domain_override = ?, updated_at = ? WHERE id = ?`, norm, httpx.NowMs(), srv.ID)
	srv.CustomDomainOverride = norm
	h.invalidate(srv.ID)
	h.getDomainSettings(w, r)
}

func (h *Handler) verifyDomain(w http.ResponseWriter, r *http.Request) {
	var req modlv1.VerifyDomainRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	norm := httpx.NormalizeServerDomain(req.Domain)
	_, err := net.LookupHost(norm)
	status := "active"
	msg := "Domain verified"
	cnameOK := true
	if err != nil {
		status = "pending"
		msg = "DNS lookup did not resolve yet: " + err.Error()
		cnameOK = false
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.VerifyDomainResponse{
		Status: &modlv1.DomainStatus{
			Domain:          norm,
			Status:          status,
			CnameConfigured: cnameOK,
			SslStatus:       status,
			LastChecked:     time.Now().UTC().Format(time.RFC3339),
		},
		Message: msg,
	})
}

func (h *Handler) removeDomain(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	_, _ = h.db.ExecContext(r.Context(), `UPDATE servers SET custom_domain_override = '', updated_at = ? WHERE id = ?`, httpx.NowMs(), srv.ID)
	h.invalidate(srv.ID)
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.RemoveDomainResponse{Message: "Custom domain removed"})
}

// --- Public Settings ---

func (h *Handler) getPublicSettings(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteProto(w, r, http.StatusOK, &modlv1.PublicSettingsResponse{
			ServerExists:    false,
			DefaultLanguage: "en",
		})
		return
	}
	gs := defaultGeneralSettings(srv)
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "general", gs)
	tf := defaultTicketForms()
	_, _, _ = h.loadSetting(r.Context(), srv.ID, "ticketForms", tf)

	tfBytes, _ := (protojson.MarshalOptions{EmitUnpopulated: true}).Marshal(tf)
	var tfMap map[string]any
	_ = json.Unmarshal(tfBytes, &tfMap)
	tfStruct, _ := structpb.NewStruct(tfMap)

	display := gs.ServerDisplayName
	if strings.TrimSpace(display) == "" || strings.EqualFold(strings.TrimSpace(display), "modl") {
		display = "OrbitalSMP"
	}
	lang := gs.DefaultLanguage
	if strings.TrimSpace(lang) == "" {
		lang = "en"
	}

	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PublicSettingsResponse{
		ServerExists:      true,
		ServerDisplayName: display,
		PanelIconUrl:      gs.PanelIconUrl,
		HomepageIconUrl:   gs.HomepageIconUrl,
		TicketForms:       tfStruct,
		DefaultLanguage:   lang,
	})
}

func (h *Handler) handleSaveErr(w http.ResponseWriter, r *http.Request, err error) {
	if strings.HasPrefix(err.Error(), "CONFLICT:") {
		verStr := strings.TrimPrefix(err.Error(), "CONFLICT:")
		ver, _ := strconv.ParseInt(verStr, 10, 64)
		httpx.WriteJSON(w, http.StatusConflict, map[string]any{
			"status":         http.StatusConflict,
			"error":          "Settings version conflict",
			"message":        "Settings were modified by another user",
			"currentVersion": ver,
		})
		return
	}
	httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to save settings")
}


func (h *Handler) getAICredentials(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	client := ai.NewClient(h.cfg, h.db)
	creds, source := client.ResolveCredentials(r.Context(), srv.ID)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"configured":   strings.TrimSpace(creds.APIKey) != "",
		"provider":     creds.Provider,
		"baseUrl":      creds.BaseURL,
		"model":        creds.Model,
		"systemPrompt": creds.SystemPrompt,
		"maskedKey":    ai.MaskAPIKey(creds.APIKey),
		"source":       source,
	})
}

func (h *Handler) patchAICredentials(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req struct {
		Provider     *string `json:"provider"`
		APIKey       *string `json:"apiKey"`
		BaseURL      *string `json:"baseUrl"`
		Model        *string `json:"model"`
		SystemPrompt *string `json:"systemPrompt"`
		ClearKey     bool    `json:"clearKey"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	client := ai.NewClient(h.cfg, h.db)
	stored, _ := client.LoadStoredCredentials(r.Context(), srv.ID)

	if req.Provider != nil {
		p := strings.ToLower(strings.TrimSpace(*req.Provider))
		if p != "gemini" && p != "openai" {
			httpx.WriteError(w, r, http.StatusBadRequest, "provider must be 'gemini' or 'openai'")
			return
		}
		stored.Provider = p
	}
	if stored.Provider == "" {
		stored.Provider = "gemini"
	}
	if req.BaseURL != nil {
		stored.BaseURL = strings.TrimSpace(*req.BaseURL)
	}
	if req.Model != nil {
		stored.Model = strings.TrimSpace(*req.Model)
	}
	if req.SystemPrompt != nil {
		stored.SystemPrompt = strings.TrimSpace(*req.SystemPrompt)
	}
	if req.ClearKey {
		stored.APIKey = ""
	} else if req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "" {
		stored.APIKey = strings.TrimSpace(*req.APIKey)
	}

	b, _ := json.Marshal(stored)
	now := httpx.NowMs()
	_, err := h.db.ExecContext(r.Context(), `
		INSERT INTO settings (id, server_id, type, data_json, version, updated_at)
		VALUES (?, ?, ?, ?, 1, ?)
		ON CONFLICT(server_id, type) DO UPDATE SET data_json=excluded.data_json, version=settings.version+1, updated_at=excluded.updated_at`,
		httpx.NewID(), srv.ID, ai.SettingTypeCredentials, string(b), now,
	)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, err.Error())
		return
	}

	resolved, source := client.ResolveCredentials(r.Context(), srv.ID)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"configured":   strings.TrimSpace(resolved.APIKey) != "",
		"provider":     resolved.Provider,
		"baseUrl":      resolved.BaseURL,
		"model":        resolved.Model,
		"systemPrompt": resolved.SystemPrompt,
		"maskedKey":    ai.MaskAPIKey(resolved.APIKey),
		"source":       source,
	})
}

func (h *Handler) testAICredentials(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	client := ai.NewClient(h.cfg, h.db)
	creds, _ := client.ResolveCredentials(r.Context(), srv.ID)
	var req struct {
		Provider     *string `json:"provider"`
		APIKey       *string `json:"apiKey"`
		BaseURL      *string `json:"baseUrl"`
		Model        *string `json:"model"`
		SystemPrompt *string `json:"systemPrompt"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.Provider != nil && strings.TrimSpace(*req.Provider) != "" {
		creds.Provider = strings.ToLower(strings.TrimSpace(*req.Provider))
	}
	if req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "" {
		creds.APIKey = strings.TrimSpace(*req.APIKey)
	}
	if req.BaseURL != nil {
		creds.BaseURL = strings.TrimSpace(*req.BaseURL)
	}
	if req.Model != nil && strings.TrimSpace(*req.Model) != "" {
		creds.Model = strings.TrimSpace(*req.Model)
	}

	t0 := time.Now()
	reply, err := client.GenerateWithCredentials(r.Context(), creds, "Reply with OK.", "Connection check.")
	latencyMs := time.Since(t0).Milliseconds()
	if err != nil {
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": false, "error": err.Error(), "latencyMs": latencyMs})
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"success":   true,
		"reply":     strings.TrimSpace(reply),
		"latencyMs": latencyMs,
		"provider":  creds.Provider,
		"model":     creds.Model,
	})
}

