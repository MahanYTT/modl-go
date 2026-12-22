package health

import (
	"context"
	"database/sql"
	"net/http"
	"time"

	"modl-go/internal/httpx"

	"github.com/go-chi/chi/v5"
)

type Handler struct {
	db *sql.DB
}

func NewHandler() *Handler {
	return &Handler{}
}

func (h *Handler) SetDB(db *sql.DB) {
	h.db = db
}

func (h *Handler) RegisterRoutes(r chi.Router) {
	r.Get("/v1/health", h.readiness)
	r.Head("/v1/health", h.healthHead)
	r.Head("/v1", h.healthHead)
	r.Get("/actuator/health", h.readiness)
	r.Get("/actuator/health/liveness", h.liveness)
	r.Get("/actuator/health/readiness", h.readiness)
}

func (h *Handler) liveness(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"timestamp": httpx.NowMs(),
	})
}

func (h *Handler) readiness(w http.ResponseWriter, r *http.Request) {
	if h.db != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := h.db.PingContext(ctx); err != nil {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{
				"status":    "error",
				"database":  "unavailable",
				"timestamp": httpx.NowMs(),
			})
			return
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"database":  "ok",
		"timestamp": httpx.NowMs(),
	})
}

func (h *Handler) healthHead(w http.ResponseWriter, r *http.Request) {
	if h.db != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := h.db.PingContext(ctx); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}
