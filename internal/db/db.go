package db

import (
	"database/sql"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

//go:embed migrations/001_init.sql
var initSQL string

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
		dsn = fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)", dbPath)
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
	if _, err := database.Exec(initSQL); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("run init migration: %w", err)
	}
	if err := runIdempotentMigrations(database); err != nil {
		_ = database.Close()
		return nil, fmt.Errorf("run incremental migrations: %w", err)
	}
	return database, nil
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
