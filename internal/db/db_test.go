package db_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"modl-go/internal/db"
)

func TestMigrationsBackupAndPersistedSecret(t *testing.T) {
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "modl.db")

	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	var migCount int
	if err := database.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&migCount); err != nil || migCount < 2 {
		t.Fatalf("expected >=2 migrations recorded, got %d err=%v", migCount, err)
	}

	ctx := context.Background()
	sec1 := db.EnsurePersistedSecret(ctx, database, "auth_code_hash_secret", "first-secret")
	sec2 := db.EnsurePersistedSecret(ctx, database, "auth_code_hash_secret", "second-secret")
	if sec1 != "first-secret" || sec2 != "first-secret" {
		t.Fatalf("expected persisted secret to remain stable across calls, got %q / %q", sec1, sec2)
	}

	// Insert expired session and verify CleanupExpired removes it
	now := time.Now().UnixMilli()
	_, err = database.Exec(`INSERT INTO sessions (id, public_id, server_id, email, created_at, expires_at) VALUES ('tok1', 'pub1', 'srv1', 'a@b.c', ?, ?)`, now-10000, now-1000)
	if err != nil {
		t.Fatalf("insert session: %v", err)
	}
	db.CleanupExpired(ctx, database, now)
	var remaining int
	_ = database.QueryRow(`SELECT COUNT(*) FROM sessions WHERE id = 'tok1'`).Scan(&remaining)
	if remaining != 0 {
		t.Fatalf("expected expired session pruned, found %d", remaining)
	}

	// Online VACUUM INTO backup
	backupPath := filepath.Join(tmp, "backups", "snap.db")
	if err := db.BackupTo(ctx, database, backupPath); err != nil {
		t.Fatalf("BackupTo failed: %v", err)
	}
	_ = database.Close()

	// Re-open backup and verify integrity + idempotent re-migration
	reopened, err := db.Open(backupPath)
	if err != nil {
		t.Fatalf("reopen backup db: %v", err)
	}
	defer reopened.Close()
	if got := db.EnsurePersistedSecret(ctx, reopened, "auth_code_hash_secret", "other"); got != "first-secret" {
		t.Fatalf("expected backup to preserve persisted secret, got %q", got)
	}
}
