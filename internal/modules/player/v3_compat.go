package player

import (
	"context"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"time"

	modlv3 "modl-go/gen/modlv3/v1"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func panelURLForServer(srv *models.Server) string {
	if srv == nil {
		return "https://localhost"
	}
	dom := strings.TrimSpace(srv.CustomDomain)
	if dom == "" {
		return "https://localhost"
	}
	if strings.HasPrefix(dom, "http://") || strings.HasPrefix(dom, "https://") {
		return strings.TrimRight(dom, "/")
	}
	if strings.HasPrefix(dom, "localhost") || strings.HasPrefix(dom, "127.0.0.1") {
		return "http://" + dom
	}
	return "https://" + dom
}

// Standing DTOs matching Modl v3 PlayerStandingView 1:1.
type PlayerStandingEntry struct {
	ID         string  `json:"id"`
	Type       string  `json:"type"`
	Category   string  `json:"category"`
	IssuedAt   int64   `json:"issuedAt"`
	DurationMs *int64  `json:"durationMs"`
	State      string  `json:"state"`
	EndedAt    *int64  `json:"endedAt"`
	ExpiresAt  *int64  `json:"expiresAt"`
	Reason     *string `json:"reason"`
}

type PlayerStandingView struct {
	SocialStatus   string                `json:"socialStatus"`
	GameplayStatus string                `json:"gameplayStatus"`
	SocialPoints   int                   `json:"socialPoints"`
	GameplayPoints int                   `json:"gameplayPoints"`
	Punishments    []PlayerStandingEntry `json:"punishments"`
}

type LoginCheckResult struct {
	ActivePunishments []SimplePunishmentView
	PendingStatWipes  []map[string]any
}

// CheckLoginV3 implements Modl v3's read-only pre-login gate (POST /v3/minecraft/players/login-check).
// Clean players never trigger database writes until POST /v3/minecraft/players/join.
func (svc *Service) CheckLoginV3(
	ctx context.Context,
	srv *models.Server,
	rawUUID, username, ipAddr, skinHash, serverName string,
) (*LoginCheckResult, error) {
	norm, ok := NormalizeUUID(rawUUID)
	if !ok {
		return nil, fmt.Errorf("invalid uuid")
	}
	typesByOrd := indexTypesByOrdinal(svc.store.GetPunishmentTypes(ctx, srv.ID))
	pl, err := svc.store.FindPlayerByUUID(ctx, srv.ID, norm)
	if err != nil {
		return nil, err
	}

	hasActiveOrQueuedBan := func(puns []*Punishment) bool {
		for _, p := range puns {
			if svc.GetEffectiveCategory(p, typesByOrd) == CategoryBan && (svc.IsPunishmentActive(p) || p.IsUnstarted()) {
				return true
			}
		}
		return false
	}

	hasAltBlockingParent := func(existing *Player) bool {
		var candidateIDs []string
		if existing != nil {
			candidateIDs = append(candidateIDs, existing.LinkedAccountUUIDs()...)
		}
		if strings.TrimSpace(ipAddr) != "" {
			if sameIP, e := svc.store.FindPlayersByIPAddresses(ctx, srv.ID, []string{ipAddr}, norm, 20); e == nil {
				for _, sp := range sameIP {
					candidateIDs = append(candidateIDs, sp.MinecraftUUID)
				}
			}
		}
		if len(candidateIDs) == 0 {
			return false
		}
		parents, e := svc.store.FindPlayersByUUIDs(ctx, srv.ID, candidateIDs)
		if e != nil {
			return false
		}
		for _, parent := range parents {
			for _, p := range parent.Punishments {
				if svc.IsPunishmentActive(p) && p.DataBool(PunishmentKeyAltBlocking) && svc.GetEffectiveCategory(p, typesByOrd) == CategoryBan {
					return true
				}
			}
		}
		return false
	}

	mayRefuse := false
	if pl == nil {
		mayRefuse = hasAltBlockingParent(nil)
		if !mayRefuse {
			return &LoginCheckResult{
				ActivePunishments: []SimplePunishmentView{},
				PendingStatWipes:  []map[string]any{},
			}, nil
		}
		// Alt-blocking parent ban exists at this IP: materialize player record offline to attach linked ban.
		created, _, uerr := svc.store.UpsertLoginPlayer(ctx, srv.ID, norm, username, ipAddr, nil, skinHash, serverName)
		if uerr != nil {
			return nil, uerr
		}
		_ = svc.store.MarkDisconnected(ctx, srv.ID, norm, 0)
		pl = created
	} else {
		mayRefuse = hasActiveOrQueuedBan(pl.Punishments) || hasAltBlockingParent(pl)
	}

	if mayRefuse {
		if strings.TrimSpace(ipAddr) != "" {
			_, _ = svc.store.AddPlayerIP(ctx, srv.ID, pl.MinecraftUUID, ipAddr)
		}
		svc.FindAndLinkAccounts(ctx, srv.ID, pl.MinecraftUUID)
		if reloaded, _ := svc.store.FindPlayerByUUID(ctx, srv.ID, pl.MinecraftUUID); reloaded != nil {
			pl = reloaded
		}
		promoted := svc.PromoteUnstartedPunishments(ctx, srv, pl)
		autoPardoned := svc.CheckRestrictionAutoPardons(ctx, srv, pl, username, skinHash)
		linkedBans := svc.EnforceAltBlockingBans(ctx, srv, pl)
		if len(promoted) > 0 || len(autoPardoned) > 0 || len(linkedBans) > 0 {
			if reloaded, _ := svc.store.FindPlayerByUUID(ctx, srv.ID, pl.MinecraftUUID); reloaded != nil {
				pl = reloaded
			}
		}
	}

	resolved := svc.store.ResolveIssuerNames(ctx, srv.ID, collectIssuerIDsForPlayers([]*Player{pl}))
	activePuns := svc.collectActiveSimplePunishments(pl, typesByOrd, resolved)

	// Start any unstarted refusing ban immediately on login-check (mirrors PlayerLoginService.startRefusingBan).
	if refusal := findRefusingBan(activePuns); refusal != nil && !refusal.Started {
		svc.AcknowledgePunishment(ctx, srv, pl.MinecraftUUID, refusal.ID)
		if reloaded, _ := svc.store.FindPlayerByUUID(ctx, srv.ID, pl.MinecraftUUID); reloaded != nil {
			pl = reloaded
			resolved = svc.store.ResolveIssuerNames(ctx, srv.ID, collectIssuerIDsForPlayers([]*Player{pl}))
			activePuns = svc.collectActiveSimplePunishments(pl, typesByOrd, resolved)
		}
	}

	return &LoginCheckResult{
		ActivePunishments: activePuns,
		PendingStatWipes:  svc.collectPendingStatWipes(pl, username),
	}, nil
}

func (svc *Service) collectActiveSimplePunishments(pl *Player, typesByOrd map[int]PunishmentType, resolved map[string]string) []SimplePunishmentView {
	activePuns := make([]SimplePunishmentView, 0)
	if pl == nil {
		return activePuns
	}
	for _, p := range pl.Punishments {
		if !svc.IsPunishmentActive(p) {
			continue
		}
		if pt, ok := typesByOrd[p.TypeOrdinal]; ok && pt.IsKick() {
			continue
		}
		activePuns = append(activePuns, svc.ToSimplePunishment(p, typesByOrd, resolved))
	}
	for _, p := range pl.Punishments {
		if p.TypeOrdinal == 0 && p.StartedMs == nil && !p.IsPardoned() {
			activePuns = append(activePuns, svc.ToSimplePunishment(p, typesByOrd, resolved))
		}
	}
	return deduplicateSimplePunishments(activePuns)
}

func (svc *Service) collectPendingStatWipes(pl *Player, fallbackUsername string) []map[string]any {
	out := []map[string]any{}
	if pl == nil {
		return out
	}
	uname := pl.LatestUsername()
	if uname == "" || uname == "Unknown" {
		uname = fallbackUsername
	}
	for _, p := range pl.Punishments {
		if p.DataBool(PunishmentKeyWipeAfterExpiry) && !p.DataBool(PunishmentKeyStatWipeCompleted) && svc.IsPunishmentNaturallyExpired(p) {
			out = append(out, map[string]any{
				"minecraftUuid": pl.MinecraftUUID,
				"username":      uname,
				"punishmentId":  p.ID,
			})
		}
	}
	return out
}

func findRefusingBan(views []SimplePunishmentView) *SimplePunishmentView {
	for i := range views {
		if strings.EqualFold(views[i].Category, CategoryBan) {
			return &views[i]
		}
	}
	return nil
}

// BuildStandingView mirrors Modl v3 PlayerStandingService.standingOf.
func (svc *Service) BuildStandingView(ctx context.Context, srv *models.Server, pl *Player) PlayerStandingView {
	types := svc.store.GetPunishmentTypes(ctx, srv.ID)
	typesByOrd := indexTypesByOrdinal(types)
	thresholds := svc.store.GetThresholdSettings(ctx, srv.ID)
	st := svc.calculateStatus(pl.Punishments, typesByOrd, thresholds)

	sorted := SortPunishmentsNewestFirst(pl.Punishments)
	entries := make([]PlayerStandingEntry, 0, 14)
	for _, p := range sorted {
		pt, hasPT := typesByOrd[p.TypeOrdinal]
		if p.TypeOrdinal == 0 || (hasPT && pt.IsKick()) {
			continue
		}
		cat := svc.GetEffectiveCategory(p, typesByOrd)
		if cat == "" {
			cat = "OTHER"
		}
		typeName := p.Type
		if hasPT && pt.Name != "" {
			typeName = pt.Name
		}

		var pardonedAt, rolledBackAt *int64
		for i := len(p.Modifications) - 1; i >= 0; i-- {
			m := p.Modifications[i]
			up := strings.ToUpper(strings.TrimSpace(m.Type))
			if up == "ROLLBACK" {
				if rolledBackAt == nil {
					d := m.DateMs
					rolledBackAt = &d
				}
			} else if IsPardonModType(m.Type) {
				if pardonedAt == nil {
					d := m.DateMs
					pardonedAt = &d
				}
			}
		}
		if pardonedAt == nil && p.Pardoned && p.PardonedAtMs != nil {
			d := *p.PardonedAtMs
			pardonedAt = &d
		}
		endedAt := pardonedAt
		if endedAt == nil {
			endedAt = rolledBackAt
		}

		state := "INACTIVE"
		if pardonedAt != nil {
			state = "PARDONED"
		} else if rolledBackAt != nil {
			state = "ROLLED_BACK"
		} else if p.StartedMs == nil {
			state = "QUEUED"
		} else if svc.IsPunishmentActive(p) {
			state = "ACTIVE"
		}

		var durPtr *int64
		var latestDur *int64
		for i := len(p.Modifications) - 1; i >= 0; i-- {
			if IsDurationChangeModType(p.Modifications[i].Type) {
				latestDur = p.Modifications[i].EffectiveDuration
				break
			}
		}
		if latestDur != nil {
			if *latestDur > 0 {
				v := *latestDur
				durPtr = &v
			}
		} else if d, ok := p.DataInt64(PunishmentKeyDuration); ok && d > 0 {
			durPtr = &d
		}

		var reasonPtr *string
		if r := strings.TrimSpace(p.DataString(PunishmentKeyReason)); r != "" {
			reasonPtr = &r
		} else if hasPT && strings.TrimSpace(pt.PlayerDescription) != "" {
			d := strings.TrimSpace(pt.PlayerDescription)
			reasonPtr = &d
		}

		entries = append(entries, PlayerStandingEntry{
			ID:         p.ID,
			Type:       typeName,
			Category:   cat,
			IssuedAt:   p.IssuedMs,
			DurationMs: durPtr,
			State:      state,
			EndedAt:    endedAt,
			ExpiresAt:  svc.GetEffectiveExpiry(p),
			Reason:     reasonPtr,
		})
		if len(entries) >= 14 {
			break
		}
	}

	return PlayerStandingView{
		SocialStatus:   st.Social,
		GameplayStatus: st.Gameplay,
		SocialPoints:   st.SocialPoints,
		GameplayPoints: st.GameplayPoints,
		Punishments:    entries,
	}
}

// --- V3 HTTP Handlers ---

func (h *Handler) mcCompatibilityV2(w http.ResponseWriter, r *http.Request) {
	w.Header().Set(httpx.HeaderServerVersion, httpx.ModlServerVersion)
	w.Header().Set(httpx.HeaderCompatibility, "compatible")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) mcLoginCheckV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv3.PlayerLoginRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	res, err := h.svc.CheckLoginV3(r.Context(), srv, req.MinecraftUuid, req.Username, derefStr(req.IpAddress), derefStr(req.SkinHash), derefStr(req.ServerName))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	pb := &modlv3.PlayerLoginCheckResponse{
		ActivePunishments: make([]*modlv3.SimplePunishment, 0, len(res.ActivePunishments)),
		PendingStatWipes:  make([]*modlv3.PendingStatWipe, 0, len(res.PendingStatWipes)),
	}
	for _, sp := range res.ActivePunishments {
		pb.ActivePunishments = append(pb.ActivePunishments, toSimplePunishmentV3Proto(sp))
	}
	for _, sw := range res.PendingStatWipes {
		pb.PendingStatWipes = append(pb.PendingStatWipes, &modlv3.PendingStatWipe{
			MinecraftUuid: strFromMap(sw, "minecraftUuid"),
			Username:      strFromMap(sw, "username"),
			PunishmentId:  strFromMap(sw, "punishmentId"),
		})
	}
	httpx.WriteProto(w, r, http.StatusOK, pb)
}

func (h *Handler) mcJoinV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	var req modlv3.PlayerLoginRequest
	if err := httpx.ReadProto(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, err.Error())
		return
	}
	norm, ok := NormalizeUUID(req.MinecraftUuid)
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid UUID")
		return
	}
	nowMs := httpx.NowMs()
	res, err := h.svc.Login(r.Context(), srv, norm, req.Username, derefStr(req.IpAddress), nil, derefStr(req.SkinHash), derefStr(req.ServerName))
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Join failed")
		return
	}

	// If a ban refuses the join, withdraw online status & start unstarted ban (mirrors PlayerLoginService.join).
	if refusal := findRefusingBan(res.ActivePunishments); refusal != nil {
		_ = h.store.MarkDisconnected(r.Context(), srv.ID, norm, 0)
		if !refusal.Started {
			h.svc.AcknowledgePunishment(r.Context(), srv, norm, refusal.ID)
			if pl, _ := h.store.FindPlayerByUUID(r.Context(), srv.ID, norm); pl != nil {
				typesByOrd := indexTypesByOrdinal(h.store.GetPunishmentTypes(r.Context(), srv.ID))
				resolved := h.store.ResolveIssuerNames(r.Context(), srv.ID, collectIssuerIDsForPlayers([]*Player{pl}))
				res.ActivePunishments = h.svc.collectActiveSimplePunishments(pl, typesByOrd, resolved)
			}
		}
		pb := &modlv3.PlayerJoinResponse{
			ActivePunishments: make([]*modlv3.SimplePunishment, 0, len(res.ActivePunishments)),
		}
		for _, sp := range res.ActivePunishments {
			pb.ActivePunishments = append(pb.ActivePunishments, toSimplePunishmentV3Proto(sp))
		}
		httpx.WriteProto(w, r, res.HTTPStatus, pb)
		return
	}

	pb := &modlv3.PlayerJoinResponse{
		ActivePunishments:    make([]*modlv3.SimplePunishment, 0, len(res.ActivePunishments)),
		PendingNotifications: make([]*structpb.Struct, 0, len(res.PendingNotifications)),
		SessionStartedAt:     &nowMs,
	}
	for _, sp := range res.ActivePunishments {
		pb.ActivePunishments = append(pb.ActivePunishments, toSimplePunishmentV3Proto(sp))
	}
	for _, pn := range res.PendingNotifications {
		pb.PendingNotifications = append(pb.PendingNotifications, mapToStruct(pn))
	}
	httpx.WriteProto(w, r, res.HTTPStatus, pb)
}

func (h *Handler) mcGetStandingV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	norm, ok := NormalizeUUID(chi.URLParam(r, "uuid"))
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid UUID")
		return
	}
	pl, err := h.store.FindPlayerByUUID(r.Context(), srv.ID, norm)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load player")
		return
	}
	if pl == nil {
		httpx.WriteError(w, r, http.StatusNotFound, "Player not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, h.svc.BuildStandingView(r.Context(), srv, pl))
}

func (h *Handler) buildStatusReport(ctx context.Context, srv *models.Server) *modlv3.StatusReportResponse {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	onlinePlayers, _ := h.store.FindOnlinePlayers(ctx, srv.ID, 500)
	rtConns := 0
	if h.svc.hub != nil {
		rtConns = h.svc.hub.ConnectedPluginCount(srv.ID)
	}
	entries := []*modlv3.StatusEntry{
		{Key: "version", Section: "Runtime", Label: "Backend Version", Value: "modl-go " + httpx.ModlServerVersion, Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
		{Key: "database", Section: "Storage", Label: "Database", Value: "SQLite (WAL)", Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
		{Key: "memory", Section: "Runtime", Label: "Heap Alloc", Value: fmt.Sprintf("%.1f MiB", float64(mem.Alloc)/(1024*1024)), Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
		{Key: "realtime", Section: "Network", Label: "Realtime Plugins", Value: fmt.Sprintf("%d connected", rtConns), Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
		{Key: "online", Section: "Players", Label: "Online Players", Value: fmt.Sprintf("%d", len(onlinePlayers)), Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
		{Key: "panel", Section: "Network", Label: "Panel URL", Value: panelURLForServer(srv), Level: modlv3.StatusLevel_STATUS_LEVEL_OK},
	}
	var sb strings.Builder
	sb.WriteString("Modl Status (modl-go " + httpx.ModlServerVersion + ")\n")
	for _, e := range entries {
		sb.WriteString(fmt.Sprintf("- %s: %s\n", e.Label, e.Value))
	}
	return &modlv3.StatusReportResponse{
		Entries:     entries,
		Report:      sb.String(),
		GeneratedAt: timestamppb.Now(),
	}
}

func (h *Handler) mcStatusGetV3(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	httpx.WriteProto(w, r, http.StatusOK, h.buildStatusReport(r.Context(), srv))
}

func (h *Handler) mcStatusGetV1(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	rep := h.buildStatusReport(r.Context(), srv)
	entries := make([]map[string]any, 0, len(rep.Entries))
	for _, e := range rep.Entries {
		entries = append(entries, map[string]any{
			"key":     e.Key,
			"section": e.Section,
			"label":   e.Label,
			"value":   e.Value,
			"level":   e.Level.String(),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"entries":     entries,
		"report":      rep.Report,
		"generatedAt": rep.GeneratedAt.AsTime().UTC().Format(time.RFC3339Nano),
	})
}

// --- V3 Protobuf Conversion Helpers ---

func toSimplePunishmentV3Proto(sp SimplePunishmentView) *modlv3.SimplePunishment {
	var catPtr, issPtr, pdPtr *string
	if sp.Category != "" {
		c := sp.Category
		catPtr = &c
	}
	if sp.IssuerName != "" {
		i := sp.IssuerName
		issPtr = &i
	}
	if sp.PlayerDescription != nil {
		pd := *sp.PlayerDescription
		pdPtr = &pd
	}
	desc := sp.Description
	if strings.EqualFold(strings.TrimSpace(desc), "No reason specified") {
		desc = ""
	}
	ia := sp.IssuedAt
	return &modlv3.SimplePunishment{
		Type:              sp.Type,
		Category:          catPtr,
		Expiration:        sp.Expiration,
		Description:       desc,
		Id:                sp.ID,
		IssuerName:        issPtr,
		IssuedAt:          &ia,
		PlayerDescription: pdPtr,
		Started:           sp.Started,
		Ordinal:           int32(sp.Ordinal),
		Silent:            sp.Silent,
	}
}

func toPunishmentDetailEntryV3Proto(p PunishmentView, isActive bool, expiresAt *int64) *modlv3.PunishmentDetailResponse_PunishmentDetailEntry {
	pUUID, pName := "", ""
	if p.PlayerUUID != nil {
		pUUID = *p.PlayerUUID
	}
	if p.PlayerName != nil {
		pName = *p.PlayerName
	}
	var issuedAt int64
	if p.Issued != nil {
		issuedAt = *p.Issued
	}
	entry := &modlv3.PunishmentDetailResponse_PunishmentDetailEntry{
		Id:                p.ID,
		PlayerUuid:        pUUID,
		PlayerName:        pName,
		IssuerName:        p.IssuerName,
		Type:              p.Type,
		Data:              mapToStruct(p.Data),
		TypeOrdinal:       int32(p.TypeOrdinal),
		AttachedTicketIds: p.AttachedTicketIds,
		IssuedAt:          issuedAt,
		StartedAt:         p.Started,
		Active:            isActive,
		ExpiresAt:         expiresAt,
	}
	for _, m := range p.Modifications {
		entry.Modifications = append(entry.Modifications, mapToStruct(m))
	}
	for _, n := range p.Notes {
		entry.Notes = append(entry.Notes, mapToStruct(n))
	}
	for _, e := range p.Evidence {
		entry.Evidence = append(entry.Evidence, mapToStruct(e))
	}
	return entry
}

func toSyncResponseV3Proto(res SyncResult, panelURL string) *modlv3.SyncResponse {
	d := res.Data
	sd := &modlv3.SyncData{
		StaffPermissionsUpdatedAt: d.StaffPermissionsUpdatedAt,
		PunishmentTypesUpdatedAt:  d.PunishmentTypesUpdatedAt,
	}
	if strings.TrimSpace(panelURL) != "" {
		u := strings.TrimSpace(panelURL)
		sd.PanelUrl = &u
	}
	for _, p := range d.PendingPunishments {
		sd.PendingPunishments = append(sd.PendingPunishments, &modlv3.SyncPendingPunishment{
			MinecraftUuid: p.MinecraftUUID,
			Username:      p.Username,
			Punishment:    toSimplePunishmentV3Proto(p.Punishment),
		})
	}
	for _, p := range d.RecentlyStartedPunishments {
		sd.RecentlyStartedPunishments = append(sd.RecentlyStartedPunishments, &modlv3.SyncPendingPunishment{
			MinecraftUuid: p.MinecraftUUID,
			Username:      p.Username,
			Punishment:    toSimplePunishmentV3Proto(p.Punishment),
		})
	}
	for _, p := range d.RecentlyModifiedPunishments {
		mods := make([]*modlv3.SyncPunishmentModification, 0, len(p.Punishment.Modifications))
		for _, m := range p.Punishment.Modifications {
			eff := m.EffectiveDuration
			mods = append(mods, &modlv3.SyncPunishmentModification{
				Type:              m.Type,
				Timestamp:         m.Timestamp,
				EffectiveDuration: &eff,
			})
		}
		sd.RecentlyModifiedPunishments = append(sd.RecentlyModifiedPunishments, &modlv3.SyncModifiedPunishment{
			MinecraftUuid: p.MinecraftUUID,
			Username:      p.Username,
			Punishment: &modlv3.SyncPunishmentWithModifications{
				Id:            p.Punishment.ID,
				Modifications: mods,
			},
		})
	}
	for _, pn := range d.PlayerNotifications {
		spn := &modlv3.SyncPlayerNotification{
			Id:      strFromMap(pn, "id"),
			Message: strFromMap(pn, "message"),
			Type:    strFromMap(pn, "type"),
		}
		if v, ok := pn["targetPlayerUuid"].(string); ok && v != "" {
			spn.TargetPlayerUuid = &v
		}
		if ts, ok := asInt64(pn["timestamp"]); ok {
			spn.Timestamp = &ts
		}
		if dm, ok := pn["data"].(map[string]any); ok {
			spn.Data = mapToStruct(dm)
		}
		sd.PlayerNotifications = append(sd.PlayerNotifications, spn)
	}
	for _, sn := range d.StaffNotifications {
		ssn := &modlv3.SyncStaffNotification{
			Id:      strFromMap(sn, "id"),
			Type:    strFromMap(sn, "type"),
			Message: strFromMap(sn, "message"),
		}
		if ts, ok := asInt64(sn["timestamp"]); ok {
			ssn.Timestamp = &ts
		}
		if dm, ok := sn["data"].(map[string]any); ok {
			ssn.Data = mapToStruct(dm)
		}
		sd.StaffNotifications = append(sd.StaffNotifications, ssn)
	}
	for _, st := range d.ActiveStaffMembers {
		asm := &modlv3.SyncActiveStaffMember{
			MinecraftUuid:     strFromMap(st, "minecraftUuid"),
			MinecraftUsername: strFromMap(st, "minecraftUsername"),
			StaffUsername:     strFromMap(st, "staffUsername"),
			StaffRole:         strFromMap(st, "staffRole"),
			StaffId:           strFromMap(st, "staffId"),
		}
		if perms, ok := st["permissions"].([]string); ok {
			asm.Permissions = perms
		}
		if b, ok := st["twoFactorSessionValid"].(bool); ok {
			asm.TwoFactorSessionValid = &b
		}
		sd.ActiveStaffMembers = append(sd.ActiveStaffMembers, asm)
	}
	for _, sw := range d.PendingStatWipes {
		sd.PendingStatWipes = append(sd.PendingStatWipes, &modlv3.SyncPendingStatWipe{
			MinecraftUuid: strFromMap(sw, "minecraftUuid"),
			Username:      strFromMap(sw, "username"),
			PunishmentId:  strFromMap(sw, "punishmentId"),
		})
	}
	for _, v := range d.Staff2faVerifications {
		item := &modlv3.SyncStaff2FaVerification{
			MinecraftUuid: strFromMap(v, "minecraftUuid"),
		}
		if ip := strFromMap(v, "ip"); ip != "" {
			item.Ip = &ip
		}
		sd.Staff_2FaVerifications = append(sd.Staff_2FaVerifications, item)
	}
	return &modlv3.SyncResponse{
		Timestamp: res.Timestamp,
		Data:      sd,
	}
}

func toNoteKindV3(kind string) modlv3.PlayerNoteKind {
	switch strings.ToUpper(strings.TrimSpace(kind)) {
	case "WARNING", "PLAYER_NOTE_KIND_WARNING":
		return modlv3.PlayerNoteKind_PLAYER_NOTE_KIND_WARNING
	default:
		return modlv3.PlayerNoteKind_PLAYER_NOTE_KIND_NOTE
	}
}

func fromNoteKindV3(k modlv3.PlayerNoteKind) string {
	switch k {
	case modlv3.PlayerNoteKind_PLAYER_NOTE_KIND_WARNING:
		return "WARNING"
	default:
		return "NOTE"
	}
}
