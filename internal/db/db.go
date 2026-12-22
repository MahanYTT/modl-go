package db

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/001_init.sql
var initSQL string

//go:embed migrations/002_hardening_and_indexes.sql
var migration002SQL string

type migration struct {
	version int
	name    string
	sql     string
}

var migrations = []migration{
	{version: 1, name: "001_init", sql: initSQL},
	{version: 2, name: "002_hardening_and_indexes", sql: migration002SQL},
}

func Open(dbPath string) (*sql.DB, error) {
	if dbPath != ":memory:" && !isMemoryURI(dbPath) {
		dir := filepath.Dir(dbPath)
		if dir != "." && dir != "" {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, fmt.Errorf("create db dir: %w", err)
			}
		}
	}

	dsn := dbPath
	if dbPath != ":memory:" && !isMemoryURI(dbPath) {
		dsn = fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)&_pragma=temp_store(MEMORY)", dbPath)
	}

	database, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	database.SetMaxOpenConns(1)
	database.SetMaxIdleConns(1)

	if _, err := database.Exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;"); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("configure sqlite pragmas: %w", err)
	}

	if err := runMigrations(database); err != nil {
		_ = database.Close()
		return nil, err
	}
	if err := runIdempotentMigrations(database); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("run incremental migrations: %w", err)
	}
	return database, nil
}

func runMigrations(database *sql.DB) error {
	if _, err := database.Exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			applied_at INTEGER NOT NULL
		)`); err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}

	for _, m := range migrations {
		var exists int
		if err := database.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE version = ?`, m.version).Scan(&exists); err != nil {
			return fmt.Errorf("check migration %d: %w", m.version, err)
		}
		if exists > 0 {
			continue
		}
		tx, err := database.Begin()
		if err != nil {
			return fmt.Errorf("begin migration %s: %w", m.name, err)
		}
		if _, err := tx.Exec(m.sql); err != nil {
			if !(m.version == 2 && strings.Contains(err.Error(), "duplicate column name")) {
				_ = tx.Rollback()
				return fmt.Errorf("run migration %s: %w", m.name, err)
			}
		}
		if _, err := tx.Exec(
			`INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
			m.version, m.name, time.Now().UnixMilli(),
		); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("record migration %s: %w", m.name, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit migration %s: %w", m.name, err)
		}
	}
	return nil
}

// CleanupExpired prunes expired ephemeral auth/verification/upload rows and checkpoints WAL.
func CleanupExpired(ctx context.Context, database *sql.DB, nowMs int64) {
	if database == nil {
		return
	}
	tables := []string{
		`DELETE FROM sessions WHERE expires_at < ?`,
		`DELETE FROM auth_codes WHERE expires_at < ?`,
		`DELETE FROM webauthn_challenges WHERE expires_at < ?`,
		`DELETE FROM invitations WHERE expires_at < ?`,
		`DELETE FROM ticket_verifications WHERE expires_at < ?`,
		`DELETE FROM evidence_upload_tokens WHERE expires_at < ?`,
		`DELETE FROM minecraft_link_codes WHERE expires_at < ?`,
		`DELETE FROM panel_login_tokens WHERE expires_at < ?`,
	}
	for _, q := range tables {
		_, _ = database.ExecContext(ctx, q, nowMs)
	}
	_, _ = database.ExecContext(ctx, `PRAGMA wal_checkpoint(PASSIVE)`)
}

// EnsurePersistedSecret loads a stored secret from system_meta or persists the provided fallback.
func EnsurePersistedSecret(ctx context.Context, database *sql.DB, key, generated string) string {
	if database == nil || key == "" {
		return generated
	}
	var existing string
	if err := database.QueryRowContext(ctx, `SELECT value FROM system_meta WHERE key = ? LIMIT 1`, key).Scan(&existing); err == nil && existing != "" {
		return existing
	}
	_, _ = database.ExecContext(ctx,
		`INSERT OR IGNORE INTO system_meta (key, value, updated_at) VALUES (?, ?, ?)`,
		key, generated, time.Now().UnixMilli(),
	)
	if err := database.QueryRowContext(ctx, `SELECT value FROM system_meta WHERE key = ? LIMIT 1`, key).Scan(&existing); err == nil && existing != "" {
		return existing
	}
	return generated
}

// BackupTo creates a consistent online SQLite snapshot using VACUUM INTO.
func BackupTo(ctx context.Context, database *sql.DB, destPath string) error {
	if database == nil {
		return fmt.Errorf("database is nil")
	}
	cleanDest := filepath.Clean(destPath)
	if dir := filepath.Dir(cleanDest); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("create backup dir: %w", err)
		}
	}
	_ = os.Remove(cleanDest)
	if _, err := database.ExecContext(ctx, `VACUUM INTO ?`, cleanDest); err != nil {
		return fmt.Errorf("vacuum into backup: %w", err)
	}
	return nil
}

// RecordMetricSnapshots persists a periodic snapshot of online players per server and trims rows older than 7 days.
func RecordMetricSnapshots(ctx context.Context, database *sql.DB, nowMs int64) {
	if database == nil {
		return
	}
	rows, err := database.QueryContext(ctx, `SELECT id, online_player_count FROM servers`)
	if err != nil {
		return
	}
	type srvCount struct {
		id     string
		online int
	}
	var items []srvCount
	for rows.Next() {
		var sc srvCount
		if rows.Scan(&sc.id, &sc.online) == nil {
			items = append(items, sc)
		}
	}
	_ = rows.Close()
	for _, sc := range items {
		id := fmt.Sprintf("snap_%s_%d", sc.id, nowMs)
		active := 0
		if sc.online > 0 {
			active = 1
		}
		_, _ = database.ExecContext(ctx,
			`INSERT OR IGNORE INTO metric_snapshots (id, server_id, date_ms, active_servers, online_players, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			id, sc.id, nowMs, active, sc.online, nowMs,
		)
	}
	cutoff := nowMs - 7*24*3600*1000
	_, _ = database.ExecContext(ctx, `DELETE FROM metric_snapshots WHERE date_ms < ?`, cutoff)
}

func runIdempotentMigrations(database *sql.DB) error {
	hasPasswordCol, err := columnExists(database, "staff", "password_hash")
	if err != nil {
		return err
	}
	if !hasPasswordCol {
		if _, err := database.Exec(`ALTER TABLE staff ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`); err != nil && !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
			return err
		}
	}

	extraDDL := []string{
		`CREATE INDEX IF NOT EXISTS idx_chat_logs_server_name_ts ON chat_logs(server_id, server_name, timestamp DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_command_logs_server_name_ts ON command_logs(server_id, server_name, timestamp DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_tickets_reported_uuid ON tickets(server_id, reported_player_uuid, created_at DESC)`,
		`CREATE TABLE IF NOT EXISTS minecraft_link_codes (
			code_hash TEXT PRIMARY KEY,
			server_id TEXT NOT NULL,
			email TEXT NOT NULL,
			expires_at INTEGER NOT NULL,
			created_at INTEGER NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_mc_link_codes_server_email ON minecraft_link_codes(server_id, email)`,
		`CREATE TABLE IF NOT EXISTS panel_login_tokens (
			token_hash TEXT PRIMARY KEY,
			server_id TEXT NOT NULL,
			email TEXT NOT NULL,
			minecraft_uuid TEXT NOT NULL,
			expires_at INTEGER NOT NULL,
			created_at INTEGER NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_panel_login_tokens_server ON panel_login_tokens(server_id, expires_at)`,
	}
	for _, stmt := range extraDDL {
		if _, err := database.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

func columnExists(database *sql.DB, tableName, colName string) (bool, error) {
	rows, err := database.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, tableName))
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			cid       int
			name      string
			colType   string
			notNull   int
			dfltValue sql.NullString
			pk        int
		)
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			return false, err
		}
		if strings.EqualFold(name, colName) {
			return true, nil
		}
	}
	return false, rows.Err()
}

func isMemoryURI(p string) bool {
	return len(p) > 7 && p[:5] == "file:" && (p == "file::memory:" || p == "file::memory:?cache=shared")
}
