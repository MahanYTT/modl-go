package stubs

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Handler struct {
	db    *sql.DB
	perms models.PermissionChecker
}

func NewHandler() *Handler { return &Handler{} }

func (h *Handler) Configure(db *sql.DB, perms models.PermissionChecker) {
	h.db = db
	h.perms = perms
}

func (h *Handler) RegisterPanelRoutes(r chi.Router) {
	r.Group(func(r chi.Router) {
		r.Use(httpx.RequirePanelAuth)

		r.Route("/billing", func(r chi.Router) {
			if h.perms != nil {
				r.Use(httpx.RequirePanelPolicy(h.perms, models.AccessPolicy{
					Rule:   models.RuleRequirePermission,
					View:   "admin.settings.view",
					Modify: "admin.settings.modify",
				}))
			}
			r.Get("/status", h.billingStatus)
			r.Get("/usage", h.billingUsage)
			r.Post("/usage-settings", h.usageSettings)
			r.Patch("/usage-settings", h.usageSettings)
			r.Post("/overage-limits", h.overageLimits)
			r.Patch("/overage-limits", h.overageLimits)
			r.Post("/cancel", h.cancel)
			r.Post("/resubscribe", h.resubscribe)
			r.Post("/checkout-session", h.checkout)
			r.Post("/portal-session", h.portal)
		})

		r.Group(func(r chi.Router) {
			if h.perms != nil {
				r.Use(httpx.RequirePanelPolicy(h.perms, models.AccessPolicy{
					Rule: models.RulePlayerAccess,
				}))
			}
			r.Get("/players/{uuid}/replays", h.emptyReplays)
			r.Get("/replays", h.emptyReplays)
			r.Get("/replays/{id}", h.notFoundReplay)
			r.Post("/replays/{id}/label", h.notFoundReplay)
		})

		r.Group(func(r chi.Router) {
			if h.perms != nil {
				r.Use(httpx.RequirePanelPolicy(h.perms, models.AccessPolicy{
					Rule:   models.RuleRequirePermission,
					View:   "admin.settings.view.punishments",
					Modify: "admin.settings.modify.punishments",
				}))
			}
			r.Get("/settings/ai-punishment-types", h.listAIPunishmentTypes)
			r.Post("/settings/ai-punishment-types", h.createAIPunishmentType)
			r.Put("/settings/ai-punishment-types/{id}", h.updateAIPunishmentType)
			r.Delete("/settings/ai-punishment-types/{id}", h.deleteAIPunishmentType)
		})

		r.Group(func(r chi.Router) {
			if h.perms != nil {
				r.Use(httpx.RequirePanelPolicy(h.perms, models.AccessPolicy{
					Rule:   models.RuleRequirePermission,
					View:   "admin.settings.view",
					Modify: "admin.settings.modify",
				}))
			}
			r.Post("/settings/test-database", h.testDatabase)
		})
	})
}

func (h *Handler) billingStatus(w http.ResponseWriter, r *http.Request) {
	plan := "PREMIUM"
	st := "ACTIVE"
	gf := true
	maxBytes := int64(100 * 1024 * 1024 * 1024)
	maxAI := int64(10000)
	now := time.Now().UTC()
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.BillingStatusResponse{
		Plan:                      plan,
		SubscriptionStatus:        st,
		CurrentPeriodStart:        timestamppb.New(now.Add(-24 * time.Hour)),
		CurrentPeriodEnd:          timestamppb.New(now.Add(365 * 24 * time.Hour)),
		CustomDomainGrandfathered: &gf,
		MaxStorageLimitBytes:      &maxBytes,
		MaxAiOverageRequests:      &maxAI,
		PlanValue:                 &plan,
		SubscriptionStatusValue:   &st,
	})
}

func (h *Handler) billingUsage(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	var usedBytes int64
	if h.db != nil {
		if srv := httpx.GetServer(r); srv != nil {
			_ = h.db.QueryRowContext(r.Context(), `SELECT COALESCE(SUM(size), 0) FROM storage_files WHERE server_id = ?`, srv.ID).Scan(&usedBytes)
		}
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.UsageResponse{
		Period: &modlv1.UsageResponse_Period{
			Start: timestamppb.New(now.Add(-24 * time.Hour)),
			End:   timestamppb.New(now.Add(30 * 24 * time.Hour)),
		},
		Cdn: &modlv1.UsageResponse_UsageMetric{Used: float64(usedBytes) / (1024 * 1024), Limit: 102400},
		Ai:  &modlv1.UsageResponse_UsageMetric{Used: 0, Limit: 10000},
	})
}

func (h *Handler) usageSettings(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.UsageBillingSettingsResponse{
		Success: true,
		Message: "Self-hosted mode has no usage billing.",
	})
}

func (h *Handler) overageLimits(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.UpdateOverageLimitsResponse{
		Success:              true,
		MaxStorageLimitBytes: 100 * 1024 * 1024 * 1024,
		MaxAiOverageRequests: 10000,
	})
}

func (h *Handler) cancel(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.CancelResponse{
		Success: false,
		Message: "Self-hosted instance.",
	})
}

func (h *Handler) resubscribe(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.ResubscribeResponse{
		Success: true,
		Message: "Self-hosted instance is always active.",
	})
}

func (h *Handler) checkout(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.CheckoutSessionResponse{Url: "/settings"})
}

func (h *Handler) portal(w http.ResponseWriter, r *http.Request) {
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PortalSessionResponse{Url: "/settings"})
}

func (h *Handler) emptyReplays(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"replays": []any{},
		"total":   0,
		"page":    1,
		"limit":   20,
	})
}

func (h *Handler) notFoundReplay(w http.ResponseWriter, r *http.Request) {
	httpx.WriteError(w, r, http.StatusNotFound, "Replay feature is disabled in self-hosted mode")
}

type aiPunishmentType struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	AIDescription string `json:"aiDescription"`
	Enabled       bool   `json:"enabled"`
}

func (h *Handler) loadAIPunishmentTypes(ctx context.Context, serverID string) []aiPunishmentType {
	if h.db == nil || serverID == "" {
		return []aiPunishmentType{}
	}
	var raw string
	if err := h.db.QueryRowContext(ctx, `SELECT data_json FROM settings WHERE server_id = ? AND type = 'aiPunishmentTypes' LIMIT 1`, serverID).Scan(&raw); err != nil || strings.TrimSpace(raw) == "" {
		return []aiPunishmentType{}
	}
	var wrap struct {
		Types []aiPunishmentType `json:"types"`
	}
	if json.Unmarshal([]byte(raw), &wrap) == nil && wrap.Types != nil {
		return wrap.Types
	}
	return []aiPunishmentType{}
}

func (h *Handler) saveAIPunishmentTypes(ctx context.Context, serverID string, items []aiPunishmentType) error {
	if h.db == nil || serverID == "" {
		return nil
	}
	b, err := json.Marshal(map[string]any{"types": items})
	if err != nil {
		return err
	}
	_, err = h.db.ExecContext(ctx, `
		INSERT INTO settings (id, server_id, type, data_json, version, updated_at)
		VALUES (?, ?, 'aiPunishmentTypes', ?, 1, ?)
		ON CONFLICT(server_id, type) DO UPDATE SET data_json=excluded.data_json, version=settings.version+1, updated_at=excluded.updated_at`,
		httpx.NewID(), serverID, string(b), httpx.NowMs(),
	)
	return err
}

func (h *Handler) listAIPunishmentTypes(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	sid := ""
	if srv != nil {
		sid = srv.ID
	}
	items := h.loadAIPunishmentTypes(r.Context(), sid)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"types": items})
}

func (h *Handler) createAIPunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Server not found")
		return
	}
	var req aiPunishmentType
	if err := httpx.ReadJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request body")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "Name is required")
		return
	}
	if strings.TrimSpace(req.ID) == "" {
		req.ID = httpx.NewID()
	}
	items := h.loadAIPunishmentTypes(r.Context(), srv.ID)
	items = append(items, req)
	if err := h.saveAIPunishmentTypes(r.Context(), srv.ID, items); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to save AI punishment type")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, req)
}

func (h *Handler) updateAIPunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Server not found")
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req aiPunishmentType
	if err := httpx.ReadJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid request body")
		return
	}
	items := h.loadAIPunishmentTypes(r.Context(), srv.ID)
	found := false
	for i := range items {
		if items[i].ID == id {
			if strings.TrimSpace(req.Name) != "" {
				items[i].Name = strings.TrimSpace(req.Name)
			}
			items[i].AIDescription = req.AIDescription
			items[i].Enabled = req.Enabled
			req = items[i]
			found = true
			break
		}
	}
	if !found {
		req.ID = id
		items = append(items, req)
	}
	if err := h.saveAIPunishmentTypes(r.Context(), srv.ID, items); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to update AI punishment type")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, req)
}

func (h *Handler) deleteAIPunishmentType(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Server not found")
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	items := h.loadAIPunishmentTypes(r.Context(), srv.ID)
	filtered := make([]aiPunishmentType, 0, len(items))
	for _, it := range items {
		if it.ID != id {
			filtered = append(filtered, it)
		}
	}
	if err := h.saveAIPunishmentTypes(r.Context(), srv.ID, filtered); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to delete AI punishment type")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": true})
}

func (h *Handler) RegisterPublicRoutes(r chi.Router) {
	r.Get("/replays/{id}", h.notFoundReplay)
}

func (h *Handler) RegisterMinecraftV1Routes(r chi.Router) {
	r.Post("/replays/upload", h.disabledReplayMC)
	r.Post("/replays/confirm/{replayId}", h.disabledReplayMC)
}

func (h *Handler) disabledReplayMC(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, http.StatusNotImplemented, map[string]any{
		"status":  http.StatusNotImplemented,
		"success": false,
		"message": "Replay uploads are disabled in self-hosted mode",
	})
}

func (h *Handler) testDatabase(w http.ResponseWriter, r *http.Request) {
	if h.db != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := h.db.PingContext(ctx); err != nil {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{"connected": false, "success": false, "message": "SQLite unavailable"})
			return
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"connected": true, "success": true, "message": "SQLite OK"})
}
