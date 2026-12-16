package log

import (
	"context"
	"database/sql"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/go-chi/chi/v5"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	defaultLogLimit    = 100
	maxLogLimit        = 500
	defaultStreamLimit = 250
	maxStreamLimit     = 1000
)

type TerminalLogEntry struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"` // "chat", "command", "audit"
	UUID       string `json:"uuid,omitempty"`
	Username   string `json:"username"`
	Content    string `json:"content"`
	ServerName string `json:"serverName,omitempty"`
	Level      string `json:"level,omitempty"`
	Timestamp  int64  `json:"timestamp"`
}

type StreamFilter struct {
	Kind     string
	Query    string
	UseRegex bool
	Player   string
	Server   string
	FromMs   int64
	ToMs     int64
	BeforeMs int64
	Limit    int
}

type Service struct {
	db *sql.DB
}

func NewService(db *sql.DB) *Service {
	return &Service{db: db}
}

func (s *Service) LogAction(ctx context.Context, serverID, description, level, source string) error {
	if serverID == "" {
		return nil
	}
	id := httpx.NewID()
	now := time.Now().UnixMilli()
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO server_logs (id, server_id, description, level, source, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id, serverID, description, level, source, now,
	)
	return err
}

func (s *Service) GetLogs(ctx context.Context, serverID string, limit int) ([]*modlv1.PanelLogResponse, error) {
	if limit < 1 {
		limit = 1
	} else if limit > maxLogLimit {
		limit = maxLogLimit
	}

	rows, err := s.db.QueryContext(ctx,
		`SELECT id, description, level, source, created_at
		 FROM (SELECT id,source,description,level,created_at,server_id FROM server_logs UNION ALL SELECT id,source,description,level,created_at,server_id FROM audit_logs)
		 WHERE server_id = ?
		 ORDER BY created_at DESC
		 LIMIT ?`,
		serverID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	logs := make([]*modlv1.PanelLogResponse, 0)
	for rows.Next() {
		var id, desc, level, source string
		var createdAt int64
		if err := rows.Scan(&id, &desc, &level, &source, &createdAt); err != nil {
			return nil, err
		}
		logs = append(logs, &modlv1.PanelLogResponse{
			Id:          id,
			Description: desc,
			Level:       level,
			Source:      source,
			Created:     timestamppb.New(time.UnixMilli(createdAt)),
		})
	}
	return logs, rows.Err()
}

func (s *Service) StreamTerminalLogs(ctx context.Context, serverID string, f StreamFilter) ([]TerminalLogEntry, []string, error) {
	limit := f.Limit
	if limit <= 0 {
		limit = defaultStreamLimit
	}
	if limit > maxStreamLimit {
		limit = maxStreamLimit
	}

	var re *regexp.Regexp
	if f.UseRegex && strings.TrimSpace(f.Query) != "" {
		compiled, err := regexp.Compile("(?i)" + f.Query)
		if err != nil {
			return nil, nil, err
		}
		re = compiled
	}

	if re != nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 4*time.Second)
		defer cancel()
	}
	fetchLim := limit
	kind := strings.ToLower(strings.TrimSpace(f.Kind))
	if kind == "" {
		kind = "all"
	}

	entries := make([]TerminalLogEntry, 0, limit)
	if kind == "all" || kind == "chat" || kind == "chat_command" {
		chatItems, err := s.queryPlayerLogTable(ctx, serverID, "chat_logs", "message", "chat", f, re, fetchLim)
		if err != nil {
			return nil, nil, err
		}
		entries = append(entries, chatItems...)
	}
	if kind == "all" || kind == "command" || kind == "commands" || kind == "chat_command" {
		cmdItems, err := s.queryPlayerLogTable(ctx, serverID, "command_logs", "command", "command", f, re, fetchLim)
		if err != nil {
			return nil, nil, err
		}
		entries = append(entries, cmdItems...)
	}

	if kind == "audit" {
		auditItems, err := s.queryAuditTable(ctx, serverID, f, re, fetchLim)
		if err != nil {
			return nil, nil, err
		}
		entries = append(entries, auditItems...)
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Timestamp != entries[j].Timestamp {
			return entries[i].Timestamp > entries[j].Timestamp
		}
		return entries[i].ID > entries[j].ID
	})
	if len(entries) > limit {
		entries = entries[:limit]
	}

	servers := s.distinctServers(ctx, serverID)
	return entries, servers, nil
}

func (s *Service) queryPlayerLogTable(
	ctx context.Context,
	serverID, table, col, kind string,
	f StreamFilter,
	re *regexp.Regexp,
	fetchLim int,
) ([]TerminalLogEntry, error) {
	var sb strings.Builder
	args := []any{serverID}
	sb.WriteString(`SELECT id, uuid, username, ` + col + `, server_name, timestamp FROM ` + table + ` WHERE server_id = ?`)

	if p := strings.TrimSpace(f.Player); p != "" {
		pl := strings.ToLower(p)
		sb.WriteString(` AND (LOWER(uuid) = ? OR instr(LOWER(username), ?) > 0)`)
		args = append(args, pl, pl)
	}
	if srv := strings.TrimSpace(f.Server); srv != "" && !strings.EqualFold(srv, "all") {
		sb.WriteString(` AND LOWER(server_name) = ?`)
		args = append(args, strings.ToLower(srv))
	}
	if f.FromMs > 0 {
		sb.WriteString(` AND timestamp >= ?`)
		args = append(args, f.FromMs)
	}
	if f.ToMs > 0 {
		sb.WriteString(` AND timestamp <= ?`)
		args = append(args, f.ToMs)
	}
	if f.BeforeMs > 0 {
		sb.WriteString(` AND timestamp < ?`)
		args = append(args, f.BeforeMs)
	}
	if !f.UseRegex && strings.TrimSpace(f.Query) != "" {
		q := strings.ToLower(strings.TrimSpace(f.Query))
		sb.WriteString(` AND (instr(LOWER(` + col + `), ?) > 0 OR instr(LOWER(username), ?) > 0)`)
		args = append(args, q, q)
	}
	sb.WriteString(` ORDER BY timestamp DESC LIMIT ?`)
	sqlLimit := fetchLim
	if re != nil {
		sqlLimit = -1
	}
	args = append(args, sqlLimit)

	rows, err := s.db.QueryContext(ctx, sb.String(), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]TerminalLogEntry, 0)
	for rows.Next() {
		var item TerminalLogEntry
		item.Kind = kind
		if err := rows.Scan(&item.ID, &item.UUID, &item.Username, &item.Content, &item.ServerName, &item.Timestamp); err != nil {
			return nil, err
		}
		if kind == "command" && item.Content != "" && !strings.HasPrefix(item.Content, "/") {
			item.Content = "/" + item.Content
		}
		if re != nil && !re.MatchString(item.Content) && !re.MatchString(item.Username) {
			continue
		}
		out = append(out, item)
		if len(out) >= fetchLim {
			break
		}
	}
	return out, rows.Err()
}

func (s *Service) queryAuditTable(ctx context.Context, serverID string, f StreamFilter, re *regexp.Regexp, fetchLim int) ([]TerminalLogEntry, error) {
	var sb strings.Builder
	args := []any{serverID}
	sb.WriteString(`SELECT id, source, description, level, created_at FROM (SELECT id,source,description,level,created_at,server_id FROM server_logs UNION ALL SELECT id,source,description,level,created_at,server_id FROM audit_logs) WHERE server_id = ?`)
	if f.Player != "" {
		sb.WriteString(` AND instr(lower(source),?)>0`)
		args = append(args, strings.ToLower(f.Player))
	}
	if f.FromMs > 0 {
		sb.WriteString(` AND created_at >= ?`)
		args = append(args, f.FromMs)
	}
	if f.ToMs > 0 {
		sb.WriteString(` AND created_at <= ?`)
		args = append(args, f.ToMs)
	}
	if f.BeforeMs > 0 {
		sb.WriteString(` AND created_at < ?`)
		args = append(args, f.BeforeMs)
	}
	if !f.UseRegex && strings.TrimSpace(f.Query) != "" {
		q := strings.ToLower(strings.TrimSpace(f.Query))
		sb.WriteString(` AND (instr(LOWER(description), ?) > 0 OR instr(LOWER(source), ?) > 0)`)
		args = append(args, q, q)
	}
	sb.WriteString(` ORDER BY created_at DESC LIMIT ?`)
	sqlLimit := fetchLim
	if re != nil {
		sqlLimit = -1
	}
	args = append(args, sqlLimit)

	rows, err := s.db.QueryContext(ctx, sb.String(), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]TerminalLogEntry, 0)
	for rows.Next() {
		var item TerminalLogEntry
		item.Kind = "audit"
		if err := rows.Scan(&item.ID, &item.Username, &item.Content, &item.Level, &item.Timestamp); err != nil {
			return nil, err
		}
		if re != nil && !re.MatchString(item.Content) && !re.MatchString(item.Username) {
			continue
		}
		out = append(out, item)
		if len(out) >= fetchLim {
			break
		}
	}
	return out, rows.Err()
}

func (s *Service) GetSurroundingContext(ctx context.Context, serverID string, timestampMs int64, serverName string, window int, anchor ...string) ([]TerminalLogEntry, error) {
	anchorKind, anchorID := "", ""
	if len(anchor) == 2 {
		anchorKind, anchorID = anchor[0], anchor[1]
	}
	if window <= 0 {
		window = 20
	}
	if window > 100 {
		window = 100
	}

	collectHalf := func(op, order string, lim int) ([]TerminalLogEntry, error) {
		var out []TerminalLogEntry
		for _, spec := range []struct {
			table string
			col   string
			kind  string
		}{
			{"chat_logs", "message", "chat"},
			{"command_logs", "command", "command"},
		} {
			q := `SELECT id, uuid, username, ` + spec.col + `, server_name, timestamp FROM ` + spec.table + ` WHERE server_id = ? AND timestamp ` + op + ` ?`
			args := []any{serverID, timestampMs}
			if anchorID != "" {
				q = strings.TrimSuffix(q, "timestamp "+op+" ?") + "(timestamp,id,?) " + op + " (?,?,?)"
				args = []any{serverID, spec.kind, timestampMs, anchorID, anchorKind}
			}
			if serverName != "" && !strings.EqualFold(serverName, "all") {
				q += ` AND LOWER(server_name) = ?`
				args = append(args, strings.ToLower(serverName))
			}
			q += ` ORDER BY timestamp ` + order + `,id ` + order + ` LIMIT ?`
			args = append(args, lim)
			rows, err := s.db.QueryContext(ctx, q, args...)
			if err != nil {
				return nil, err
			}
			for rows.Next() {
				var item TerminalLogEntry
				item.Kind = spec.kind
				if err := rows.Scan(&item.ID, &item.UUID, &item.Username, &item.Content, &item.ServerName, &item.Timestamp); err == nil {
					if spec.kind == "command" && item.Content != "" && !strings.HasPrefix(item.Content, "/") {
						item.Content = "/" + item.Content
					}
					out = append(out, item)
				}
			}
			_ = rows.Close()
		}
		return out, nil
	}

	before, err := collectHalf("<=", "DESC", window+1)
	if err != nil {
		return nil, err
	}
	sort.Slice(before, func(i, j int) bool { return logLess(before[j], before[i]) })
	if len(before) > window+1 {
		before = before[:window+1]
	}

	after, err := collectHalf(">", "ASC", window)
	if err != nil {
		return nil, err
	}
	sort.Slice(after, func(i, j int) bool { return logLess(after[i], after[j]) })
	if len(after) > window {
		after = after[:window]
	}

	seen := make(map[string]bool)
	combined := make([]TerminalLogEntry, 0, len(before)+len(after))
	for _, it := range append(before, after...) {
		key := it.Kind + ":" + it.ID
		if seen[key] {
			continue
		}
		seen[key] = true
		combined = append(combined, it)
	}
	sort.Slice(combined, func(i, j int) bool {
		if combined[i].Timestamp != combined[j].Timestamp {
			return combined[i].Timestamp < combined[j].Timestamp
		}
		return logLess(combined[i], combined[j])
	})
	return combined, nil
}

func (s *Service) distinctServers(ctx context.Context, serverID string) []string {
	seen := make(map[string]bool)
	var out []string
	for _, table := range []string{"chat_logs", "command_logs"} {
		rows, err := s.db.QueryContext(ctx,
			`SELECT DISTINCT server_name FROM `+table+` WHERE server_id = ? AND server_name != '' LIMIT 50`,
			serverID,
		)
		if err != nil {
			continue
		}
		for rows.Next() {
			var sn string
			if rows.Scan(&sn) == nil && sn != "" && !seen[sn] {
				seen[sn] = true
				out = append(out, sn)
			}
		}
		_ = rows.Close()
	}
	sort.Strings(out)
	return out
}

type Handler struct {
	service *Service
	perms   models.PermissionChecker
}

func NewHandler(db *sql.DB, perms models.PermissionChecker) *Handler {
	return &Handler{
		service: NewService(db),
		perms:   perms,
	}
}

func (h *Handler) Service() *Service {
	return h.service
}

func (h *Handler) RegisterPanelRoutes(r chi.Router) {
	r.Route("/logs", func(r chi.Router) {
		r.Group(func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(h.perms, models.AccessPolicy{
				Rule:   models.RuleRequirePermission,
				View:   "admin.audit.view.logs",
				Modify: "admin.audit.view.logs",
			}))
			r.Get("/", h.getLogs)
		})

		r.Group(func(r chi.Router) {
			r.Use(httpx.RequirePanelAuth)
			r.Get("/stream", h.streamLogs)
			r.Get("/context", h.getLogContext)
		})
	})
}

func (h *Handler) canViewStream(r *http.Request) bool {
	srv := httpx.GetServer(r)
	email := httpx.GetSessionEmail(r)
	if srv == nil || email == "" {
		return false
	}
	if h.perms == nil || h.perms.IsSuperAdmin(srv, email) {
		return true
	}
	roleID := h.perms.PanelRoleID(r.Context(), srv, email)
	return h.perms.HasPermission(r.Context(), srv, roleID, "staff.chatlogs") ||
		h.perms.HasPermission(r.Context(), srv, roleID, "staff.commandlogs") ||
		h.perms.HasPermission(r.Context(), srv, roleID, "admin.audit.view.logs") ||
		h.perms.HasPermission(r.Context(), srv, roleID, "punishment.view")
}

func (h *Handler) getLogs(w http.ResponseWriter, r *http.Request) {
	srv := httpx.GetServer(r)
	if srv == nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Server context required")
		return
	}
	limit := httpx.QueryInt(r, "limit", defaultLogLimit, 1, maxLogLimit)
	logs, err := h.service.GetLogs(r.Context(), srv.ID, limit)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load logs")
		return
	}
	httpx.WriteProto(w, r, http.StatusOK, &modlv1.PanelLogsResponse{Logs: logs})
}

func (h *Handler) streamLogs(w http.ResponseWriter, r *http.Request) {
	if !h.canViewStream(r) {
		httpx.WriteError(w, r, http.StatusForbidden, "Insufficient permissions")
		return
	}
	srv := httpx.GetServer(r)
	q := r.URL.Query()
	parseMs := func(k string) int64 {
		v, _ := strconv.ParseInt(strings.TrimSpace(q.Get(k)), 10, 64)
		return v
	}
	filter := StreamFilter{
		Kind:     strings.ToLower(strings.TrimSpace(q.Get("kind"))),
		Query:    q.Get("q"),
		UseRegex: strings.EqualFold(q.Get("regex"), "true") || q.Get("regex") == "1",
		Player:   q.Get("player"),
		Server:   q.Get("server"),
		FromMs:   parseMs("from"),
		ToMs:     parseMs("to"),
		BeforeMs: parseMs("before"),
		Limit:    httpx.QueryInt(r, "limit", defaultStreamLimit, 1, maxStreamLimit),
	}
	if filter.Kind == "audit" && h.perms != nil && !h.perms.IsSuperAdmin(srv, httpx.GetSessionEmail(r)) && !h.perms.HasPermission(r.Context(), srv, h.perms.PanelRoleID(r.Context(), srv, httpx.GetSessionEmail(r)), "admin.audit.view.logs") {
		httpx.WriteError(w, r, 403, "Audit access required")
		return
	}
	items, servers, err := h.service.StreamTerminalLogs(r.Context(), srv.ID, filter)
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "Invalid log query: "+err.Error())
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"entries": items,
		"servers": servers,
		"count":   len(items),
	})
}

func (h *Handler) getLogContext(w http.ResponseWriter, r *http.Request) {
	if !h.canViewStream(r) {
		httpx.WriteError(w, r, http.StatusForbidden, "Insufficient permissions")
		return
	}
	srv := httpx.GetServer(r)
	serverName := strings.TrimSpace(r.URL.Query().Get("server"))
	ts, _ := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("timestamp")), 10, 64)
	if ts <= 0 {
		entryID := strings.TrimSpace(r.URL.Query().Get("id"))
		kind := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("kind")))
		if entryID != "" {
			table := "chat_logs"
			if kind == "command" {
				table = "command_logs"
			}
			var dbSrv string
			_ = h.service.db.QueryRowContext(r.Context(),
				`SELECT timestamp, server_name FROM `+table+` WHERE server_id = ? AND id = ? LIMIT 1`,
				srv.ID, entryID,
			).Scan(&ts, &dbSrv)
			if serverName == "" && dbSrv != "" {
				serverName = dbSrv
			}
		}
	}
	if ts <= 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "Valid timestamp (ms) or log id is required")
		return
	}
	window := httpx.QueryInt(r, "window", 20, 1, 100)
	items, err := h.service.GetSurroundingContext(r.Context(), srv.ID, ts, serverName, window, r.URL.Query().Get("kind"), r.URL.Query().Get("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to load log context")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"entries":   items,
		"timestamp": ts,
		"window":    window,
	})
}

func logLess(a, b TerminalLogEntry) bool {
	if a.Timestamp != b.Timestamp {
		return a.Timestamp < b.Timestamp
	}
	if a.ID != b.ID {
		return a.ID < b.ID
	}
	return a.Kind < b.Kind
}
