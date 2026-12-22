package ticket

import (
	"context"
	"regexp"
	"sort"
	"strings"
)

var chatFormat = regexp.MustCompile("(?i)§[0-9a-fk-orx]")

func plainChat(text string) string {
	return strings.Join(strings.Fields(chatFormat.ReplaceAllString(text, "")), " ")
}

// Keep original indices intact. Surrounding lines are read-only context for
// review, never candidates for an automated quote or public ticket reply.
func (s *Service) reportContext(ctx context.Context, t *Ticket) []ChatMessage {
	if t.Type != CategoryChat || t.ReportedPlayerUUID == "" {
		return nil
	}
	timestamp := t.CreatedAtMs
	if len(t.ChatMessages) > 0 {
		if ms := t.ChatMessages[len(t.ChatMessages)-1].TimestampMs; ms > 0 && ms <= timestamp && timestamp-ms < 3600000 {
			timestamp = ms
		}
	}
	var server string
	if err := s.store.DB().QueryRowContext(ctx, `SELECT server_name FROM chat_logs WHERE server_id=? AND uuid=? AND timestamp BETWEEN ? AND ? ORDER BY abs(timestamp-?) LIMIT 1`, t.ServerID, t.ReportedPlayerUUID, timestamp-120000, timestamp+30000, timestamp).Scan(&server); err != nil {
		return nil
	}
	rows, err := s.store.DB().QueryContext(ctx, `SELECT username,message,timestamp FROM chat_logs WHERE server_id=? AND server_name=? AND timestamp BETWEEN ? AND ? ORDER BY abs(timestamp-?) LIMIT 32`, t.ServerID, server, timestamp-90000, timestamp+30000, timestamp)
	if err != nil {
		return nil
	}
	defer rows.Close()
	seen := map[string]bool{}
	for _, m := range t.ChatMessages {
		seen[plainChat(m.Content)] = true
	}
	var out []ChatMessage
	for rows.Next() {
		var m ChatMessage
		if rows.Scan(&m.Sender, &m.Content, &m.TimestampMs) != nil {
			continue
		}
		m.Content = plainChat(m.Content)
		if m.Content == "" || seen[m.Content] || strings.HasPrefix(m.Content, "/") {
			continue
		}
		seen[m.Content] = true
		out = append(out, m)
		if len(out) == 12 {
			break
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].TimestampMs < out[j].TimestampMs })
	return out
}

func (s *Service) saveVerdict(ctx context.Context, t *Ticket, res *AIAnalysisResult) error {
	// A slow external request must never revert a reply, claim or resolution.
	result, err := s.store.DB().ExecContext(ctx, `UPDATE tickets SET ai_analysis_json=?,updated_at=? WHERE server_id=? AND id=? AND updated_at=? AND status='open' AND locked=0`, marshalOrDefault(res, "{}"), max(res.AnalyzedAtMs, t.UpdatedAtMs+1), t.ServerID, t.ID, t.UpdatedAtMs)
	if err != nil {
		return err
	}
	if count, _ := result.RowsAffected(); count != 1 {
		return BadRequestError{Msg: "Report changed during analysis. Refresh and retry."}
	}
	return nil
}
