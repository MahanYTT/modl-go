package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestSecurityHardeningRegressions(t *testing.T) {
	tmpDir := t.TempDir()
	smtpSrv := startTestSMTPServer(t)
	apiKey := "sec-regression-api-key-777"
	cfg := newProdTestConfig(tmpDir, smtpSrv, apiKey)
	cfg.RateLimitEnabled = false

	handler, cleanup, err := buildServerHandler(cfg)
	if err != nil {
		t.Fatalf("buildServerHandler: %v", err)
	}
	defer cleanup()

	ts := httptest.NewServer(handler)
	defer ts.Close()

	ownerJar, _ := cookiejar.New(nil)
	ownerClient := &http.Client{Jar: ownerJar, Timeout: 10 * time.Second}
	anonClient := &http.Client{Timeout: 10 * time.Second}

	// 1. Stub endpoints MUST require authentication (F-10)
	for _, path := range []string{
		"/api/v1/panel/billing/status",
		"/api/v1/panel/replays",
		"/api/v1/panel/settings/ai-punishment-types",
	} {
		resp, _ := mustJSONRequest(t, anonClient, http.MethodGet, ts.URL+path, nil, nil)
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401 on unauthenticated %s, got %d", path, resp.StatusCode)
		}
	}

	// 2. Unknown API route returns JSON 404, NOT SPA HTML
	resp, raw := mustJSONRequest(t, anonClient, http.MethodGet, ts.URL+"/api/v1/does-not-exist", nil, nil)
	if resp.StatusCode != http.StatusNotFound || strings.Contains(string(raw), "<html") {
		t.Fatalf("expected JSON 404 on unknown API route, got %d: %s", resp.StatusCode, string(raw))
	}

	// 3. CSWSH blocked on WebSocket upgrade from disallowed origin (F-08)
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/v1/realtime/ws"
	badHeaders := http.Header{}
	badHeaders.Set("Origin", "https://evil.attacker.example")
	if conn, wsResp, err := websocket.DefaultDialer.Dial(wsURL, badHeaders); err == nil {
		_ = conn.Close()
		t.Fatalf("expected WebSocket upgrade from disallowed origin to be rejected")
	} else if wsResp != nil && wsResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on CSWSH origin, got %d", wsResp.StatusCode)
	}

	// 4. WebAuthn login/options must NOT leak user enumeration & must include hasPasskeys:false (F-05)
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/api/v1/panel/auth/webauthn/login/options",
		map[string]string{"email": "nonexistent@example.com"}, map[string]string{"Origin": ts.URL})
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"hasPasskeys":false`) {
		t.Fatalf("expected 200 {hasPasskeys:false}, got %d: %s", resp.StatusCode, string(raw))
	}

	// 5. Public registration blocked when single-tenant server already exists (F-10)
	resp, _ = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/api/v1/public/registration", map[string]string{
		"email":        "attacker@evil.com",
		"serverName":   "Hijack",
		"customDomain": "hijacknet",
	}, nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on public registration in single-tenant mode, got %d", resp.StatusCode)
	}

	// 6. Presigned PUT Content-Type override XSS blocked (F-01)
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/api/v1/public/media/presign", map[string]any{
		"uploadType":  "ticket",
		"fileName":    "proof.png",
		"contentType": "image/png",
		"fileSize":    64,
		"entityId":    "new",
	}, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("presign failed %d: %s", resp.StatusCode, string(raw))
	}
	var presign struct {
		PresignedURL string `json:"presignedUrl"`
		Key          string `json:"key"`
	}
	_ = json.Unmarshal(raw, &presign)
	putReq, _ := http.NewRequest(http.MethodPut, presign.PresignedURL, strings.NewReader("<html><script>alert(1)</script></html>"))
	putReq.Header.Set("Content-Type", "text/html")
	putResp, err := anonClient.Do(putReq)
	if err != nil {
		t.Fatalf("presigned PUT request error: %v", err)
	}
	_ = putResp.Body.Close()
	if putResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 when PUT overrides Content-Type to text/html, got %d", putResp.StatusCode)
	}

	// Even with matching Content-Type header, HTML payload must be rejected by magic-byte sniffing
	putReq2, _ := http.NewRequest(http.MethodPut, presign.PresignedURL, strings.NewReader("<!DOCTYPE html><html><script>alert(1)</script></html>"))
	putReq2.Header.Set("Content-Type", "image/png")
	putResp2, err := anonClient.Do(putReq2)
	if err != nil {
		t.Fatalf("presigned PUT sniff request error: %v", err)
	}
	_ = putResp2.Body.Close()
	if putResp2.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when HTML payload masquerades as image/png, got %d", putResp2.StatusCode)
	}

	// Login as Super Admin
	loginViaRealSMTP(t, ownerClient, ts.URL, smtpSrv, cfg.BootstrapAdminEmail)
	originHdr := map[string]string{"Origin": ts.URL}

	// 7. Webhook SSRF blocked (F-11)
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodPatch, ts.URL+"/api/v1/panel/settings/webhooks", map[string]any{
		"discordWebhookUrl": "http://169.254.169.254/latest/meta-data/",
		"enabled":           true,
	}, originHdr)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on SSRF webhook URL, got %d: %s", resp.StatusCode, string(raw))
	}

	// 8. Icon upload rejects SVG/HTML (F-01)
	var mpBuf bytes.Buffer
	mw := multipart.NewWriter(&mpBuf)
	fw, _ := mw.CreateFormFile("icon", "evil.svg")
	_, _ = io.WriteString(fw, `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
	_ = mw.Close()
	iconReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/panel/settings/upload-icon", &mpBuf)
	iconReq.Header.Set("Content-Type", mw.FormDataContentType())
	iconReq.Header.Set("Origin", ts.URL)
	iconResp, err := ownerClient.Do(iconReq)
	if err != nil {
		t.Fatalf("icon upload err: %v", err)
	}
	_ = iconResp.Body.Close()
	if iconResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on SVG icon upload, got %d", iconResp.StatusCode)
	}

	// 9. Wildcard "*" stripped from role permissions & punishment.apply.* exposed (F-04, F-07)
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodGet, ts.URL+"/api/v1/panel/roles/permissions", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), "punishment.apply.") {
		t.Fatalf("expected punishment.apply.* permissions in catalog, got %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodPost, ts.URL+"/api/v1/panel/roles", map[string]any{
		"name":        "BadRole",
		"description": "Attempt wildcard",
		"permissions": []string{"*", "admin", "punishment.view"},
	}, originHdr)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create role failed %d: %s", resp.StatusCode, string(raw))
	}
	if strings.Contains(string(raw), `"*"`) || strings.Contains(string(raw), `"admin"`) {
		t.Fatalf("wildcard/prefix permissions must be stripped, got: %s", string(raw))
	}

	// 10. Staff 2FA pending_delivery is NOT prematurely delivered before verification (F-02)
	mcUUID := "11112222-3333-4444-5555-666677778888"
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodPost, ts.URL+"/api/v1/panel/staff", map[string]any{
		"email":    "mod2fa@panel.example.com",
		"username": "Mod2FA",
		"role":     "Moderator",
	}, originHdr)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create staff failed %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodPatch, ts.URL+"/api/v1/panel/staff/mod2fa@panel.example.com/minecraft-player", map[string]any{
		"minecraftUuid":     mcUUID,
		"minecraftUsername": "Mod2FA",
	}, originHdr)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("assign mc player failed %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/v1/minecraft/staff/2fa/generate", map[string]any{
		"minecraftUuid": mcUUID,
		"ip":            "203.0.113.10",
	}, map[string]string{"X-API-Key": apiKey})
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), "/verify/") {
		t.Fatalf("expected /verify/ URL from 2fa generate, got %d: %s", resp.StatusCode, string(raw))
	}
	var gen2fa struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(raw, &gen2fa)

	// Sync before verification MUST NOT include this staff UUID in staff2faVerifications
	type syncResp struct {
		Data struct {
			Staff2faVerifications []struct {
				MinecraftUUID string `json:"minecraftUuid"`
				IP            string `json:"ip"`
			} `json:"staff2faVerifications"`
		} `json:"data"`
	}
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/v2/minecraft/players/sync", map[string]any{
		"lastSyncTimestamp": "",
		"onlinePlayers":     []any{},
		"serverName":        "lobby-1",
	}, map[string]string{"X-API-Key": apiKey})
	var srBefore syncResp
	_ = json.Unmarshal(raw, &srBefore)
	if len(srBefore.Data.Staff2faVerifications) != 0 {
		t.Fatalf("CRITICAL: unverified 2FA staff UUID was delivered in sync before verification: %+v", srBefore.Data.Staff2faVerifications)
	}

	// Verify 2FA token -> next sync MUST deliver it once with the verified IP
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/api/v1/public/staff/2fa/verify/"+gen2fa.Token, nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("verify 2fa failed %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, anonClient, http.MethodPost, ts.URL+"/v2/minecraft/players/sync", map[string]any{
		"lastSyncTimestamp": "",
		"onlinePlayers":     []any{},
		"serverName":        "lobby-1",
	}, map[string]string{"X-API-Key": apiKey})
	var srAfter syncResp
	_ = json.Unmarshal(raw, &srAfter)
	if len(srAfter.Data.Staff2faVerifications) != 1 || srAfter.Data.Staff2faVerifications[0].MinecraftUUID != mcUUID || srAfter.Data.Staff2faVerifications[0].IP != "203.0.113.10" {
		t.Fatalf("expected verified 2FA staff UUID with ip=203.0.113.10 in sync response, got: %s", string(raw))
	}

	// 11. Deleted staff session immediately rejected (F-09)
	modJar, _ := cookiejar.New(nil)
	modClient := &http.Client{Jar: modJar, Timeout: 10 * time.Second}
	loginViaRealSMTP(t, modClient, ts.URL, smtpSrv, "mod2fa@panel.example.com")
	resp, _ = mustJSONRequest(t, modClient, http.MethodGet, ts.URL+"/api/v1/panel/auth/me", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected mod /me 200, got %d", resp.StatusCode)
	}
	resp, _ = mustJSONRequest(t, ownerClient, http.MethodDelete, ts.URL+"/api/v1/panel/staff/mod2fa@panel.example.com", nil, originHdr)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete staff failed %d", resp.StatusCode)
	}
	resp, _ = mustJSONRequest(t, modClient, http.MethodGet, ts.URL+"/api/v1/panel/auth/me", nil, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected deleted staff session rejected (401), got %d", resp.StatusCode)
	}

	// 12. SuperAdmin operational endpoints: system-info, backup, and panel appeals list
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodGet, ts.URL+"/api/v1/panel/admin/system-info", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), "dbSizeBytes") {
		t.Fatalf("system-info failed %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodPost, ts.URL+"/api/v1/panel/admin/backup", nil, originHdr)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"success":true`) {
		t.Fatalf("backup endpoint failed %d: %s", resp.StatusCode, string(raw))
	}
	resp, raw = mustJSONRequest(t, ownerClient, http.MethodGet, ts.URL+"/api/v1/panel/appeals", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /v1/panel/appeals failed %d: %s", resp.StatusCode, string(raw))
	}

	// 13. Security headers check (Referrer-Policy, Permissions-Policy)
	resp, _ = mustJSONRequest(t, anonClient, http.MethodGet, ts.URL+"/v1/health", nil, nil)
	if resp.Header.Get("Referrer-Policy") == "" || resp.Header.Get("Permissions-Policy") == "" {
		t.Fatalf("missing hardened security headers on /v1/health")
	}
}
