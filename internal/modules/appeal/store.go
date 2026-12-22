package appeal

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"math/big"
	"strings"

	"modl-go/internal/httpx"
	"modl-go/internal/modules/ticket"
)

type Store struct {
	db          *sql.DB
	ticketStore *ticket.Store
}

func NewStore(db *sql.DB, ticketStore *ticket.Store) *Store {
	return &Store{db: db, ticketStore: ticketStore}
}

func shortID() string {
	const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	b := make([]byte, 8)
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(alpha))))
		if err != nil {
			b[i] = 'A'
			continue
		}
		b[i] = alpha[n.Int64()]
	}
	return string(b)
}

type PlayerPunishmentInfo struct {
	PlayerUUID     string
	PlayerUsername string
	PunishmentID   string
	Pardoned       bool
	BlockAlts      bool
}

func (s *Store) FindAllAppeals(ctx context.Context, serverID string) ([]*ticket.Ticket, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id FROM tickets
		WHERE server_id = ? AND type = 'appeal'
		ORDER BY created_at DESC LIMIT 200`, serverID)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return s.ticketStore.FindByIDs(ctx, serverID, ids)
}

func (s *Store) FindAppealsByPunishmentID(ctx context.Context, serverID, punishmentID string) ([]*ticket.Ticket, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id FROM tickets
		WHERE server_id = ?
		  AND type = 'appeal'
		  AND (punishment_id = ? OR json_extract(data_json, '$.punishmentId') = ?)
		ORDER BY created_at DESC`, serverID, punishmentID, punishmentID)
	if err != nil {
		return nil, err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return s.ticketStore.FindByIDs(ctx, serverID, ids)
}

func (s *Store) FindPlayerWithPunishment(ctx context.Context, serverID, playerUUID, punishmentID string) (*PlayerPunishmentInfo, error) {
	normUUID := ticket.NormalizeUUID(playerUUID)
	var playerUsername string
	var usernamesJSON string
	err := s.db.QueryRowContext(ctx, `
		SELECT current_username, usernames_json FROM players
		WHERE server_id = ? AND LOWER(minecraft_uuid) = LOWER(?) LIMIT 1`,
		serverID, normUUID).Scan(&playerUsername, &usernamesJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ticket.ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	var pID, pUsername string
	var pardonedInt, blockAltsInt int
	var dataJSON string
	err = s.db.QueryRowContext(ctx, `
		SELECT id, player_username, pardoned, block_alts, data_json FROM punishments
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?) LIMIT 1`,
		serverID, punishmentID, normUUID).Scan(&pID, &pUsername, &pardonedInt, &blockAltsInt, &dataJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ticket.ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	username := strings.TrimSpace(playerUsername)
	if username == "" && strings.TrimSpace(usernamesJSON) != "" {
		var entries []struct {
			Username string `json:"username"`
		}
		if json.Unmarshal([]byte(usernamesJSON), &entries) == nil && len(entries) > 0 {
			username = entries[len(entries)-1].Username
		}
		if username == "" {
			var strList []string
			if json.Unmarshal([]byte(usernamesJSON), &strList) == nil && len(strList) > 0 {
				username = strList[len(strList)-1]
			}
		}
	}
	if username == "" {
		username = strings.TrimSpace(pUsername)
	}
	if username == "" {
		username = "Player"
	}

	blockAlts := blockAltsInt != 0
	if !blockAlts && strings.TrimSpace(dataJSON) != "" {
		var d map[string]any
		if json.Unmarshal([]byte(dataJSON), &d) == nil {
			if ab, ok := d["altBlocking"].(bool); ok && ab {
				blockAlts = true
			}
		}
	}

	return &PlayerPunishmentInfo{
		PlayerUUID:     normUUID,
		PlayerUsername: username,
		PunishmentID:   pID,
		Pardoned:       pardonedInt != 0,
		BlockAlts:      blockAlts,
	}, nil
}

func (s *Store) LinkAppealToPunishment(ctx context.Context, serverID, playerUUID, punishmentID, appealID string) error {
	var notesJSON, dataJSON string
	err := s.db.QueryRowContext(ctx, `
		SELECT notes_json, data_json FROM punishments
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?) LIMIT 1`,
		serverID, punishmentID, ticket.NormalizeUUID(playerUUID)).Scan(&notesJSON, &dataJSON)
	if err != nil {
		return err
	}

	now := httpx.NowMs()
	var notes []map[string]any
	_ = json.Unmarshal([]byte(notesJSON), &notes)
	notes = append(notes, map[string]any{
		"id":         shortID(),
		"text":       "opened appeal (#" + appealID + ")",
		"date":       now,
		"issuerName": "System",
	})

	data := make(map[string]any)
	_ = json.Unmarshal([]byte(dataJSON), &data)
	if data == nil {
		data = make(map[string]any)
	}
	var attached []string
	seen := map[string]bool{}
	for _, key := range []string{"_attachedTicketIds", "attachedTicketIds"} {
		if prev, ok := data[key].([]any); ok {
			for _, v := range prev {
				if id, ok := v.(string); ok && !seen[id] {
					attached = append(attached, id)
					seen[id] = true
				}
			}
		}
	}
	if !seen[appealID] {
		attached = append(attached, appealID)
	}
	data["_attachedTicketIds"] = attached
	data["attachedTicketIds"] = attached

	nb, _ := json.Marshal(notes)
	dbBytes, _ := json.Marshal(data)
	_, err = s.db.ExecContext(ctx, `
		UPDATE punishments SET notes_json = ?, data_json = ?, updated_at = ?
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?)`,
		string(nb), string(dbBytes), now, serverID, punishmentID, ticket.NormalizeUUID(playerUUID))
	return err
}

func (s *Store) RecordAppealRejection(ctx context.Context, serverID, playerUUID, punishmentID, staffName, appealID string) error {
	var notesJSON, dataJSON string
	var pardonedInt int
	err := s.db.QueryRowContext(ctx, `
		SELECT notes_json, data_json, pardoned FROM punishments
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?) LIMIT 1`,
		serverID, punishmentID, ticket.NormalizeUUID(playerUUID)).Scan(&notesJSON, &dataJSON, &pardonedInt)
	if err != nil {
		return err
	}

	now := httpx.NowMs()
	if strings.TrimSpace(staffName) == "" {
		staffName = "System"
	}
	var notes []map[string]any
	_ = json.Unmarshal([]byte(notesJSON), &notes)
	notes = append(notes, map[string]any{
		"id":         shortID(),
		"text":       "rejected appeal (#" + appealID + ")",
		"date":       now,
		"issuerName": staffName,
	})

	data := make(map[string]any)
	_ = json.Unmarshal([]byte(dataJSON), &data)
	data["appealOutcome"] = "Rejected"
	data["appealTicketId"] = appealID

	nb, _ := json.Marshal(notes)
	if pardonedInt != 0 {
		if prevOutcome, _ := data["appealOutcome"].(string); prevOutcome != "" || data["status"] == "Pardoned" || data["status"] == "pardoned" {
			delete(data, "status")
			dbBytes, _ := json.Marshal(data)
			_, err = s.db.ExecContext(ctx, `
				UPDATE punishments SET
					pardoned = 0, pardoned_by = '', pardoned_at = NULL, pardon_reason = '',
					notes_json = ?, data_json = ?, updated_at = ?
				WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?)`,
				string(nb), string(dbBytes), now, serverID, punishmentID, ticket.NormalizeUUID(playerUUID))
			return err
		}
	}
	dbBytes, _ := json.Marshal(data)
	_, err = s.db.ExecContext(ctx, `
		UPDATE punishments SET notes_json = ?, data_json = ?, updated_at = ?
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?)`,
		string(nb), string(dbBytes), now, serverID, punishmentID, ticket.NormalizeUUID(playerUUID))
	return err
}

func (s *Store) ApplyAppealApproval(ctx context.Context, serverID, playerUUID, punishmentID, staffName, appealID string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var notesJSON, dataJSON string
	var blockAltsInt int
	err = tx.QueryRowContext(ctx, `
		SELECT notes_json, data_json, block_alts FROM punishments
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?) LIMIT 1`,
		serverID, punishmentID, ticket.NormalizeUUID(playerUUID)).Scan(&notesJSON, &dataJSON, &blockAltsInt)
	if err != nil {
		return err
	}

	now := httpx.NowMs()
	if strings.TrimSpace(staffName) == "" {
		staffName = "System"
	}
	var notes []map[string]any
	_ = json.Unmarshal([]byte(notesJSON), &notes)
	notes = append(notes, map[string]any{
		"id":         shortID(),
		"text":       "accepted appeal (#" + appealID + ")",
		"date":       now,
		"issuerName": staffName,
	})

	data := make(map[string]any)
	_ = json.Unmarshal([]byte(dataJSON), &data)
	var mods []any
	if existing, ok := data["modifications"].([]any); ok {
		mods = existing
	} else if legacy, ok := data["_modifications"].([]any); ok {
		mods = legacy
		delete(data, "_modifications")
	}
	mods = append(mods, map[string]any{
		"id":             shortID(),
		"type":           "APPEAL_PARDON",
		"date":           now,
		"issuerName":     staffName,
		"reason":         "Appeal approved",
		"appealTicketId": appealID,
	})
	data["modifications"] = mods
	data["appealOutcome"] = "Approved"
	data["appealTicketId"] = appealID
	data["status"] = "pardoned"

	altBlocking := blockAltsInt != 0
	if !altBlocking {
		if ab, ok := data["altBlocking"].(bool); ok && ab {
			altBlocking = true
		}
	}

	nb, _ := json.Marshal(notes)
	dbBytes, _ := json.Marshal(data)
	if _, err := tx.ExecContext(ctx, `
		UPDATE punishments SET
			pardoned = 1, pardoned_by = ?, pardoned_at = ?, pardon_reason = ?,
			notes_json = ?, data_json = ?, updated_at = ?
		WHERE server_id = ? AND id = ? AND LOWER(player_uuid) = LOWER(?)`,
		staffName, now, "Appeal approved", string(nb), string(dbBytes), now,
		serverID, punishmentID, ticket.NormalizeUUID(playerUUID)); err != nil {
		return err
	}

	if altBlocking {
		rows, qErr := tx.QueryContext(ctx, `
			SELECT id, notes_json, data_json FROM punishments
			WHERE server_id = ? AND pardoned = 0 AND json_extract(data_json, '$.linkedBanId') = ?`,
			serverID, punishmentID)
		if qErr != nil {
			return qErr
		}
		type linkedRow struct {
			id, notesJSON, dataJSON string
		}
		var linked []linkedRow
		for rows.Next() {
			var lr linkedRow
			if err := rows.Scan(&lr.id, &lr.notesJSON, &lr.dataJSON); err != nil {
				_ = rows.Close()
				return err
			}
			linked = append(linked, lr)
		}
		_ = rows.Close()
		for _, lr := range linked {
			var lNotes []map[string]any
			_ = json.Unmarshal([]byte(lr.notesJSON), &lNotes)
			lNotes = append(lNotes, map[string]any{
				"id":         shortID(),
				"text":       "parent punishment appeal approved (#" + appealID + ")",
				"date":       now,
				"issuerName": staffName,
			})
			lData := make(map[string]any)
			_ = json.Unmarshal([]byte(lr.dataJSON), &lData)
			var lMods []any
			if ex, ok := lData["modifications"].([]any); ok {
				lMods = ex
			}
			lMods = append(lMods, map[string]any{
				"id":         shortID(),
				"type":       "SYSTEM_PARDON",
				"date":       now,
				"issuerName": staffName,
				"reason":     "Parent punishment appeal approved",
			})
			lData["modifications"] = lMods
			lData["status"] = "pardoned"
			lnb, _ := json.Marshal(lNotes)
			ldb, _ := json.Marshal(lData)
			if _, err := tx.ExecContext(ctx, `
				UPDATE punishments SET
					pardoned = 1, pardoned_by = ?, pardoned_at = ?, pardon_reason = ?,
					notes_json = ?, data_json = ?, updated_at = ?
				WHERE server_id = ? AND id = ?`,
				staffName, now, "Parent punishment appeal approved", string(lnb), string(ldb), now, serverID, lr.id); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}
