-- Version 2: Hardening constraints, system metadata, session public_id, and performance indexes

ALTER TABLE sessions ADD COLUMN public_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_sessions_server_public_id ON sessions(server_id, public_id);

CREATE TABLE IF NOT EXISTS system_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_codes_expires ON auth_codes(expires_at);
CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_invitations_expires ON invitations(expires_at);
CREATE INDEX IF NOT EXISTS idx_ticket_verif_expires ON ticket_verifications(expires_at);
CREATE INDEX IF NOT EXISTS idx_ticket_verif_token ON ticket_verifications(token);
CREATE INDEX IF NOT EXISTS idx_evidence_tokens_expires ON evidence_upload_tokens(expires_at);

CREATE INDEX IF NOT EXISTS idx_tickets_server_locked_created ON tickets(server_id, locked, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_server_hidden_updated ON tickets(server_id, hidden, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_reported_uuid ON tickets(server_id, reported_player_uuid);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_active_appeal
    ON tickets(server_id, punishment_id)
    WHERE type = 'appeal' AND punishment_id != '' AND appeal_workflow_status NOT IN ('approved', 'rejected');

CREATE INDEX IF NOT EXISTS idx_punishments_server_updated ON punishments(server_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_punishments_server_type ON punishments(server_id, punishment_type_id);
CREATE INDEX IF NOT EXISTS idx_punishments_ip_ban ON punishments(server_id, ip_ban, ip_address);

CREATE INDEX IF NOT EXISTS idx_kb_categories_server ON knowledgebase_categories(server_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_kb_articles_server_cat ON knowledgebase_articles(server_id, category_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_metric_snapshots_server_date ON metric_snapshots(server_id, date_ms DESC);
CREATE INDEX IF NOT EXISTS idx_server_instance_snapshots_server_date ON server_instance_snapshots(server_id, date_ms DESC);
CREATE INDEX IF NOT EXISTS idx_storage_files_category ON storage_files(server_id, category);

CREATE INDEX IF NOT EXISTS idx_servers_domain_lower ON servers(LOWER(custom_domain));
CREATE UNIQUE INDEX IF NOT EXISTS idx_servers_override_unique
    ON servers(LOWER(custom_domain_override))
    WHERE custom_domain_override != '';
CREATE INDEX IF NOT EXISTS idx_staff_server_email_lower ON staff(server_id, LOWER(email));
CREATE INDEX IF NOT EXISTS idx_staff_2fa_token ON staff(server_id, two_factor_token);
