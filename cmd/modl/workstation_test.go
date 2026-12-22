package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/textproto"
	"path/filepath"
	"strings"
	"testing"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	"modl-go/internal/config"

	"google.golang.org/protobuf/proto"
)

func TestWorkstationEndpointsAndSuperAdminWorkflows(t *testing.T) {
	tmpDir := t.TempDir()
	apiKey := "orbital-mc-key-999"
	cfg := &config.Config{
		Port:                   "0",
		DBPath:                 filepath.Join(tmpDir, "modl.db"),
		StorageDir:             filepath.Join(tmpDir, "storage"),
		ModlDomain:             "localhost",
		DevelopmentMode:        true,
		SingleTenant:           true,
		AuthCodeHashSecret:     "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		SessionCookieName:      "MODL_SESSION",
		SessionDurationSec:     3600,
		CORSAppDomains:         []string{"localhost"},
		CORSSystemOrigins:      []string{"http://localhost"},
		BootstrapServerName:    "OrbitalSMP",
		BootstrapDomain:        "localhost",
		BootstrapAdminEmail:    "owner@orbitalsmp.com",
		BootstrapAdminPassword: "OrbitalPassword123!",
		BootstrapAPIKey:        apiKey,
		RealtimeEnabled:        true,
	}

	handler, cleanup, err := buildServerHandler(cfg)
	if err != nil {
		t.Fatalf("buildServerHandler: %v", err)
	}
	defer cleanup()

	ts := httptest.NewServer(handler)
	defer ts.Close()

	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}

	jsonReq := func(method, path string, payload any) (int, map[string]any) {
		var body io.Reader
		if payload != nil {
			b, _ := json.Marshal(payload)
			body = bytes.NewReader(b)
		}
		req, _ := http.NewRequest(method, ts.URL+path, body)
		req.Header.Set("Origin", ts.URL)
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("%s %s failed: %v", method, path, err)
		}
		raw, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return resp.StatusCode, out
	}

	// 1. Password login works via BootstrapAdminPassword
	code, authOut := jsonReq(http.MethodPost, "/api/v1/panel/auth/login-password", map[string]any{
		"email":    "owner@orbitalsmp.com",
		"password": "OrbitalPassword123!",
	})
	if code != 200 || authOut["success"] != true {
		t.Fatalf("password login failed: code=%d body=%v", code, authOut)
	}

	// 2. Simulate Minecraft player login + chat/command logs + chat report
	suspectUUID := "550e8400-e29b-41d4-a716-446655440001"
	adminMCUUID := "550e8400-e29b-41d4-a716-446655440099"
	for _, pl := range []struct{ uuid, name string }{
		{suspectUUID, "GrieferX"},
		{adminMCUUID, "MahanYTT"},
	} {
		b, _ := proto.Marshal(&modlv1.PlayerLoginRequest{MinecraftUuid: pl.uuid, Username: pl.name})
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/v3/minecraft/players/login", bytes.NewReader(b))
		req.Header.Set("X-API-Key", apiKey)
		req.Header.Set("Content-Type", protoMime)
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode >= 300 {
			t.Fatalf("mc login failed: err=%v resp=%v", err, resp)
		}
		_ = resp.Body.Close()
	}

	// Submit chat logs via V1 MC endpoint
	chatPayload, _ := json.Marshal(map[string]any{
		"entries": []map[string]any{
			{"uuid": suspectUUID, "username": "GrieferX", "message": "join my server play.badserver.net right now!", "server": "survival", "timestamp": time.Now().UnixMilli()},
			{"uuid": adminMCUUID, "username": "MahanYTT", "message": "do not advertise here", "server": "survival", "timestamp": time.Now().UnixMilli() + 500},
		},
	})
	mcReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/minecraft/players/chat-log", bytes.NewReader(chatPayload))
	mcReq.Header.Set("X-API-Key", apiKey)
	mcReq.Header.Set("Content-Type", "application/json")
	mcResp, err := http.DefaultClient.Do(mcReq)
	if err != nil || mcResp.StatusCode != 200 {
		t.Fatalf("mc chat-log failed: err=%v", err)
	}
	_ = mcResp.Body.Close()

	// 3. Required Backend Fix: Assign Minecraft Player to Super Admin BEFORE any staff row existed manually
	code, assignOut := jsonReq(http.MethodPatch, "/api/v1/panel/staff/owner@orbitalsmp.com/minecraft-player", map[string]any{
		"minecraftUuid":     adminMCUUID,
		"minecraftUsername": "MahanYTT",
	})
	if code != 200 {
		t.Fatalf("assignMinecraftPlayer for super-admin failed: code=%d out=%v", code, assignOut)
	}

	// 4. Create a Chat Report via MC V1 endpoint — verify Auto-AI Verdict ran synchronously on creation!
	repPayload, _ := json.Marshal(map[string]any{
		"creatorUuid":        adminMCUUID,
		"creatorName":        "MahanYTT",
		"type":               "chat",
		"subject":            "Advertising in survival chat",
		"description":        "Advertising external server IP",
		"reportedPlayerUuid": suspectUUID,
		"reportedPlayerName": "GrieferX",
		"chatMessages": []string{
			"[12:00:01] GrieferX: join my server play.badserver.net right now!",
			"[12:00:03] MahanYTT: do not advertise here",
		},
	})
	tktReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/minecraft/tickets", bytes.NewReader(repPayload))
	tktReq.Header.Set("X-API-Key", apiKey)
	tktReq.Header.Set("Content-Type", "application/json")
	tktResp, err := http.DefaultClient.Do(tktReq)
	if err != nil || tktResp.StatusCode >= 300 {
		t.Fatalf("create mc chat report failed: err=%v", err)
	}
	var createdTkt map[string]any
	_ = json.NewDecoder(tktResp.Body).Decode(&createdTkt)
	_ = tktResp.Body.Close()
	tktData, _ := createdTkt["data"].(map[string]any)
	ticketID, _ := tktData["id"].(string)
	if ticketID == "" {
		ticketID, _ = createdTkt["ticketId"].(string)
	}
	if ticketID == "" {
		t.Fatalf("missing ticket id in %v", createdTkt)
	}

	// Verify Auto-AI verdict was populated immediately on report creation
	code, initTriage := jsonReq(http.MethodGet, "/api/v1/panel/tickets/triage?bucket=chat&status=open", nil)
	if code != 200 || int(initTriage["total"].(float64)) < 1 {
		t.Fatalf("GET initial ticket triage failed: code=%d body=%v", code, initTriage)
	}
	tktObj, _ := initTriage["tickets"].([]any)[0].(map[string]any)
	if tktObj == nil || tktObj["aiAnalysis"] == nil {
		t.Fatalf("expected auto-AI verdict on incoming report creation, got: %v", initTriage)
	}

	// Trigger on-demand AI verdict & batch AI scan
	code, aiOut := jsonReq(http.MethodPost, "/api/v1/panel/tickets/"+ticketID+"/ai-analyze", map[string]any{})
	if code != 200 || aiOut["success"] != true {
		t.Fatalf("ai-analyze failed: code=%d out=%v", code, aiOut)
	}
	code, batchAiOut := jsonReq(http.MethodPost, "/api/v1/panel/tickets/ai-analyze-batch", map[string]any{
		"ticketIds": []string{ticketID},
		"force":     true,
	})
	if code != 200 || batchAiOut["success"] != true {
		t.Fatalf("ai-analyze-batch failed: code=%d out=%v", code, batchAiOut)
	}

	// Bulk triage claim + priority
	code, bulkTriageOut := jsonReq(http.MethodPost, "/api/v1/panel/tickets/triage/bulk", map[string]any{
		"ticketIds": []string{ticketID},
		"action":    "claim",
	})
	if code != 200 || int(bulkTriageOut["updated"].(float64)) != 1 {
		t.Fatalf("bulk triage claim failed: code=%d out=%v", code, bulkTriageOut)
	}

	// Triage inbox endpoint returns smart counts & ticket
	code, triageOut := jsonReq(http.MethodGet, "/api/v1/panel/tickets/triage?bucket=chat&status=claimed", nil)
	if code != 200 || int(triageOut["total"].(float64)) < 1 {
		t.Fatalf("tickets triage failed: code=%d out=%v", code, triageOut)
	}

	// Apply recommended AI punishment in 1 click
	code, applyOut := jsonReq(http.MethodPost, "/api/v1/panel/settings/ai-apply-punishment/"+ticketID, map[string]any{})
	if code != 200 || applyOut["success"] != true {
		t.Fatalf("ai-apply-punishment failed: code=%d out=%v", code, applyOut)
	}

	if code, _ := jsonReq(http.MethodPost, "/api/v1/panel/settings/ai-apply-punishment/"+ticketID, map[string]any{}); code != 400 {
		t.Fatalf("expected duplicate verdict to be rejected, status %d", code)
	}
	code, closed := jsonReq(http.MethodGet, "/api/v1/panel/tickets/triage?status=closed&bucket=chat", nil)
	if code != 200 || closed["total"] != float64(1) {
		t.Fatalf("report not resolved: %v", closed)
	}

	// 5. Staff Evidence Upload + Localhost SSRF-safe Relative URL Proof Attachment + Bulk Ledger Pardon
	var mpBuf bytes.Buffer
	mpWriter := multipart.NewWriter(&mpBuf)
	_ = mpWriter.WriteField("uploadType", "evidence")
	partHeader := make(textproto.MIMEHeader)
	partHeader.Set("Content-Disposition", `form-data; name="file"; filename="xray_proof.png"`)
	partHeader.Set("Content-Type", "image/png")
	part, _ := mpWriter.CreatePart(partHeader)
	// Minimal valid 1x1 PNG header + bytes
	pngBytes := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
		0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
	}
	_, _ = part.Write(pngBytes)
	_ = mpWriter.Close()

	upReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/panel/media/staff-upload", &mpBuf)
	upReq.Header.Set("Origin", ts.URL)
	upReq.Header.Set("Content-Type", mpWriter.FormDataContentType())
	upResp, err := client.Do(upReq)
	if err != nil || upResp.StatusCode != 200 {
		t.Fatalf("staff-upload failed: err=%v resp=%v", err, upResp)
	}
	var upOut map[string]any
	_ = json.NewDecoder(upResp.Body).Decode(&upOut)
	_ = upResp.Body.Close()
	relURL, _ := upOut["relativeUrl"].(string)
	if !strings.HasPrefix(relURL, "/v1/public/media/file/") {
		t.Fatalf("expected relativeUrl starting with /v1/public/media/file/, got %q (%v)", relURL, upOut)
	}

	// Verify uploaded media file is publicly readable via relativeUrl
	mediaResp, err := client.Get(ts.URL + relURL)
	if err != nil || mediaResp.StatusCode != 200 {
		t.Fatalf("GET %s failed: err=%v resp=%v", relURL, err, mediaResp)
	}
	_ = mediaResp.Body.Close()

	// Inspect ledger to get created punishment ID, attach proof via relativeUrl, then bulk pardon
	c, ledgerOut := jsonReq(http.MethodGet, "/api/v1/panel/punishments/ledger", nil)
	if c != 200 || int(ledgerOut["total"].(float64)) < 1 {
		t.Fatalf("punishments ledger failed: code=%d body=%v", c, ledgerOut)
	}
	firstPunishment := ledgerOut["items"].([]any)[0].(map[string]any)
	punishID := firstPunishment["id"].(string)

	reviewURL := "/api/v1/panel/players/" + suspectUUID + "/review?typeOrdinal=" + fmt.Sprint(firstPunishment["typeOrdinal"])
	verifyPrior := func(want float64) {
		t.Helper()
		code, out := jsonReq(http.MethodGet, reviewURL, nil)
		preview, _ := out["preview"].(map[string]any)
		if code != 200 || preview["priorOffenses"] != want {
			t.Fatalf("prior offenses: got %v, want %v", preview, want)
		}
	}
	verifyPrior(1)
	if c, _ := jsonReq(http.MethodPost, "/api/v1/panel/punishments/ledger/bulk", map[string]any{"action": "invalid", "items": []map[string]any{{"playerUuid": suspectUUID, "punishmentId": punishID}}}); c != 400 {
		t.Fatal("unrecognized bulk action accepted")
	}
	verifyPrior(1)
	c, evOut := jsonReq(http.MethodPost, "/api/v1/panel/players/"+suspectUUID+"/punishments/"+punishID+"/evidence", map[string]any{
		"type": "screenshot",
		"text": "Survival chat screenshot",
		"url":  relURL,
	})
	if c != 200 {
		t.Fatalf("attach relativeUrl evidence failed: code=%d out=%v", c, evOut)
	}

	c, profile := jsonReq(http.MethodGet, "/api/v1/panel/players/"+suspectUUID, nil)
	stored, _ := json.Marshal(profile["punishments"])
	if c != 200 || !bytes.Contains(stored, []byte(relURL)) || !bytes.Contains(stored, []byte(ticketID)) {
		t.Fatal("missing proof or AI ticket link in history")
	}
	c, bulkPunishOut := jsonReq(http.MethodPost, "/api/v1/panel/punishments/ledger/bulk", map[string]any{
		"action": "pardon",
		"reason": "Appeal accepted during test",
		"items": []map[string]any{
			{"playerUuid": suspectUUID, "punishmentId": punishID},
		},
	})
	if c != 200 || int(bulkPunishOut["updated"].(float64)) != 1 {
		t.Fatalf("bulk ledger pardon failed: code=%d out=%v", c, bulkPunishOut)
	}

	verifyPrior(0)

	// 6. Verify Players Directory, Command Center, Spotlight, Logs Stream & Context
	c, pLogs := jsonReq(http.MethodGet, "/api/v1/panel/players/"+suspectUUID+"/logs", nil)
	if c != 200 || int(pLogs["count"].(float64)) < 1 {
		t.Fatalf("player scoped logs failed: code=%d body=%v", c, pLogs)
	}
	c, streamOut := jsonReq(http.MethodGet, "/api/v1/panel/logs/stream?kind=all&q=badserver", nil)
	if c != 200 || int(streamOut["count"].(float64)) < 1 {
		t.Fatalf("logs stream failed: code=%d body=%v", c, streamOut)
	}
	firstEntry := streamOut["entries"].([]any)[0].(map[string]any)
	logID := firstEntry["id"].(string)

	for _, ep := range []string{
		"/api/v1/panel/punishments/ledger",
		"/api/v1/panel/players/directory",
		"/api/v1/panel/dashboard/command-center?period=7d",
		"/api/v1/panel/dashboard/spotlight?q=Griefer",
		"/api/v1/panel/logs/context?kind=chat&id=" + logID + "&window=20",
		"/api/v1/panel/settings/punishment-types",
		"/api/v1/panel/settings/ai-punishment-types",
		"/api/v1/panel/analytics/overview",
	} {
		c, body := jsonReq(http.MethodGet, ep, nil)
		if c != 200 {
			t.Fatalf("GET %s failed: code=%d body=%v", ep, c, body)
		}
	}
}
