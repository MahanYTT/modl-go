package player

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"strings"

	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
)

type DirectoryPlayerCard struct {
	UUID                 string   `json:"uuid"`
	Username             string   `json:"username"`
	Online               bool     `json:"online"`
	LastServer           string   `json:"lastServer"`
	FirstSeenMs          int64    `json:"firstSeen"`
	LastSeenMs           int64    `json:"lastSeen"`
	TotalPlaytimeSeconds int64    `json:"totalPlaytimeSeconds"`
	Country              string   `json:"country"`
	Proxy                bool     `json:"proxy"`
	Hosting              bool     `json:"hosting"`
	SocialRisk           string   `json:"socialRisk"`
	SocialPoints         int      `json:"socialPoints"`
	GameplayRisk         string   `json:"gameplayRisk"`
	GameplayPoints       int      `json:"gameplayPoints"`
	ActiveBan            bool     `json:"activeBan"`
	ActiveMute           bool     `json:"activeMute"`
	TotalPunishments     int      `json:"totalPunishments"`
	AltCount             int      `json:"altCount"`
	KnownUsernames       []string `json:"knownUsernames"`
}

type LedgerPunishmentItem struct {
	ID                  string                   `json:"id"`
	PlayerUUID          string                   `json:"playerUuid"`
	PlayerUsername      string                   `json:"playerUsername"`
	TypeOrdinal         int                      `json:"typeOrdinal"`
	TypeName            string                   `json:"typeName"`
	Category            string                   `json:"category"`
	EnforcementCategory string                   `json:"enforcementCategory"`
	Severity            string                   `json:"severity"`
	OffenseLevel        string                   `json:"offenseLevel"`
	Reason              string                   `json:"reason"`
	IssuerName          string                   `json:"issuerName"`
	IssuerID            string                   `json:"issuerId"`
	IssuedAtMs          int64                    `json:"issuedAt"`
	StartedAtMs         *int64                   `json:"startedAt,omitempty"`
	ExpiresAtMs         *int64                   `json:"expiresAt,omitempty"`
	DurationMs          *int64                   `json:"durationMs,omitempty"`
	DurationFormatted   string                   `json:"durationFormatted"`
	Permanent           bool                     `json:"permanent"`
	LifecycleStatus     string                   `json:"lifecycleStatus"` // "active", "unstarted", "expired", "pardoned", "instant"
	Pardoned            bool                     `json:"pardoned"`
	PardonedBy          string                   `json:"pardonedBy,omitempty"`
	PardonedAtMs        *int64                   `json:"pardonedAt,omitempty"`
	PardonReason        string                   `json:"pardonReason,omitempty"`
	Points              int                      `json:"points"`
	BlockAlts           bool                     `json:"blockAlts"`
	WipeStats           bool                     `json:"wipeStats"`
	Silent              bool                     `json:"silent"`
	AIGenerated         bool                     `json:"aiGenerated"`
	Evidence            []PunishmentEvidence     `json:"evidence"`
	Notes               []PunishmentNote         `json:"notes"`
	Modifications       []PunishmentModification `json:"modifications"`
	AttachedTicketIds   []string                 `json:"attachedTicketIds"`
}

func (h *Handler) panelGetPlayersDirectory(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("search")))
	onlineFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("online"))) // "true", "false", ""
	riskFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("risk")))     // "flagged", "habitual", "medium", "clean", "banned", "muted"
	sortBy := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("sort")))         // "recent", "playtime", "punishments", "risk", "name"
	page := httpx.QueryInt(r, "page", 1, 1, 100000)
	limit := httpx.QueryInt(r, "limit", 50, 1, 200)

	cards, summary, err := h.buildPlayersDirectory(r.Context(), srv, q, onlineFilter, riskFilter, sortBy)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load players directory")
		return
	}

	total := len(cards)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"players": cards[start:end],
		"total":   total,
		"page":    page,
		"limit":   limit,
		"summary": summary,
	})
}

func (h *Handler) buildPlayersDirectory(
	ctx context.Context,
	srv *models.Server,
	search, onlineFilter, riskFilter, sortBy string,
) ([]DirectoryPlayerCard, map[string]int, error) {
	rows, err := h.store.DB().QueryContext(ctx,
		`SELECT `+playerSelectCols+` FROM players WHERE server_id = ? ORDER BY last_seen DESC LIMIT 2000`,
		srv.ID,
	)
	if err != nil {
		return nil, nil, err
	}
	var players []*Player
	byUUID := make(map[string]*Player)
	for rows.Next() {
		pl, err := h.store.scanPlayerRow(rows)
		if err != nil {
			_ = rows.Close()
			return nil, nil, err
		}
		players = append(players, pl)
		byUUID[strings.ToLower(pl.MinecraftUUID)] = pl
	}
	_ = rows.Close()

	if len(byUUID) > 0 {
		_ = h.store.attachPunishmentsToPlayers(ctx, srv.ID, byUUID)
	}

	types := h.store.GetPunishmentTypes(ctx, srv.ID)
	typesByOrd := indexTypesByOrdinal(types)

	summary := map[string]int{
		"total":       len(players),
		"online":      0,
		"flaggedRisk": 0,
		"activeBans":  0,
		"activeMutes": 0,
	}

	thresholds := h.store.GetThresholdSettings(ctx, srv.ID)
	searchUndashed := strings.ReplaceAll(search, "-", "")
	out := make([]DirectoryPlayerCard, 0, len(players))

	for _, pl := range players {
		isOnline := pl.IsOnline()
		st := h.svc.calculateStatus(pl.Punishments, typesByOrd, thresholds)
		social, gameplay := strings.ToLower(st.Social), strings.ToLower(st.Gameplay)
		activeBan := false
		activeMute := false
		for _, p := range pl.Punishments {
			if !h.svc.IsPunishmentActive(p) {
				continue
			}
			cat := h.svc.GetEffectiveCategory(p, typesByOrd)
			if cat == CategoryBan || p.TypeOrdinal == 2 || p.TypeOrdinal == 3 || p.TypeOrdinal == 4 || p.TypeOrdinal == 5 {
				activeBan = true
			} else if cat == CategoryMute || p.TypeOrdinal == 1 {
				activeMute = true
			}
		}

		isFlagged := activeBan || activeMute || (social != "" && social != "clean" && social != "low") ||
			(gameplay != "" && gameplay != "clean" && gameplay != "low") ||
			st.SocialPoints > 0 || st.GameplayPoints > 0

		if isOnline {
			summary["online"]++
		}
		if isFlagged {
			summary["flaggedRisk"]++
		}
		if activeBan {
			summary["activeBans"]++
		}
		if activeMute {
			summary["activeMutes"]++
		}

		if onlineFilter == "true" && !isOnline {
			continue
		}
		if onlineFilter == "false" && isOnline {
			continue
		}

		switch riskFilter {
		case "flagged":
			if !isFlagged && !activeBan && !activeMute {
				continue
			}
		case "habitual":
			if social != "habitual" && gameplay != "habitual" {
				continue
			}
		case "medium":
			if social != "medium" && gameplay != "medium" {
				continue
			}
		case "banned":
			if !activeBan {
				continue
			}
		case "muted":
			if !activeMute {
				continue
			}
		case "clean":
			if isFlagged || activeBan || activeMute {
				continue
			}
		}

		knownNames := make([]string, 0, len(pl.Usernames))
		seenName := make(map[string]bool)
		for _, u := range pl.Usernames {
			if u.Username != "" && !seenName[strings.ToLower(u.Username)] {
				seenName[strings.ToLower(u.Username)] = true
				knownNames = append(knownNames, u.Username)
			}
		}

		if search != "" {
			matched := false
			uname := strings.ToLower(pl.LatestUsername())
			if strings.Contains(uname, search) || strings.Contains(strings.TrimPrefix(uname, "."), strings.TrimPrefix(search, ".")) {
				matched = true
			}
			if !matched && (strings.Contains(strings.ToLower(pl.MinecraftUUID), search) ||
				(len(searchUndashed) >= 4 && strings.Contains(strings.ReplaceAll(strings.ToLower(pl.MinecraftUUID), "-", ""), searchUndashed))) {
				matched = true
			}
			if !matched {
				for _, kn := range knownNames {
					if strings.Contains(strings.ToLower(kn), search) {
						matched = true
						break
					}
				}
			}
			if !matched {
				for _, ip := range pl.IPAddresses {
					if strings.Contains(strings.ToLower(ip.IPAddress), search) {
						matched = true
						break
					}
				}
			}
			if !matched {
				continue
			}
		}

		country, _ := pl.Data[PlayerKeyCountry].(string)
		proxy, _ := pl.Data[PlayerKeyProxy].(bool)
		hosting, _ := pl.Data[PlayerKeyHosting].(bool)
		if country == "" && len(pl.IPAddresses) > 0 && pl.IPAddresses[len(pl.IPAddresses)-1].Country != nil {
			country = *pl.IPAddresses[len(pl.IPAddresses)-1].Country
		}

		out = append(out, DirectoryPlayerCard{
			UUID:                 pl.MinecraftUUID,
			Username:             pl.LatestUsername(),
			Online:               isOnline,
			LastServer:           pl.LastServer(),
			FirstSeenMs:          pl.FirstSeenMs,
			LastSeenMs:           pl.LastSeenMs,
			TotalPlaytimeSeconds: pl.TotalPlaytimeSeconds(),
			Country:              country,
			Proxy:                proxy,
			Hosting:              hosting,
			SocialRisk:           st.Social,
			SocialPoints:         st.SocialPoints,
			GameplayRisk:         st.Gameplay,
			GameplayPoints:       st.GameplayPoints,
			ActiveBan:            activeBan,
			ActiveMute:           activeMute,
			TotalPunishments:     len(pl.Punishments),
			AltCount:             len(pl.LinkedAccountUUIDs()),
			KnownUsernames:       knownNames,
		})
	}

	sort.Slice(out, func(i, j int) bool {
		switch sortBy {
		case "playtime":
			if out[i].TotalPlaytimeSeconds != out[j].TotalPlaytimeSeconds {
				return out[i].TotalPlaytimeSeconds > out[j].TotalPlaytimeSeconds
			}
		case "punishments":
			if out[i].TotalPunishments != out[j].TotalPunishments {
				return out[i].TotalPunishments > out[j].TotalPunishments
			}
		case "risk":
			ri := out[i].SocialPoints + out[i].GameplayPoints
			rj := out[j].SocialPoints + out[j].GameplayPoints
			if ri != rj {
				return ri > rj
			}
		case "name":
			return strings.ToLower(out[i].Username) < strings.ToLower(out[j].Username)
		}
		if out[i].Online != out[j].Online && sortBy == "" {
			return out[i].Online
		}
		return out[i].LastSeenMs > out[j].LastSeenMs
	})

	return out, summary, nil
}

func (h *Handler) panelGetPlayerScopedLogs(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	norm, ok := NormalizeUUID(chi.URLParam(r, "uuid"))
	if !ok {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid UUID")
		return
	}
	kind := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("kind"))) // "", "all", "chat", "command"
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	limit := httpx.QueryInt(r, "limit", 250, 1, 1000)

	type logItem struct {
		ID        string `json:"id"`
		Kind      string `json:"kind"`
		UUID      string `json:"uuid"`
		Username  string `json:"username"`
		Content   string `json:"content"`
		Server    string `json:"server"`
		Timestamp int64  `json:"timestamp"`
	}
	items := make([]logItem, 0, limit)

	if kind == "" || kind == "all" || kind == "chat" {
		rows, err := h.store.DB().QueryContext(r.Context(), `
			SELECT id, uuid, username, message, server_name, timestamp
			FROM chat_logs
			WHERE server_id = ? AND LOWER(uuid) = LOWER(?) AND instr(lower(message), ?) > 0
			ORDER BY timestamp DESC, id DESC
			LIMIT ?`, srv.ID, norm, q, limit)
		if err != nil {
			httpx.WriteError(w, r, 500, "Failed to read player logs")
			return
		}
		{
			for rows.Next() {
				var it logItem
				it.Kind = "chat"
				if rows.Scan(&it.ID, &it.UUID, &it.Username, &it.Content, &it.Server, &it.Timestamp) == nil {
					if q == "" || strings.Contains(strings.ToLower(it.Content), q) {
						items = append(items, it)
					}
				}
			}
			_ = rows.Close()
		}
	}

	if kind == "" || kind == "all" || kind == "command" {
		rows, err := h.store.DB().QueryContext(r.Context(), `
			SELECT id, uuid, username, command, server_name, timestamp
			FROM command_logs
			WHERE server_id = ? AND LOWER(uuid) = LOWER(?) AND instr(lower(command), ?) > 0
			ORDER BY timestamp DESC, id DESC
			LIMIT ?`, srv.ID, norm, q, limit)
		if err != nil {
			httpx.WriteError(w, r, 500, "Failed to read player logs")
			return
		}
		{
			for rows.Next() {
				var it logItem
				it.Kind = "command"
				if rows.Scan(&it.ID, &it.UUID, &it.Username, &it.Content, &it.Server, &it.Timestamp) == nil {
					if q == "" || strings.Contains(strings.ToLower(it.Content), q) {
						items = append(items, it)
					}
				}
			}
			_ = rows.Close()
		}
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].Timestamp != items[j].Timestamp {
			return items[i].Timestamp > items[j].Timestamp
		}
		return items[i].ID > items[j].ID
	})
	if len(items) > limit {
		items = items[:limit]
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"count": len(items),
	})
}

func (h *Handler) panelGetPunishmentsLedger(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	search := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("search")))
	statusFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("status")))   // "all", "active", "expired", "pardoned", "unstarted"
	enfFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("enforcement"))) // "all", "ban", "mute", "kick", "blacklist"
	catFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("category")))    // "all", "administrative", "social", "gameplay"
	issuerFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("issuer")))
	page := httpx.QueryInt(r, "page", 1, 1, 100000)
	limit := httpx.QueryInt(r, "limit", 50, 1, 200)

	rows, err := h.store.DB().QueryContext(r.Context(), `
		SELECT `+punishmentSelectCols+`
		FROM punishments
		WHERE server_id = ?
		ORDER BY issued_at DESC
		LIMIT 2000`, srv.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load punishments ledger")
		return
	}
	var puns []*Punishment
	issuerIDs := make([]string, 0)
	playerUUIDs := make([]string, 0)
	for rows.Next() {
		p, err := scanPunishmentRow(rows)
		if err != nil {
			_ = rows.Close()
			httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to decode punishment")
			return
		}
		puns = append(puns, p)
		issuerIDs = append(issuerIDs, collectIssuerIDs(p)...)
		if p.PlayerUsername == "" && p.PlayerUUID != "" {
			playerUUIDs = append(playerUUIDs, p.PlayerUUID)
		}
	}
	_ = rows.Close()

	resolvedIssuers := h.store.ResolveIssuerNames(r.Context(), srv.ID, issuerIDs)
	playerNameMap := make(map[string]string)
	if len(playerUUIDs) > 0 {
		if pls, err := h.store.FindPlayersByUUIDs(r.Context(), srv.ID, playerUUIDs); err == nil {
			for _, pl := range pls {
				playerNameMap[strings.ToLower(pl.MinecraftUUID)] = pl.LatestUsername()
			}
		}
	}

	types := h.store.GetPunishmentTypes(r.Context(), srv.ID)
	typesByOrd := indexTypesByOrdinal(types)

	counts := map[string]int{
		"total":      len(puns),
		"active":     0,
		"expired":    0,
		"pardoned":   0,
		"bans":       0,
		"mutes":      0,
		"kicks":      0,
		"blacklists": 0,
	}

	items := make([]LedgerPunishmentItem, 0, len(puns))
	for _, p := range puns {
		pt, hasPT := typesByOrd[p.TypeOrdinal]
		typeName := p.Type
		category := "Administrative"
		if hasPT {
			if pt.Name != "" {
				typeName = pt.Name
			}
			if pt.Category != "" {
				category = pt.Category
			}
		}

		enf := strings.ToUpper(h.svc.GetEffectiveCategory(p, typesByOrd))
		if p.TypeOrdinal == 5 || strings.EqualFold(typeName, "Blacklist") {
			enf = "BLACKLIST"
		} else if p.TypeOrdinal == 0 || strings.EqualFold(typeName, "Kick") {
			enf = "KICK"
		} else if enf == "" {
			if p.TypeOrdinal == 1 {
				enf = "MUTE"
			} else if p.TypeOrdinal >= 2 && p.TypeOrdinal <= 4 {
				enf = "BAN"
			}
		}

		lifecycle := "expired"
		if p.IsPardoned() {
			lifecycle = "pardoned"
			counts["pardoned"]++
		} else if p.TypeOrdinal == 0 || enf == "KICK" {
			lifecycle = "instant"
		} else if p.IsUnstarted() {
			lifecycle = "unstarted"
			counts["active"]++
		} else if h.svc.IsPunishmentActive(p) {
			lifecycle = "active"
			counts["active"]++
		} else {
			counts["expired"]++
		}

		switch enf {
		case "BLACKLIST":
			counts["blacklists"]++
			counts["bans"]++
		case "BAN":
			counts["bans"]++
		case "MUTE":
			counts["mutes"]++
		case "KICK":
			counts["kicks"]++
		}

		if statusFilter != "" && statusFilter != "all" {
			if statusFilter == "active" {
				if lifecycle != "active" && lifecycle != "unstarted" {
					continue
				}
			} else if lifecycle != statusFilter {
				continue
			}
		}
		if enfFilter != "" && enfFilter != "all" {
			if enfFilter == "ban" && enf != "BAN" && enf != "BLACKLIST" {
				continue
			} else if enfFilter != "ban" && strings.ToLower(enf) != enfFilter {
				continue
			}
		}
		if catFilter != "" && catFilter != "all" && !strings.EqualFold(category, catFilter) {
			continue
		}

		issuerDisplay := p.IssuerName
		if p.IssuerID != "" {
			if v, ok := resolvedIssuers[p.IssuerID]; ok && v != "" {
				issuerDisplay = v
			}
		}
		if issuerDisplay == "" {
			issuerDisplay = "Console"
		}
		if issuerFilter != "" && !strings.Contains(strings.ToLower(issuerDisplay), issuerFilter) {
			continue
		}

		pName := p.PlayerUsername
		if pName == "" {
			pName = playerNameMap[strings.ToLower(p.PlayerUUID)]
		}
		if pName == "" {
			pName = p.PlayerUUID
		}

		reason := p.DataString(PunishmentKeyReason)
		if reason == "" && hasPT {
			reason = pt.PlayerDescription
		}

		if search != "" {
			if !strings.Contains(strings.ToLower(p.ID), search) &&
				!strings.Contains(strings.ToLower(pName), search) &&
				!strings.Contains(strings.ToLower(p.PlayerUUID), search) &&
				!strings.Contains(strings.ToLower(typeName), search) &&
				!strings.Contains(strings.ToLower(reason), search) &&
				!strings.Contains(strings.ToLower(issuerDisplay), search) {
				continue
			}
		}

		effExp := h.svc.GetEffectiveExpiry(p)
		durVal, hasDur := p.DataInt64(PunishmentKeyDuration)
		var durPtr *int64
		isPerm := false
		if p.TypeOrdinal == 0 || enf == "KICK" {
			z := int64(0)
			durPtr = &z
		} else if hasDur && durVal > 0 {
			durPtr = &durVal
		} else if effExp == nil {
			isPerm = true
		}
		durFmt := FormatDuration(durVal, isPerm)
		if p.TypeOrdinal == 0 || enf == "KICK" {
			durFmt = "Instant"
		}

		// Resolve pardon details from modifications if needed
		pardonedBy := p.PardonedBy
		pardonReason := p.PardonReason
		pardonedAt := p.PardonedAtMs
		for _, m := range p.Modifications {
			if IsPardonModType(m.Type) {
				if pardonedBy == "" {
					if m.IssuerID != "" && resolvedIssuers[m.IssuerID] != "" {
						pardonedBy = resolvedIssuers[m.IssuerID]
					} else if m.IssuerName != "" {
						pardonedBy = m.IssuerName
					}
				}
				if pardonReason == "" {
					pardonReason = m.Reason
				}
				if pardonedAt == nil && m.DateMs > 0 {
					dt := m.DateMs
					pardonedAt = &dt
				}
			}
		}

		ev := p.Evidence
		if ev == nil {
			ev = []PunishmentEvidence{}
		}
		notes := p.Notes
		if notes == nil {
			notes = []PunishmentNote{}
		}
		mods := p.Modifications
		if mods == nil {
			mods = []PunishmentModification{}
		}
		tickets := p.AttachedTicketIds
		if tickets == nil {
			tickets = []string{}
		}

		items = append(items, LedgerPunishmentItem{
			ID:                  p.ID,
			PlayerUUID:          p.PlayerUUID,
			PlayerUsername:      pName,
			TypeOrdinal:         p.TypeOrdinal,
			TypeName:            typeName,
			Category:            category,
			EnforcementCategory: enf,
			Severity:            p.DataString(PunishmentKeySeverity),
			OffenseLevel:        p.DataString(PunishmentKeyOffenseLevel),
			Reason:              reason,
			IssuerName:          issuerDisplay,
			IssuerID:            p.IssuerID,
			IssuedAtMs:          p.IssuedMs,
			StartedAtMs:         p.StartedMs,
			ExpiresAtMs:         effExp,
			DurationMs:          durPtr,
			DurationFormatted:   durFmt,
			Permanent:           isPerm,
			LifecycleStatus:     lifecycle,
			Pardoned:            p.IsPardoned(),
			PardonedBy:          pardonedBy,
			PardonedAtMs:        pardonedAt,
			PardonReason:        pardonReason,
			Points:              p.Points,
			BlockAlts:           p.DataBool(PunishmentKeyAltBlocking) || p.BlockAlts,
			WipeStats:           p.DataBool(PunishmentKeyWipeAfterExpiry) || p.WipeStats,
			Silent:              p.DataBool(PunishmentKeySilent) || p.Silent,
			AIGenerated:         p.DataBool(PunishmentKeyAIGenerated),
			Evidence:            ev,
			Notes:               notes,
			Modifications:       mods,
			AttachedTicketIds:   tickets,
		})
	}

	total := len(items)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}

	_ = json.Marshal
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"items":   items[start:end],
		"total":   total,
		"page":    page,
		"limit":   limit,
		"summary": counts,
	})
}

func (h *Handler) panelBulkModifyPunishments(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	issuerID, issuerName := h.panelActor(r)
	var req struct {
		Items []struct {
			PlayerUUID   string `json:"playerUuid"`
			PunishmentID string `json:"punishmentId"`
		} `json:"items"`
		Action     string `json:"action"` // "pardon" or "duration"
		DurationMs int64  `json:"durationMs"`
		Reason     string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Items) == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "items and action are required")
		return
	}

	if !strings.EqualFold(req.Action, "duration") && !strings.EqualFold(req.Action, "pardon") {
		httpx.WriteError(w, r, 400, "Choose pardon or duration")
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		reason = "Bulk updated via Orbital Control"
	}

	modType := ModManualPardon
	var effDur *int64
	if strings.EqualFold(req.Action, "duration") {
		if req.DurationMs <= 0 {
			httpx.WriteError(w, r, http.StatusBadRequest, "durationMs must be positive")
			return
		}
		modType = ModManualDurationChange
		d := req.DurationMs
		effDur = &d
	}

	updated := 0
	for _, it := range req.Items {
		norm, ok := NormalizeUUID(it.PlayerUUID)
		pid := strings.TrimSpace(it.PunishmentID)
		if !ok || pid == "" {
			continue
		}
		_, code, _ := h.svc.AddModification(r.Context(), srv, norm, pid, AddModificationInput{
			Type:              modType,
			IssuerName:        issuerName,
			IssuerID:          issuerID,
			EffectiveDuration: effDur,
			Reason:            reason,
		})
		if code == 200 {
			updated++
		}
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"success": updated == len(req.Items),
		"updated": updated,
	})
}
