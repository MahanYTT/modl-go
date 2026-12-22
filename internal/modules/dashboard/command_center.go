package dashboard

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"strings"
	"time"

	"modl-go/internal/models"
)

type CommandCenterKPIs struct {
	OnlinePlayers          int64            `json:"onlinePlayers"`
	OnlineStaff            int64            `json:"onlineStaff"`
	OpenChatReports        int64            `json:"openChatReports"`
	OpenGameReports        int64            `json:"openGameReports"`
	OpenAppeals            int64            `json:"openAppeals"`
	OpenSupportTickets     int64            `json:"openSupportTickets"`
	OpenTicketsTotal       int64            `json:"openTicketsTotal"`
	ActiveBans             int64            `json:"activeBans"`
	ActiveMutes            int64            `json:"activeMutes"`
	TotalActivePunishments int64            `json:"totalActivePunishments"`
	AIFlagsToday           int64            `json:"aiFlagsToday"`
	AIFlagsOpen            int64            `json:"aiFlagsOpen"`
	TotalPlayers           int64            `json:"totalPlayers"`
	TotalPunishments       int64            `json:"totalPunishments"`
	PluginConnected        bool             `json:"pluginConnected"`
	LastPluginActivityMs   int64            `json:"lastPluginActivityMs"`
	ServerName             string           `json:"serverName"`
	CustomDomain           string           `json:"customDomain"`
	ServerInstances        []map[string]any `json:"serverInstances"`
}

type CommandCenterSeriesPoint struct {
	Bucket         string `json:"bucket"`
	Label          string `json:"label"`
	TimestampMs    int64  `json:"timestampMs"`
	Punishments    int64  `json:"punishments"`
	ChatReports    int64  `json:"chatReports"`
	GameReports    int64  `json:"gameReports"`
	SupportTickets int64  `json:"supportTickets"`
}

type OnlinePlayerStripItem struct {
	UUID            string `json:"uuid"`
	Username        string `json:"username"`
	IsBedrock       bool   `json:"isBedrock"`
	ServerName      string `json:"serverName"`
	LastLoginMs     int64  `json:"lastLoginMs"`
	PlaytimeSeconds int64  `json:"playtimeSeconds"`
	Country         string `json:"country"`
}

type LiveFeedEvent struct {
	ID             string `json:"id"`
	Kind           string `json:"kind"` // "chat_report", "game_report", "appeal", "ticket", "punishment", "audit"
	Title          string `json:"title"`
	Subtitle       string `json:"subtitle"`
	Actor          string `json:"actor"`
	TargetName     string `json:"targetName,omitempty"`
	TargetUUID     string `json:"targetUuid,omitempty"`
	TicketID       string `json:"ticketId,omitempty"`
	PunishmentID   string `json:"punishmentId,omitempty"`
	Status         string `json:"status,omitempty"`
	Severity       string `json:"severity,omitempty"`
	AIFlagged      bool   `json:"aiFlagged,omitempty"`
	TimestampMs    int64  `json:"timestampMs"`
}

type CommandCenterResponse struct {
	Period        string                     `json:"period"`
	KPIs          CommandCenterKPIs          `json:"kpis"`
	Series        []CommandCenterSeriesPoint `json:"series"`
	OnlinePlayers []OnlinePlayerStripItem    `json:"onlinePlayers"`
	LiveFeed      []LiveFeedEvent            `json:"liveFeed"`
}

type SpotlightMatch struct {
	Kind       string `json:"kind"` // "player", "ticket", "punishment"
	ID         string `json:"id"`
	Title      string `json:"title"`
	Subtitle   string `json:"subtitle"`
	Badge      string `json:"badge,omitempty"`
	BadgeTone  string `json:"badgeTone,omitempty"`
	TargetUUID string `json:"targetUuid,omitempty"`
	IsOnline   bool   `json:"isOnline,omitempty"`
}

func isBedrockPlayer(username, uuid string) bool {
	return strings.HasPrefix(username, ".") || strings.HasPrefix(strings.ToLower(uuid), "00000000-0000-0000-")
}

func (s *Service) GetCommandCenter(ctx context.Context, srv *models.Server, period string) (*CommandCenterResponse, error) {
	now := time.Now().UTC()
	nowMs := now.UnixMilli()
	startOfTodayMs := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC).UnixMilli()

	var kpis CommandCenterKPIs
	kpis.ServerName = srv.ServerName
	kpis.CustomDomain = srv.CustomDomain

	// Read fresh server last_activity_at
	var lastAct sql.NullInt64
	_ = s.db.QueryRowContext(ctx, `SELECT last_activity_at FROM servers WHERE id = ? LIMIT 1`, srv.ID).Scan(&lastAct)
	if lastAct.Valid {
		kpis.LastPluginActivityMs = lastAct.Int64
		// Consider plugin connected if synced within last 3 minutes
		kpis.PluginConnected = (nowMs - lastAct.Int64) <= 3*60*1000
	}

	// Read latest server instance snapshots
	var serversJSON string
	if err := s.db.QueryRowContext(ctx,
		`SELECT servers_json FROM server_instance_snapshots WHERE server_id = ? ORDER BY date_ms DESC LIMIT 1`,
		srv.ID,
	).Scan(&serversJSON); err == nil && serversJSON != "" {
		_ = json.Unmarshal([]byte(serversJSON), &kpis.ServerInstances)
	}
	if kpis.ServerInstances == nil {
		kpis.ServerInstances = []map[string]any{}
	}

	// Ticket counts & AI flags
	_ = s.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN LOWER(type) = 'chat' AND LOWER(status) = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN LOWER(type) = 'player' AND LOWER(status) = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN LOWER(type) = 'appeal' AND LOWER(status) = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN LOWER(type) NOT IN ('chat', 'player', 'appeal') AND LOWER(status) = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN LOWER(status) = 'open' THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN ai_analysis_json IS NOT NULL AND ai_analysis_json != '' AND created_at >= ? THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN ai_analysis_json IS NOT NULL AND ai_analysis_json != '' AND LOWER(status) = 'open' THEN 1 ELSE 0 END), 0)
		FROM tickets WHERE server_id = ? AND LOWER(status) != 'unfinished'`,
		startOfTodayMs, srv.ID,
	).Scan(
		&kpis.OpenChatReports,
		&kpis.OpenGameReports,
		&kpis.OpenAppeals,
		&kpis.OpenSupportTickets,
		&kpis.OpenTicketsTotal,
		&kpis.AIFlagsToday,
		&kpis.AIFlagsOpen,
	)

	_ = s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM punishments WHERE server_id = ?`, srv.ID).Scan(&kpis.TotalPunishments)

	// Online players + total players
	onlineList := make([]OnlinePlayerStripItem, 0)
	onlineUUIDSet := make(map[string]bool)
	pRows, err := s.db.QueryContext(ctx,
		`SELECT minecraft_uuid, current_username, usernames_json, data_json, last_seen FROM players WHERE server_id = ? ORDER BY last_seen DESC`,
		srv.ID,
	)
	if err == nil {
		for pRows.Next() {
			var u, curName, namesJSON, dataJSON string
			var lastSeen int64
			if pRows.Scan(&u, &curName, &namesJSON, &dataJSON, &lastSeen) != nil {
				continue
			}
			kpis.TotalPlayers++
			if !isPlayerOnline(dataJSON) {
				continue
			}
			normU := strings.ToLower(strings.TrimSpace(u))
			onlineUUIDSet[normU] = true
			uname := extractLatestUsername(curName, namesJSON)
			var dMap map[string]any
			_ = json.Unmarshal([]byte(dataJSON), &dMap)
			srvName, _ := dMap["lastServer"].(string)
			country, _ := dMap["country"].(string)
			var ptSec int64
			if v, ok := dMap["totalPlaytimeSeconds"].(float64); ok {
				ptSec = int64(v)
			}
			loginMs := lastSeen
			if v, ok := dMap["lastLogin"].(float64); ok && v > 0 {
				loginMs = int64(v)
			}
			onlineList = append(onlineList, OnlinePlayerStripItem{
				UUID:            normU,
				Username:        uname,
				IsBedrock:       isBedrockPlayer(uname, normU),
				ServerName:      srvName,
				LastLoginMs:     loginMs,
				PlaytimeSeconds: ptSec,
				Country:         country,
			})
		}
		_ = pRows.Close()
	}
	kpis.OnlinePlayers = int64(len(onlineList))

	// Online staff
	sRows, err := s.db.QueryContext(ctx,
		`SELECT assigned_minecraft_uuid FROM staff WHERE server_id = ? AND assigned_minecraft_uuid != ''`,
		srv.ID,
	)
	if err == nil {
		for sRows.Next() {
			var mcU string
			if sRows.Scan(&mcU) == nil && onlineUUIDSet[strings.ToLower(strings.TrimSpace(mcU))] {
				kpis.OnlineStaff++
			}
		}
		_ = sRows.Close()
	}

	bans, mutes, totalAct, err := s.countActivePunishments(ctx, srv.ID)
	if err == nil {
		kpis.ActiveBans = bans
		kpis.ActiveMutes = mutes
		kpis.TotalActivePunishments = totalAct
	}

	// Build time-series buckets (24h hourly, 7d daily, 30d daily)
	normPeriod := strings.ToLower(strings.TrimSpace(period))
	if normPeriod != "24h" && normPeriod != "7d" && normPeriod != "30d" {
		normPeriod = "7d"
	}
	series := s.buildCommandCenterSeries(ctx, srv.ID, normPeriod, now)

	// Build unified live feed
	feed := s.buildUnifiedFeed(ctx, srv.ID, 30)

	return &CommandCenterResponse{
		Period:        normPeriod,
		KPIs:          kpis,
		Series:        series,
		OnlinePlayers: onlineList,
		LiveFeed:      feed,
	}, nil
}

func (s *Service) buildCommandCenterSeries(ctx context.Context, serverID, period string, now time.Time) []CommandCenterSeriesPoint {
	var points []CommandCenterSeriesPoint
	indexByKey := make(map[string]int)
	var startMs int64
	hourly := period == "24h"

	if hourly {
		curHour := time.Date(now.Year(), now.Month(), now.Day(), now.Hour(), 0, 0, 0, time.UTC)
		startTime := curHour.Add(-23 * time.Hour)
		startMs = startTime.UnixMilli()
		for i := 0; i < 24; i++ {
			t := startTime.Add(time.Duration(i) * time.Hour)
			key := t.Format("2006-01-02T15")
			indexByKey[key] = len(points)
			points = append(points, CommandCenterSeriesPoint{
				Bucket:      key,
				Label:       t.Format("15:00"),
				TimestampMs: t.UnixMilli(),
			})
		}
	} else {
		numDays := 7
		if period == "30d" {
			numDays = 30
		}
		curDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		startTime := curDay.AddDate(0, 0, -(numDays - 1))
		startMs = startTime.UnixMilli()
		for i := 0; i < numDays; i++ {
			t := startTime.AddDate(0, 0, i)
			key := t.Format("2006-01-02")
			lbl := t.Format("Jan 02")
			if numDays == 7 {
				lbl = t.Format("Mon 02")
			}
			indexByKey[key] = len(points)
			points = append(points, CommandCenterSeriesPoint{
				Bucket:      key,
				Label:       lbl,
				TimestampMs: t.UnixMilli(),
			})
		}
	}

	bucketKey := func(ms int64) string {
		t := time.UnixMilli(ms).UTC()
		if hourly {
			return t.Format("2006-01-02T15")
		}
		return t.Format("2006-01-02")
	}

	pRows, err := s.db.QueryContext(ctx,
		`SELECT issued_at FROM punishments WHERE server_id = ? AND issued_at >= ?`,
		serverID, startMs,
	)
	if err == nil {
		for pRows.Next() {
			var ts int64
			if pRows.Scan(&ts) == nil {
				if idx, ok := indexByKey[bucketKey(ts)]; ok {
					points[idx].Punishments++
				}
			}
		}
		_ = pRows.Close()
	}

	tRows, err := s.db.QueryContext(ctx,
		`SELECT LOWER(type), created_at FROM tickets WHERE server_id = ? AND LOWER(status) != 'unfinished' AND created_at >= ?`,
		serverID, startMs,
	)
	if err == nil {
		for tRows.Next() {
			var typ string
			var ts int64
			if tRows.Scan(&typ, &ts) == nil {
				if idx, ok := indexByKey[bucketKey(ts)]; ok {
					switch typ {
					case "chat":
						points[idx].ChatReports++
					case "player":
						points[idx].GameReports++
					default:
						points[idx].SupportTickets++
					}
				}
			}
		}
		_ = tRows.Close()
	}

	return points
}

func (s *Service) buildUnifiedFeed(ctx context.Context, serverID string, limit int) []LiveFeedEvent {
	var events []LiveFeedEvent
	byOrdinal, byName := loadPunishmentTypes(ctx, s.db, serverID)
	nowMs := time.Now().UnixMilli()

	// Recent tickets & reports
	tRows, err := s.db.QueryContext(ctx, `
		SELECT id, LOWER(type), subject, LOWER(status), LOWER(priority), creator_name,
		       reported_player, reported_player_uuid, COALESCE(ai_analysis_json, ''), created_at
		FROM tickets
		WHERE server_id = ? AND LOWER(status) != 'unfinished'
		ORDER BY created_at DESC LIMIT ?`,
		serverID, limit,
	)
	if err == nil {
		for tRows.Next() {
			var id, typ, subj, status, prio, creator, repName, repUUID, aiJSON string
			var createdAt int64
			if tRows.Scan(&id, &typ, &subj, &status, &prio, &creator, &repName, &repUUID, &aiJSON, &createdAt) != nil {
				continue
			}
			kind := "ticket"
			switch typ {
			case "chat":
				kind = "chat_report"
			case "player":
				kind = "game_report"
			case "appeal":
				kind = "appeal"
			}
			if creator == "" {
				creator = "Player"
			}
			sub := "Opened by " + creator
			if repName != "" {
				sub = "Reported " + repName + " • by " + creator
			}
			events = append(events, LiveFeedEvent{
				ID:          "tkt-" + id,
				Kind:        kind,
				Title:       subj,
				Subtitle:    sub,
				Actor:       creator,
				TargetName:  repName,
				TargetUUID:  repUUID,
				TicketID:    id,
				Status:      status,
				Severity:    prio,
				AIFlagged:   strings.TrimSpace(aiJSON) != "",
				TimestampMs: createdAt,
			})
		}
		_ = tRows.Close()
	}

	// Recent punishments
	pRows, err := s.db.QueryContext(ctx, `
		SELECT p.id, p.player_uuid, p.player_username, COALESCE(pl.current_username, ''), COALESCE(pl.usernames_json, '[]'),
		       p.type, p.punishment_type_id, p.reason, p.issuer_name, p.issued_at, p.expires_at, p.duration_ms, p.pardoned, p.data_json
		FROM punishments p
		LEFT JOIN players pl ON pl.server_id = p.server_id AND LOWER(pl.minecraft_uuid) = LOWER(p.player_uuid)
		WHERE p.server_id = ?
		ORDER BY p.issued_at DESC LIMIT ?`,
		serverID, limit,
	)
	if err == nil {
		for pRows.Next() {
			var id, pUUID, pName, curName, namesJSON, typeRaw, typeID, reason, issuer, dataJSON string
			var issuedAt int64
			var expiresAt, durMs sql.NullInt64
			var pardoned int
			if pRows.Scan(&id, &pUUID, &pName, &curName, &namesJSON, &typeRaw, &typeID, &reason, &issuer, &issuedAt, &expiresAt, &durMs, &pardoned, &dataJSON) != nil {
				continue
			}
			parsed := parsePunishment(id, pUUID, pName, typeRaw, typeID, reason, issuer, issuedAt, expiresAt, durMs, pardoned, dataJSON, byName)
			targetName := pName
			if strings.TrimSpace(targetName) == "" {
				targetName = extractLatestUsername(curName, namesJSON)
			}
			if issuer == "" {
				issuer = "Console"
			}
			tName := parsed.resolveTypeName(byOrdinal)
			st := "expired"
			if parsed.Pardoned {
				st = "pardoned"
			} else if parsed.isActive(nowMs) {
				st = "active"
			}
			sub := "Issued by " + issuer
			if parsed.Reason != "" {
				sub = parsed.Reason + " • by " + issuer
			}
			events = append(events, LiveFeedEvent{
				ID:           "pun-" + id,
				Kind:         "punishment",
				Title:        tName + " → " + targetName,
				Subtitle:     sub,
				Actor:        issuer,
				TargetName:   targetName,
				TargetUUID:   pUUID,
				PunishmentID: id,
				Status:       st,
				Severity:     parsed.effectiveCategory(byOrdinal),
				TimestampMs:  issuedAt,
			})
		}
		_ = pRows.Close()
	}

	// Recent audit logs
	aRows, err := s.db.QueryContext(ctx,
		`SELECT id, source, description, level, created_at FROM audit_logs WHERE server_id = ?
 AND level!='panel' AND CASE WHEN json_valid(metadata_json) THEN COALESCE(json_extract(metadata_json,'$.action'),'') ELSE '' END != 'punishment.issue'
 ORDER BY created_at DESC LIMIT 15`,
		serverID,
	)
	if err == nil {
		for aRows.Next() {
			var id, src, desc, lvl string
			var ts int64
			if aRows.Scan(&id, &src, &desc, &lvl, &ts) == nil {
				events = append(events, LiveFeedEvent{
					ID:          "aud-" + id,
					Kind:        "audit",
					Title:       desc,
					Subtitle:    "Staff action by " + src,
					Actor:       src,
					Severity:    lvl,
					TimestampMs: ts,
				})
			}
		}
		_ = aRows.Close()
	}

	sort.Slice(events, func(i, j int) bool {
		return events[i].TimestampMs > events[j].TimestampMs
	})
	if len(events) > limit {
		events = events[:limit]
	}
	return events
}

func (s *Service) SearchSpotlight(ctx context.Context, serverID, rawQuery string) ([]SpotlightMatch, error) {
	q := strings.TrimSpace(rawQuery)
	if q == "" {
		return []SpotlightMatch{}, nil
	}
	qClean := strings.TrimPrefix(q, "#")
	like := "%" + strings.ToLower(qClean) + "%"
	matches := make([]SpotlightMatch, 0, 20)

	// 1. Players (username, UUID, or IP)
	pRows, err := s.db.QueryContext(ctx, `
		SELECT minecraft_uuid, current_username, usernames_json, data_json
		FROM players
		WHERE server_id = ?
		  AND (LOWER(current_username) LIKE ?
		       OR LOWER(minecraft_uuid) LIKE ?
		       OR LOWER(usernames_json) LIKE ?
		       OR LOWER(ip_addresses_json) LIKE ?)
		ORDER BY last_seen DESC LIMIT 8`,
		serverID, like, like, like, like,
	)
	if err == nil {
		for pRows.Next() {
			var uuid, curName, namesJSON, dataJSON string
			if pRows.Scan(&uuid, &curName, &namesJSON, &dataJSON) == nil {
				uname := extractLatestUsername(curName, namesJSON)
				online := isPlayerOnline(dataJSON)
				badge := "Offline"
				tone := "neutral"
				if online {
					badge = "Online"
					tone = "emerald"
				}
				matches = append(matches, SpotlightMatch{
					Kind:       "player",
					ID:         uuid,
					Title:      uname,
					Subtitle:   uuid,
					Badge:      badge,
					BadgeTone:  tone,
					TargetUUID: uuid,
					IsOnline:   online,
				})
			}
		}
		_ = pRows.Close()
	}

	// 2. Tickets & Reports
	tRows, err := s.db.QueryContext(ctx, `
		SELECT id, LOWER(type), subject, LOWER(status), creator_name, reported_player
		FROM tickets
		WHERE server_id = ? AND LOWER(status) != 'unfinished'
		  AND (LOWER(id) LIKE ? OR LOWER(subject) LIKE ? OR LOWER(creator_name) LIKE ? OR LOWER(reported_player) LIKE ?)
		ORDER BY updated_at DESC LIMIT 8`,
		serverID, like, like, like, like,
	)
	if err == nil {
		for tRows.Next() {
			var id, typ, subj, st, creator, rep string
			if tRows.Scan(&id, &typ, &subj, &st, &creator, &rep) == nil {
				sub := "#" + id + " • by " + creator
				if rep != "" {
					sub = "#" + id + " • Target: " + rep + " • by " + creator
				}
				tone := "neutral"
				if st == "open" {
					tone = "amber"
				}
				matches = append(matches, SpotlightMatch{
					Kind:      "ticket",
					ID:        id,
					Title:     subj,
					Subtitle:  sub,
					Badge:     strings.ToUpper(typ) + " • " + strings.ToUpper(st),
					BadgeTone: tone,
				})
			}
		}
		_ = tRows.Close()
	}

	// 3. Punishments
	byOrd, byName := loadPunishmentTypes(ctx, s.db, serverID)
	nowMs := time.Now().UnixMilli()
	punRows, err := s.db.QueryContext(ctx, `
		SELECT id, player_uuid, player_username, type, punishment_type_id, reason, issuer_name,
		       issued_at, expires_at, duration_ms, pardoned, data_json
		FROM punishments
		WHERE server_id = ?
		  AND (LOWER(id) LIKE ? OR LOWER(player_username) LIKE ? OR LOWER(player_uuid) LIKE ? OR LOWER(reason) LIKE ?)
		ORDER BY issued_at DESC LIMIT 6`,
		serverID, like, like, like, like,
	)
	if err == nil {
		for punRows.Next() {
			var id, pUUID, pName, tRaw, tID, reason, issuer, dJSON string
			var issuedAt int64
			var expAt, durMs sql.NullInt64
			var pardoned int
			if punRows.Scan(&id, &pUUID, &pName, &tRaw, &tID, &reason, &issuer, &issuedAt, &expAt, &durMs, &pardoned, &dJSON) == nil {
				parsed := parsePunishment(id, pUUID, pName, tRaw, tID, reason, issuer, issuedAt, expAt, durMs, pardoned, dJSON, byName)
				tName := parsed.resolveTypeName(byOrd)
				badge := "Expired"
				tone := "neutral"
				if parsed.Pardoned {
					badge = "Pardoned"
				} else if parsed.isActive(nowMs) {
					badge = "Active"
					tone = "crimson"
				}
				matches = append(matches, SpotlightMatch{
					Kind:       "punishment",
					ID:         id,
					Title:      tName + " — " + pName,
					Subtitle:   "#" + id + " • " + parsed.Reason,
					Badge:      badge,
					BadgeTone:  tone,
					TargetUUID: pUUID,
				})
			}
		}
		_ = punRows.Close()
	}

	return matches, nil
}
