package audit

import (
	"context"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"modl-go/internal/discord"
	"modl-go/internal/httpx"
)

// Record successful panel mutations, including bulk operations. Never log request
// bodies, headers, raw URLs or query strings (credentials, webhooks, evidence).
func (h *Handler) RecordPanelWrites(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		srv, actor := httpx.GetServer(r), httpx.GetSessionEmail(r)
		if actor == "" || srv == nil || (r.Method != "POST" && r.Method != "PATCH" && r.Method != "PUT" && r.Method != "DELETE") {
			next.ServeHTTP(w, r)
			return
		}
		var name string
		_ = h.service.db.QueryRowContext(r.Context(), "SELECT username FROM staff WHERE server_id=? AND lower(email)=lower(?)", srv.ID, actor).Scan(&name)
		if name != "" {
			actor = name
		} else {
			actor = strings.SplitN(actor, "@", 2)[0]
		}
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		if ww.Status() < 200 || ww.Status() >= 300 {
			return
		}
		route := chi.RouteContext(r.Context()).RoutePattern()
		action := r.Method + " " + strings.TrimPrefix(strings.TrimPrefix(route, "/api"), "/v1/panel/")
		meta := map[string]any{"action": action, "staffUsername": actor, "status": ww.Status(), "canRollback": false}
		for _, key := range []string{"uuid", "ticketId", "punishmentId", "id", "roleId", "staffId", "ordinal"} {
			if val := chi.URLParam(r, key); val != "" && len(val) <= 80 {
				meta[key] = val
			}
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 3*time.Second)
		defer cancel()
		if !strings.Contains(route, "/auth/") && !strings.Contains(route, "/webhooks") {
			ws := discord.Load(ctx, h.service.db, srv.ID)
			if ws != nil && ws.GetNotifications().GetAuditLogs() {
				discord.Notify(ws, "Panel activity", action, 0x8e9db5)
			}
		}
		if err := h.service.saveAuditLog(ctx, srv.ID, "panel", actor, action, meta, httpx.NowMs()); err != nil {
			log.Print("Could not record panel mutation: ", route)
		}
	})
}
