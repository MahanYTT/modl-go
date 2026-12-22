package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	modlv3 "modl-go/gen/modlv3/v1"
	"modl-go/internal/config"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/gorilla/websocket"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

func newV3TestEnv(t *testing.T) (*httptest.Server, string, *http.Client, func()) {
	t.Helper()
	tmpDir := t.TempDir()
	apiKey := "v3-test-api-key-999"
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
		BootstrapAdminEmail:    "owner@orbitalsmp.net",
		BootstrapAdminPassword: "SuperSecretPassword123!",
		BootstrapAPIKey:        apiKey,
		RealtimeEnabled:        true,
	}
	handler, cleanup, err := buildServerHandler(cfg)
	if err != nil {
		t.Fatalf("buildServerHandler: %v", err)
	}
	ts := httptest.NewServer(handler)
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}
	return ts, apiKey, client, func() {
		ts.Close()
		cleanup()
	}
}

func doV3Proto(t *testing.T, client *http.Client, method, targetURL, apiKey, pluginVer string, reqMsg, respMsg proto.Message) int {
	t.Helper()
	var body io.Reader
	if reqMsg != nil {
		b, err := proto.Marshal(reqMsg)
		if err != nil {
			t.Fatalf("marshal %T: %v", reqMsg, err)
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, targetURL, body)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if apiKey != "" {
		req.Header.Set("X-API-Key", apiKey)
	} else if u, perr := url.Parse(targetURL); perr == nil && method != http.MethodGet {
		req.Header.Set("Origin", u.Scheme+"://"+u.Host)
	}
	if pluginVer != "" {
		req.Header.Set(httpx.HeaderPluginVersion, pluginVer)
	}
	if reqMsg != nil {
		req.Header.Set("Content-Type", protoMime)
	}
	req.Header.Set("Accept", protoMime)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, targetURL, err)
	}
	raw, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if respMsg != nil && resp.StatusCode >= 200 && resp.StatusCode < 300 && len(raw) > 0 {
		if strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "json") {
			if err := (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(raw, respMsg); err != nil {
				t.Fatalf("unmarshal json %T from %s %s (status=%d): %v body=%s", respMsg, method, targetURL, resp.StatusCode, err, string(raw))
			}
		} else if err := proto.Unmarshal(raw, respMsg); err != nil {
			t.Fatalf("unmarshal %T from %s %s (status=%d): %v", respMsg, method, targetURL, resp.StatusCode, err)
		}
	}
	return resp.StatusCode
}

func TestModlV3ProtocolAndV2Compat(t *testing.T) {
	ts, apiKey, client, done := newV3TestEnv(t)
	defer done()

	const v3Ver = httpx.ModlServerVersion

	// 1. Compatibility probe: 401 without key, 409 on version mismatch, 204 on match
	reqNoKey, _ := http.NewRequest(http.MethodGet, ts.URL+"/v2/minecraft/compatibility", nil)
	reqNoKey.Header.Set(httpx.HeaderPluginVersion, "3.9.9")
	respNoKey, err := client.Do(reqNoKey)
	if err != nil {
		t.Fatalf("compat no key: %v", err)
	}
	_ = respNoKey.Body.Close()
	if respNoKey.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without API key, got %d", respNoKey.StatusCode)
	}

	reqBadVer, _ := http.NewRequest(http.MethodGet, ts.URL+"/v2/minecraft/compatibility", nil)
	reqBadVer.Header.Set("X-API-Key", apiKey)
	reqBadVer.Header.Set(httpx.HeaderPluginVersion, "3.9.9-rc.9")
	respBadVer, err := client.Do(reqBadVer)
	if err != nil {
		t.Fatalf("compat mismatch: %v", err)
	}
	_ = respBadVer.Body.Close()
	if respBadVer.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 on mismatched v3 plugin, got %d", respBadVer.StatusCode)
	}
	if got := respBadVer.Header.Get(httpx.HeaderServerVersion); got != v3Ver {
		t.Fatalf("expected X-Modl-Server-Version=%s, got %q", v3Ver, got)
	}

	reqGoodVer, _ := http.NewRequest(http.MethodGet, ts.URL+"/v2/minecraft/compatibility", nil)
	reqGoodVer.Header.Set("X-API-Key", apiKey)
	reqGoodVer.Header.Set(httpx.HeaderPluginVersion, v3Ver)
	respGoodVer, err := client.Do(reqGoodVer)
	if err != nil {
		t.Fatalf("compat ok: %v", err)
	}
	_ = respGoodVer.Body.Close()
	if respGoodVer.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204 on compatible v3 plugin, got %d", respGoodVer.StatusCode)
	}

	// 2. Startup endpoint: v3 payload vs legacy v2.3.2 payload
	postStartup := func(ver string) map[string]any {
		payload, _ := json.Marshal(map[string]any{
			"serverVersion": "1.21.11-Paper",
			"platformType":  "PAPER",
			"pluginVersion": ver,
			"maxPlayers":    100,
			"serverName":    "OrbitalSMP",
		})
		req, _ := http.NewRequest(http.MethodPost, ts.URL+"/v2/minecraft/startup", bytes.NewReader(payload))
		req.Header.Set("X-API-Key", apiKey)
		req.Header.Set("Content-Type", "application/json")
		if strings.HasPrefix(ver, "3.") {
			req.Header.Set(httpx.HeaderPluginVersion, ver)
		}
		resp, err := client.Do(req)
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("startup(%s) failed: err=%v status=%v", ver, err, resp)
		}
		defer resp.Body.Close()
		var out map[string]any
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode startup(%s): %v", ver, err)
		}
		return out
	}

	stV3 := postStartup(v3Ver)
	if stV3["modlVersion"] != v3Ver || stV3["networkHub"] != true {
		t.Fatalf("unexpected v3 startup payload: %#v", stV3)
	}
	if _, hasRTURL := stV3["realtimeUrl"]; hasRTURL {
		t.Fatalf("v3 startup should omit realtimeUrl, got %v", stV3["realtimeUrl"])
	}
	topicsJSON, _ := json.Marshal(stV3["realtimeTopics"])
	if !strings.Contains(string(topicsJSON), "TOPIC_MINECRAFT_FEATURE_SETTINGS") {
		t.Fatalf("v3 startup missing TOPIC_MINECRAFT_FEATURE_SETTINGS: %s", string(topicsJSON))
	}
	if strings.Contains(string(topicsJSON), "TOPIC_MINECRAFT_MIGRATION_TASKS") {
		t.Fatalf("v3 startup must not advertise retired TOPIC_MINECRAFT_MIGRATION_TASKS: %s", string(topicsJSON))
	}

	stV2 := postStartup("2.3.2")
	if rt, _ := stV2["realtimeUrl"].(string); !strings.Contains(rt, "/v1/realtime/ws") {
		t.Fatalf("v2.3.2 startup must retain realtimeUrl, got %#v", stV2)
	}

	// 3. Split login-check (read-only for unknown clean player) -> join -> disconnect
	p1UUID := "11111111-1111-4111-8111-111111111111"
	ip1 := "198.51.100.10"
	srvName := "OrbitalSMP"
	var checkResp modlv3.PlayerLoginCheckResponse
	code := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/login-check", apiKey, v3Ver, &modlv3.PlayerLoginRequest{
		MinecraftUuid: p1UUID,
		Username:      "CleanPlayer",
		IpAddress:     &ip1,
		ServerName:    &srvName,
	}, &checkResp)
	if code != 200 || len(checkResp.ActivePunishments) != 0 {
		t.Fatalf("expected clean login-check 200 with 0 active punishments, got code=%d resp=%v", code, &checkResp)
	}
	// Verify login-check did NOT materialize CleanPlayer in DB yet!
	if got := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/players/"+p1UUID, apiKey, v3Ver, nil, nil); got != 404 {
		t.Fatalf("expected CleanPlayer not yet created after read-only login-check, got %d", got)
	}

	var joinResp modlv3.PlayerJoinResponse
	code = doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/join", apiKey, v3Ver, &modlv3.PlayerLoginRequest{
		MinecraftUuid: p1UUID,
		Username:      "CleanPlayer",
		IpAddress:     &ip1,
		ServerName:    &srvName,
	}, &joinResp)
	if (code != 200 && code != 201) || joinResp.SessionStartedAt == nil || *joinResp.SessionStartedAt <= 0 {
		t.Fatalf("expected join 200/201 with session_started_at, got code=%d resp=%v", code, &joinResp)
	}

	// Cursor-paginated online players
	p2UUID := "22222222-2222-4222-8222-222222222222"
	var join2 modlv3.PlayerJoinResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/join", apiKey, v3Ver, &modlv3.PlayerLoginRequest{
		MinecraftUuid: p2UUID,
		Username:      "SecondPlayer",
		IpAddress:     &ip1,
		ServerName:    &srvName,
	}, &join2); c != 200 && c != 201 {
		t.Fatalf("join p2 failed: %d", c)
	}
	var onlinePage1 modlv3.OnlinePlayersResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/players/online?limit=1", apiKey, v3Ver, nil, &onlinePage1); c != 200 || len(onlinePage1.Players) != 1 || onlinePage1.NextCursor == nil {
		t.Fatalf("expected paginated online page 1 with next_cursor, got code=%d players=%d cursor=%v", c, len(onlinePage1.Players), onlinePage1.NextCursor)
	}
	var onlinePage2 modlv3.OnlinePlayersResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/players/online?limit=1&cursor="+url.QueryEscape(*onlinePage1.NextCursor), apiKey, v3Ver, nil, &onlinePage2); c != 200 || len(onlinePage2.Players) != 1 {
		t.Fatalf("expected paginated online page 2, got code=%d players=%d", c, len(onlinePage2.Players))
	}

	// Disconnect with v3 session_started_at
	started := time.Now().Add(-2 * time.Minute).UnixMilli()
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/disconnect", apiKey, v3Ver, &modlv3.PlayerDisconnectRequest{
		MinecraftUuid:    p2UUID,
		SessionStartedAt: &started,
	}, nil); c != 200 {
		t.Fatalf("v3 disconnect failed: %d", c)
	}

	// 4. Create silent punishment (with altBlocking) & inspect v3 PunishmentDetailEntry numeric fields + Standing + Alt login-check
	sev := "regular"
	dur := int64(24 * 60 * 60 * 1000)
	dataStruct, _ := structpb.NewStruct(map[string]any{"silent": true, "altBlocking": true})
	var punCreate modlv3.PunishmentCreateResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/punishments/dynamic", apiKey, v3Ver, &modlv3.CreatePunishmentRequest{
		TargetUuid:  p1UUID,
		TypeOrdinal: 2, // Manual Ban
		Severity:    &sev,
		Duration:    &dur,
		Data:        dataStruct,
		Console:     true,
	}, &punCreate); c != 200 || punCreate.PunishmentId == "" {
		t.Fatalf("create punishment failed: code=%d resp=%v", c, &punCreate)
	}
	punID := punCreate.PunishmentId

	// Acknowledge punishment so it's active
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/punishments/acknowledge", apiKey, v3Ver, &modlv3.PunishmentAcknowledgeRequest{
		PunishmentId: punID,
		PlayerUuid:   p1UUID,
		Success:      true,
	}, nil); c != 200 {
		t.Fatalf("ack punishment failed: %d", c)
	}

	// v3 PunishmentDetailResponse has numeric issued_at / started_at / active / expires_at
	var detailV3 modlv3.PunishmentDetailResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/punishments/"+punID, apiKey, v3Ver, nil, &detailV3); c != 200 || detailV3.Punishment == nil {
		t.Fatalf("get punishment detail v3 failed: %d", c)
	}
	if detailV3.Punishment.IssuedAt <= 0 || detailV3.Punishment.StartedAt == nil || !detailV3.Punishment.Active || detailV3.Punishment.ExpiresAt == nil {
		t.Fatalf("expected numeric v3 punishment timestamps + active=true, got %+v", detailV3.Punishment)
	}
	// Legacy v2 client (no v3 header) still receives string issued/started
	var detailV2 modlv1.PunishmentDetailResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/punishments/"+punID, apiKey, "", nil, &detailV2); c != 200 || detailV2.Punishment == nil || detailV2.Punishment.Issued == "" {
		t.Fatalf("expected legacy v2 punishment detail string issued, got code=%d resp=%+v", c, &detailV2)
	}

	// Alt account on same IP hits login-check -> refused by alt-blocking ban!
	p3AltUUID := "33333333-3333-4333-8333-333333333333"
	var altCheck modlv3.PlayerLoginCheckResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/login-check", apiKey, v3Ver, &modlv3.PlayerLoginRequest{
		MinecraftUuid: p3AltUUID,
		Username:      "AltAccount",
		IpAddress:     &ip1,
		ServerName:    &srvName,
	}, &altCheck); c != 200 || len(altCheck.ActivePunishments) == 0 {
		t.Fatalf("expected alt login-check to return active linked ban, got code=%d resp=%+v", c, &altCheck)
	}
	if !altCheck.ActivePunishments[0].Started {
		t.Fatalf("expected refusing ban on login-check to be started=true")
	}

	// Standing endpoint (/v1/minecraft/players/{uuid}/standing)
	reqStand, _ := http.NewRequest(http.MethodGet, ts.URL+"/v1/minecraft/players/"+p1UUID+"/standing", nil)
	reqStand.Header.Set("X-API-Key", apiKey)
	reqStand.Header.Set(httpx.HeaderPluginVersion, v3Ver)
	respStand, err := client.Do(reqStand)
	if err != nil || respStand.StatusCode != 200 {
		t.Fatalf("standing failed: err=%v status=%v", err, respStand)
	}
	var standing struct {
		SocialStatus   string `json:"socialStatus"`
		GameplayStatus string `json:"gameplayStatus"`
		Punishments    []struct {
			ID    string `json:"id"`
			State string `json:"state"`
		} `json:"punishments"`
	}
	_ = json.NewDecoder(respStand.Body).Decode(&standing)
	_ = respStand.Body.Close()
	if standing.SocialStatus == "" || len(standing.Punishments) == 0 || standing.Punishments[0].State != "ACTIVE" {
		t.Fatalf("unexpected standing response: %+v", standing)
	}

	// 5. Player Warning Note (kind = WARNING, console = true)
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/"+p1UUID+"/notes", apiKey, v3Ver, &modlv3.CreatePlayerNoteRequest{
		Text:    "Suspicious movement packet burst",
		Console: true,
		Kind:    modlv3.PlayerNoteKind_PLAYER_NOTE_KIND_WARNING,
	}, nil); c != 200 {
		t.Fatalf("create v3 warning note failed: %d", c)
	}
	var notesResp modlv3.PaginatedNotesResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/players/"+p1UUID+"/notes", apiKey, v3Ver, nil, &notesResp); c != 200 || len(notesResp.Notes) != 1 {
		t.Fatalf("get notes failed: code=%d len=%d", c, len(notesResp.Notes))
	}
	if notesResp.Notes[0].Kind != modlv3.PlayerNoteKind_PLAYER_NOTE_KIND_WARNING || notesResp.Notes[0].IssuerName != "Console" {
		t.Fatalf("expected WARNING note from Console, got %+v", notesResp.Notes[0])
	}

	// 6. Roles catalog + PUT delta permissions
	var rolesResp modlv3.MinecraftRoleListResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/roles", apiKey, v3Ver, nil, &rolesResp); c != 200 || len(rolesResp.Roles) == 0 || len(rolesResp.PermissionCatalog) == 0 {
		t.Fatalf("expected roles + permission_catalog, got code=%d roles=%d cat=%d", c, len(rolesResp.Roles), len(rolesResp.PermissionCatalog))
	}
	targetRoleID := rolesResp.Roles[len(rolesResp.Roles)-1].Id // Helper
	if c := doV3Proto(t, client, http.MethodPut, ts.URL+"/v3/minecraft/roles/"+targetRoleID+"/permissions", apiKey, v3Ver, &modlv3.UpdateRolePermissionsRequest{
		Console: true,
		Grant:   []string{"player.warn", "admin.audit.rollback"}, // rollback is super-admin-only and must be filtered!
		Revoke:  []string{"ticket.reply.all"},
	}, nil); c != 200 {
		t.Fatalf("PUT role delta permissions failed: %d", c)
	}
	var rolesAfter modlv3.MinecraftRoleListResponse
	_ = doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/roles", apiKey, v3Ver, nil, &rolesAfter)
	var updatedPerms []string
	for _, rl := range rolesAfter.Roles {
		if rl.Id == targetRoleID {
			updatedPerms = rl.Permissions
		}
	}
	permBlob := strings.Join(updatedPerms, ",")
	if !strings.Contains(permBlob, "player.warn") || strings.Contains(permBlob, "ticket.reply.all") || strings.Contains(permBlob, "admin.audit.rollback") {
		t.Fatalf("unexpected delta permissions result: %v", updatedPerms)
	}

	// 7. Automated Anticheat Ticket (no creator_uuid, automated_source = "Vulcan")
	autoSrc := "Vulcan"
	subj := "Auto-flagged for KillAura"
	desc := "VL 12 on KillAura (Type A)"
	var ticketResp modlv3.MinecraftCreateTicketResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/tickets", apiKey, v3Ver, &modlv3.MinecraftCreateTicketRequest{
		Type:               "player",
		Subject:            &subj,
		Description:        &desc,
		ReportedPlayerUuid: &p1UUID,
		AutomatedSource:    &autoSrc,
	}, &ticketResp); c != 200 || !ticketResp.Success || ticketResp.TicketId == "" || ticketResp.GetPublicUrl() == "" {
		t.Fatalf("automated anticheat ticket failed: code=%d resp=%+v", c, &ticketResp)
	}

	// 8. GET /v3/minecraft/status & GET /v1/minecraft/status & Sync v3 panel_url
	var statusResp modlv3.StatusReportResponse
	if c := doV3Proto(t, client, http.MethodGet, ts.URL+"/v3/minecraft/status", apiKey, v3Ver, nil, &statusResp); c != 200 || len(statusResp.Entries) == 0 || !strings.Contains(statusResp.Report, v3Ver) {
		t.Fatalf("GET /v3/minecraft/status failed: code=%d resp=%+v", c, &statusResp)
	}
	var syncResp modlv3.SyncResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/v3/minecraft/players/sync", apiKey, v3Ver, &modlv3.SyncRequest{
		LastSyncTimestamp: time.Now().Add(-time.Minute).UTC().Format(time.RFC3339Nano),
		OnlinePlayers: []*modlv3.SyncOnlinePlayer{
			{Uuid: p1UUID, Username: "CleanPlayer", IpAddress: ip1},
		},
	}, &syncResp); c != 200 || syncResp.Data == nil || syncResp.Data.GetPanelUrl() == "" {
		t.Fatalf("v3 sync missing panel_url: code=%d resp=%+v", c, &syncResp)
	}

	// 9. Account linking (/modl link) + Login link (/modl panel) + Password Login
	pwBody, _ := json.Marshal(map[string]string{
		"email":    "owner@orbitalsmp.net",
		"password": "SuperSecretPassword123!",
	})
	respLogin, err := client.Post(ts.URL+"/api/v1/panel/auth/login-password", "application/json", bytes.NewReader(pwBody))
	if err != nil || respLogin.StatusCode != 200 {
		t.Fatalf("panel login-password failed: err=%v status=%v", err, respLogin)
	}
	_ = respLogin.Body.Close()

	var linkCodeResp modlv3.PanelMinecraftLinkCodeResponse
	if c := doV3Proto(t, client, http.MethodPost, ts.URL+"/api/v1/panel/account/minecraft-link", "", "", nil, &linkCodeResp); c != 200 || len(linkCodeResp.Code) != 6 {
		t.Fatalf("create minecraft-link code failed: code=%d resp=%+v", c, &linkCodeResp)
	}

	// Redeem code from MC plugin (/v1/minecraft/panel/link-account) — MC plugin has no browser cookies
	mcClient := &http.Client{Timeout: 10 * time.Second}
	mcLinkPayload, _ := json.Marshal(map[string]string{
		"minecraftUuid":     p1UUID,
		"minecraftUsername": "CleanPlayer",
		"code":              linkCodeResp.Code,
	})
	reqMcLink, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/minecraft/panel/link-account", bytes.NewReader(mcLinkPayload))
	reqMcLink.Header.Set("X-API-Key", apiKey)
	reqMcLink.Header.Set("Content-Type", "application/json")
	respMcLink, err := mcClient.Do(reqMcLink)
	if err != nil || respMcLink.StatusCode != 200 {
		t.Fatalf("mc link-account failed: err=%v status=%v", err, respMcLink)
	}
	_ = respMcLink.Body.Close()

	// Request login link from MC plugin (/v1/minecraft/panel/login-link) while CleanPlayer is online
	mcLoginPayload, _ := json.Marshal(map[string]string{"minecraftUuid": p1UUID})
	reqMcLogin, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/minecraft/panel/login-link", bytes.NewReader(mcLoginPayload))
	reqMcLogin.Header.Set("X-API-Key", apiKey)
	reqMcLogin.Header.Set("Content-Type", "application/json")
	respMcLogin, err := mcClient.Do(reqMcLogin)
	if err != nil || respMcLogin.StatusCode != 200 {
		t.Fatalf("mc login-link failed: err=%v status=%v", err, respMcLogin)
	}
	var loginLinkOut struct {
		URL              string `json:"url"`
		ExpiresInSeconds int64  `json:"expiresInSeconds"`
	}
	_ = json.NewDecoder(respMcLogin.Body).Decode(&loginLinkOut)
	_ = respMcLogin.Body.Close()
	parsedLink, err := url.Parse(loginLinkOut.URL)
	if err != nil || parsedLink.Query().Get("token") == "" {
		t.Fatalf("expected valid /auth/link?token=..., got %q", loginLinkOut.URL)
	}

	// Fresh browser client consumes token via POST /api/v1/panel/auth/link
	freshJar, _ := cookiejar.New(nil)
	freshClient := &http.Client{Jar: freshJar, Timeout: 10 * time.Second}
	var authResp modlv3.PanelAuthResponse
	if c := doV3Proto(t, freshClient, http.MethodPost, ts.URL+"/api/v1/panel/auth/link", "", "", &modlv3.PanelConsumeLoginLinkRequest{
		Token: parsedLink.Query().Get("token"),
	}, &authResp); c != 200 || !authResp.Success {
		t.Fatalf("consume login link failed: code=%d resp=%+v", c, &authResp)
	}
	// Verify authenticated session works on /api/v1/panel/auth/me
	respMe, err := freshClient.Get(ts.URL + "/api/v1/panel/auth/me")
	if err != nil || respMe.StatusCode != 200 {
		t.Fatalf("expected authenticated /me after login link, err=%v status=%v", err, respMe)
	}
	_ = respMe.Body.Close()

	// 10. Realtime WebSocket: CSWSH origin rejection, 4014 version mismatch, and v3 FeatureSettingsEvent push!
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/v1/realtime/ws"

	// 10a. Evil cross-site origin must be rejected at upgrade (CSWSH fix)
	evilHdr := http.Header{"Origin": []string{"https://evil-attacker.invalid"}}
	if conn, resp, err := websocket.DefaultDialer.Dial(wsURL, evilHdr); err == nil {
		_ = conn.Close()
		t.Fatalf("expected evil WS Origin to be rejected, but upgrade succeeded")
	} else if resp != nil && resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for evil WS Origin, got %d", resp.StatusCode)
	}

	// 10b. Version mismatch closes with 4014
	badPluginHdr := http.Header{"X-API-Key": []string{apiKey}}
	wsBad, _, err := websocket.DefaultDialer.Dial(wsURL, badPluginHdr)
	if err != nil {
		t.Fatalf("ws dial bad version: %v", err)
	}
	badVer := "3.9.9"
	helloBad, _ := proto.Marshal(&modlv3.RealtimeEnvelope{
		ProtocolVersion: 1,
		Payload: &modlv3.RealtimeEnvelope_ClientHello{
			ClientHello: &modlv3.ClientHello{
				ClientKind:      modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN,
				ProtocolVersion: 1,
				ServerRole:      modlv3.ServerRole_SERVER_ROLE_CORE,
				PluginVersion:   &badVer,
			},
		},
	})
	_ = wsBad.WriteMessage(websocket.BinaryMessage, helloBad)
	_, errFrame, err := wsBad.ReadMessage()
	if err != nil {
		t.Fatalf("expected Error envelope before 4014 close: %v", err)
	}
	var errEnv modlv3.RealtimeEnvelope
	if err := proto.Unmarshal(errFrame, &errEnv); err != nil || errEnv.GetError() == nil || errEnv.GetError().Code != modlv3.ErrorCode_ERROR_CODE_VERSION_MISMATCH {
		t.Fatalf("expected ERROR_CODE_VERSION_MISMATCH, got %+v", &errEnv)
	}
	_, _, closeErr := wsBad.ReadMessage()
	if ce, ok := closeErr.(*websocket.CloseError); !ok || ce.Code != 4014 {
		t.Fatalf("expected WS close code 4014, got %v", closeErr)
	}
	_ = wsBad.Close()

	// 10c. Valid v3 plugin receives ServerHello + FeatureSettingsEvent (replays=false, anticheat=true)
	wsOK, _, err := websocket.DefaultDialer.Dial(wsURL, badPluginHdr)
	if err != nil {
		t.Fatalf("ws dial v3 ok: %v", err)
	}
	defer wsOK.Close()
	goodVer := v3Ver
	helloOK, _ := proto.Marshal(&modlv3.RealtimeEnvelope{
		ProtocolVersion: 1,
		Payload: &modlv3.RealtimeEnvelope_ClientHello{
			ClientHello: &modlv3.ClientHello{
				ClientKind:      modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN,
				ProtocolVersion: 1,
				ServerRole:      modlv3.ServerRole_SERVER_ROLE_CORE,
				PluginVersion:   &goodVer,
				SupportedTopics: []modlv3.Topic{
					modlv3.Topic_TOPIC_MINECRAFT_PERMISSIONS,
					modlv3.Topic_TOPIC_MINECRAFT_PUNISHMENTS,
					modlv3.Topic_TOPIC_MINECRAFT_FEATURE_SETTINGS,
				},
			},
		},
	})
	_ = wsOK.WriteMessage(websocket.BinaryMessage, helloOK)

	_, msg1, err := wsOK.ReadMessage()
	if err != nil {
		t.Fatalf("read ServerHello: %v", err)
	}
	var env1 modlv3.RealtimeEnvelope
	if err := proto.Unmarshal(msg1, &env1); err != nil || env1.GetServerHello() == nil {
		t.Fatalf("expected ServerHello, got %+v", &env1)
	}

	_, msg2, err := wsOK.ReadMessage()
	if err != nil {
		t.Fatalf("read FeatureSettingsEvent: %v", err)
	}
	var env2 modlv3.RealtimeEnvelope
	if err := proto.Unmarshal(msg2, &env2); err != nil || env2.GetFeatureSettings() == nil {
		t.Fatalf("expected FeatureSettingsEvent after ServerHello, got %+v", &env2)
	}
	rs := env2.GetFeatureSettings().GetReplays()
	if rs == nil || rs.Enabled || !rs.AnticheatIntegration {
		t.Fatalf("expected replays.enabled=false and anticheat_integration=true, got %+v", rs)
	}

	// Send ServerFeatureStatus frame back and confirm no disconnect
	statusFrame, _ := proto.Marshal(&modlv3.RealtimeEnvelope{
		ProtocolVersion: 1,
		Payload: &modlv3.RealtimeEnvelope_FeatureStatus{
			FeatureStatus: &modlv3.ServerFeatureStatus{
				ReplaysSupported:           true,
				ReplaysActive:              false,
				AnticheatIntegrationActive: true,
				DetectedAnticheats:         []string{"Vulcan"},
				ReplayMemoryBudgetMb:       64,
			},
		},
	})
	if err := wsOK.WriteMessage(websocket.BinaryMessage, statusFrame); err != nil {
		t.Fatalf("send ServerFeatureStatus: %v", err)
	}

	// 11. PUT /v3/minecraft/staff/{id}/role works
	var staffList modlv3.StaffListResponse
	if c := doV3Proto(t, mcClient, http.MethodGet, ts.URL+"/v3/minecraft/staff", apiKey, v3Ver, nil, &staffList); c != 200 || len(staffList.Staff) == 0 {
		t.Fatalf("get minecraft staff failed: code=%d len=%d", c, len(staffList.Staff))
	}
	if c := doV3Proto(t, mcClient, http.MethodPut, ts.URL+"/v3/minecraft/staff/"+staffList.Staff[0].Id+"/role", apiKey, v3Ver, &modlv3.MinecraftUpdateStaffRoleRequest{
		Role:    "Super Admin",
		Console: true,
	}, nil); c != 200 {
		t.Fatalf("PUT staff role failed: %d", c)
	}

	// 12. PanelOrigin falls back to ModlDomain when CustomDomain is a bare slug (e.g. "smp")
	gotOrigin := httpx.PanelOrigin(&models.Server{CustomDomain: "smp"}, &config.Config{ModlDomain: "mod.orbitalsmp.net", SingleTenant: true})
	if gotOrigin != "https://mod.orbitalsmp.net" {
		t.Fatalf("expected https://mod.orbitalsmp.net for bare slug CustomDomain, got %q", gotOrigin)
	}
}
