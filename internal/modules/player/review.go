package player

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"strconv"
	"strings"

	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
)

func (h *Handler) panelActor(r *http.Request) (id, name string) {
	email := httpx.GetSessionEmail(r)
	_ = h.store.db.QueryRowContext(r.Context(), `SELECT id,username FROM staff WHERE server_id=? AND lower(email)=lower(?)`, httpx.GetServer(r).ID, email).Scan(&id, &name)
	if name == "" {
		name = strings.SplitN(email, "@", 2)[0]
	}
	return
}

// Keep the Minecraft and legacy protobuf previews unchanged. This panel-only
// endpoint also exposes the history count, distinct from expiring category points.
func (h *Handler) panelReview(w http.ResponseWriter, r *http.Request) {
	sid := httpx.GetServer(r).ID
	uuid, ok := NormalizeUUID(chi.URLParam(r, "uuid"))
	if !ok {
		httpx.WriteError(w, r, 400, "Invalid player UUID")
		return
	}
	links := []map[string]any{}
	for _, a := range h.svc.GetLinkedAccountsPanel(r.Context(), sid, uuid) {
		links = append(links, map[string]any{"minecraftUuid": a.MinecraftUUID, "username": a.Username, "activeBans": a.ActiveBans, "activeMutes": a.ActiveMutes, "sharedIps": a.SharedIPs, "directIps": a.DirectIPs, "risk": a.Risk})
	}
	pl, err := h.store.FindPlayerByUUID(r.Context(), sid, uuid)
	if err != nil || pl == nil {
		httpx.WriteError(w, r, 400, "Player unavailable")
		return
	}
	history := map[string]any{}
	for _, p := range pl.Punishments {
		dur := p.DurationMs
		if v, ok := p.DataInt64(PunishmentKeyDuration); ok {
			dur = &v
		}
		for _, mod := range p.Modifications {
			if IsDurationChangeModType(mod.Type) {
				dur = mod.EffectiveDuration
			}
		}
		history[p.ID] = map[string]any{"duration": dur, "pardoned": p.IsPardoned(), "unstarted": p.IsUnstarted(), "effectiveExpiry": h.svc.GetEffectiveExpiry(p), "active": h.svc.IsPunishmentActive(p)}
	}
	result := map[string]any{"linkedAccounts": links, "history": history}
	if raw := r.URL.Query().Get("typeOrdinal"); raw != "" {
		ord, err := strconv.Atoi(raw)
		if err != nil {
			httpx.WriteError(w, r, 400, "Invalid type")
			return
		}
		prev := h.svc.PreviewPunishment(r.Context(), sid, uuid, ord)
		if !prev.Success {
			httpx.WriteError(w, r, prev.Status, prev.Message)
			return
		}
		result["preview"] = struct {
			PunishmentPreview
			Prior       int    `json:"priorOffenses"`
			Tier        string `json:"offenseLevel"`
			QueuedCount int    `json:"queued"`
		}{prev, prev.PriorOffenses, prev.OffenseLevel, prev.Queued}
	}
	httpx.WriteJSON(w, 200, result)
}

func sharedNetworks(a, b *Player) (shared, direct int) {
	networks := func(p *Player) map[netip.Addr]bool {
		m := map[netip.Addr]bool{}
		for _, ip := range p.IPAddresses {
			addr, err := netip.ParseAddr(strings.TrimSpace(ip.IPAddress))
			if err != nil || addr.IsUnspecified() || addr.IsLoopback() {
				continue
			}
			addr = addr.Unmap()
			m[addr] = m[addr] || (!ip.Proxy && !ip.Hosting)
		}
		return m
	}
	other := networks(b)
	for addr, clean := range networks(a) {
		if ok, found := other[addr]; found {
			shared++
			if ok && clean {
				direct++
			}
		}
	}
	return
}

type cascadeTarget struct {
	player     *Player
	punishment *Punishment
}

// Manual sanctions only. Never infer consent from blockAlts, or transfer
// a player's ladder points, future alt blocking or stat wipes to other people.
func (svc *Service) prepareCascade(ctx context.Context, srv *models.Server, pl *Player, p *Punishment, ids []string) ([]cascadeTarget, int, string) {
	if len(ids) == 0 {
		return nil, 200, ""
	}
	if len(ids) > 20 || (p.TypeOrdinal != 1 && p.TypeOrdinal != 2) {
		return nil, 400, "Choose up to 20 accounts for a manual mute or ban"
	}
	linked := map[string]bool{}
	for _, id := range pl.LinkedAccountUUIDs() {
		linked[id] = true
	}
	targets, err := svc.store.FindPlayersByUUIDs(ctx, srv.ID, ids)
	if err != nil || len(targets) != len(ids) {
		return nil, 409, "Linked accounts changed. Review the list again."
	}
	types := indexTypesByOrdinal(svc.store.GetPunishmentTypes(ctx, srv.ID))
	var out []cascadeTarget
	for _, alt := range targets {
		_, direct := sharedNetworks(pl, alt)
		if !linked[alt.MinecraftUUID] || direct == 0 || alt.ID == pl.ID {
			return nil, 409, "Only directly linked accounts with shared non-proxy addresses can be included"
		}
		for _, ex := range alt.Punishments {
			if (svc.IsPunishmentActive(ex) || ex.IsUnstarted()) && svc.GetEffectiveCategory(ex, types) == svc.GetEffectiveCategory(p, types) {
				return nil, 409, alt.LatestUsername() + " already has that restriction"
			}
		}
		cp := *p
		cp.ID = NewShortID()
		cp.PlayerID, cp.PlayerUUID, cp.PlayerUsername = alt.ID, alt.MinecraftUUID, alt.LatestUsername()
		cp.BlockAlts, cp.WipeStats = false, false
		cp.Data = map[string]any{"cascadeParent": p.ID}
		for _, k := range []string{PunishmentKeySeverity, PunishmentKeyDuration, PunishmentKeyReason, PunishmentKeySilent, PunishmentKeyEnforcementCategory} {
			if val, ok := p.Data[k]; ok {
				cp.Data[k] = val
			}
		}
		cp.Notes = []PunishmentNote{{ID: NewShortID(), Text: "Shared address reviewed with #" + p.ID, DateMs: p.IssuedMs, IssuerID: p.IssuerID, IssuerName: p.IssuerName}}
		out = append(out, cascadeTarget{alt, &cp})
	}
	return out, 200, ""
}

// Insert the entire selection, audit records and ticket resolution together.
// Side effects (realtime, Discord) are published only after commit.
func (s *Store) commitPanelPunishments(ctx context.Context, primary *Punishment, extra []cascadeTarget, issuer string, req CreatePunishmentInput) (int, string) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 503, "Moderation storage unavailable"
	}
	defer tx.Rollback()
	now := primary.IssuedMs
	for _, id := range primary.AttachedTicketIds {
		if req.VerdictAt != 0 {
			reply, _ := json.Marshal(map[string]any{"id": httpx.NewID(), "name": issuer, "type": "reply", "staff": true, "action": "close", "created": now, "content": "Your report was accepted. Staff have taken action."})
			// Compare the reviewed verdict and state to prevent double application.
			res, err := tx.ExecContext(ctx, `UPDATE tickets SET updated_at=?,punishment_id=?,
 status=CASE WHEN ? THEN status ELSE 'closed' END,locked=CASE WHEN ? THEN locked ELSE 1 END,
 replies_json=CASE WHEN ? THEN replies_json ELSE json_insert(COALESCE(NULLIF(replies_json,''),'[]'),'$[#]',json(?)) END,
 data_json=json_set(COALESCE(NULLIF(data_json,''),'{}'),'$.linkedPunishmentId',?,'$.resolvedBy',?,'$.resolvedAt',?,'$.resolution',?)
 WHERE server_id=? AND id=? AND status='open' AND locked=0 AND COALESCE(punishment_id,'')=''
 AND json_extract(ai_analysis_json,'$.analyzedAt')=? AND COALESCE(json_extract(ai_analysis_json,'$.dismissed'),0)=0`,
				now, primary.ID, req.KeepTicketOpen, req.KeepTicketOpen, req.KeepTicketOpen, string(reply), primary.ID, issuer, now, req.Reason, primary.ServerID, id, req.VerdictAt)
			if err != nil {
				return 500, "Could not record report decision"
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return 409, "Report or verdict changed. Refresh before applying."
			}
		} else {
			res, err := tx.ExecContext(ctx, `UPDATE tickets SET status='closed',locked=1,updated_at=?, punishment_id=? WHERE server_id=? AND id=? AND status!='closed'`, now, primary.ID, primary.ServerID, id)
			if err != nil {
				return 500, "Could not link ticket"
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return 409, "Attached ticket is missing or closed"
			}
		}
	}
	list := []*Punishment{primary}
	for _, a := range extra {
		list = append(list, a.punishment)
	}
	for _, p := range list {
		if err := s.insertPunishment(ctx, tx, p); err != nil {
			return 500, "Unable to save punishment"
		}
		meta, _ := json.Marshal(map[string]any{"action": "punishment.issue", "punishmentId": p.ID, "playerId": p.PlayerUUID, "playerName": p.PlayerUsername, "staffUsername": issuer, "punishmentType": p.Type, "typeOrdinal": p.TypeOrdinal, "durationMs": p.DurationMs, "aiGenerated": req.VerdictAt != 0, "tickets": p.AttachedTicketIds, "cascadeParent": p.Data["cascadeParent"], "canRollback": true})
		_, err := tx.ExecContext(ctx, `INSERT INTO audit_logs(id,server_id,created_at,level,source,description,metadata_json) VALUES(?,?,?,'moderation',?,?,?)`, httpx.NewID(), p.ServerID, now, issuer, fmt.Sprintf("%s issued to %s", p.Type, p.PlayerUsername), string(meta))
		if err != nil {
			return 500, "Unable to record punishment audit"
		}
	}
	if tx.Commit() != nil {
		return 500, "Could not commit punishment"
	}
	return 200, ""
}

// Replays are uploaded captures attached to evidence. Never fabricate a
// recording when the plugin hasn't supplied one.
func (h *Handler) panelReplays(w http.ResponseWriter, r *http.Request) {
	sid := httpx.GetServer(r).ID
	uuid, id := chi.URLParam(r, "uuid"), chi.URLParam(r, "id")
	rows, err := h.store.db.QueryContext(r.Context(), `SELECT DISTINCT f.id,f.file_name,f.created_at,f.size
 FROM storage_files f WHERE f.server_id=? AND (f.category IN ('replays','replay') OR f.content_type LIKE 'video/%')
 AND (?='' OR f.id=?) AND (?='' OR EXISTS(
 SELECT 1 FROM punishments p,json_each(p.evidence_json) e WHERE p.server_id=f.server_id AND p.player_uuid=?
 AND (json_extract(e.value,'$.url') LIKE '%/file/'||f.id OR json_extract(e.value,'$.fileUrl') LIKE '%/file/'||f.id)))
 ORDER BY f.created_at DESC LIMIT 100`, sid, id, id, uuid, uuid)
	if err != nil {
		httpx.WriteError(w, r, 500, "Cannot load recordings")
		return
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var key, name string
		var created, size int64
		if rows.Scan(&key, &name, &created, &size) != nil {
			httpx.WriteError(w, r, 500, "Cannot read recording")
			return
		}
		items = append(items, map[string]any{"id": key, "name": name, "size": size, "createdAt": created, "url": "/v1/public/media/file/" + key})
	}
	if rows.Err() != nil {
		httpx.WriteError(w, r, 500, "Cannot read recordings")
		return
	}
	if id != "" {
		if len(items) == 0 {
			httpx.WriteError(w, r, 404, "Recording not found")
			return
		}
		httpx.WriteJSON(w, 200, items[0])
		return
	}
	httpx.WriteJSON(w, 200, map[string]any{"replays": items, "total": len(items), "page": 1, "limit": 100})
}
