package httpx

import (
	"bytes"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"modl-go/internal/config"
)

func TestIsOriginAllowedAndHTTPSOnly(t *testing.T) {
	prodCfg := &config.Config{
		ModlDomain:      "panel.example.com",
		CookieSecure:    true,
		DevelopmentMode: false,
		CORSAppDomains:  []string{"panel.example.com"},
	}
	req := httptest.NewRequest(http.MethodPost, "https://panel.example.com/v1/panel/auth/me", nil)
	req.Host = "panel.example.com"

	if !IsOriginAllowed(prodCfg, req, "https://panel.example.com") {
		t.Fatal("expected exact HTTPS origin allowed")
	}
	if !IsOriginAllowed(prodCfg, req, "https://sub.panel.example.com") {
		t.Fatal("expected HTTPS subdomain origin allowed")
	}
	if IsOriginAllowed(prodCfg, req, "http://panel.example.com") {
		t.Fatal("expected cleartext HTTP origin rejected when CookieSecure=true in prod")
	}
	if IsOriginAllowed(prodCfg, req, "https://evilpanel.example.com") {
		t.Fatal("expected suffix-spoofed origin rejected")
	}
	if IsOriginAllowed(prodCfg, req, "http://localhost:5173") {
		t.Fatal("expected localhost rejected in production")
	}
	if IsOriginAllowed(prodCfg, req, "javascript:alert(1)") {
		t.Fatal("expected non-http(s) origin rejected")
	}
}

func TestResolveClientIPTrustedProxyCount(t *testing.T) {
	cfg := &config.Config{
		TrustProxyHeaders: true,
		TrustedProxyCount: 1,
	}
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "10.0.0.1:12345"
	req.Header.Set("X-Forwarded-For", "1.2.3.4, 203.0.113.50")

	if got := resolveClientIP(cfg, req); got != "203.0.113.50" {
		t.Fatalf("expected rightmost trusted hop 203.0.113.50, got %q", got)
	}

	cfg.TrustedProxyCount = 2
	if got := resolveClientIP(cfg, req); got != "1.2.3.4" {
		t.Fatalf("expected 2nd-from-right hop 1.2.3.4, got %q", got)
	}

	cfg.TrustProxyHeaders = false
	if got := resolveClientIP(cfg, req); got != "10.0.0.1" {
		t.Fatalf("expected RemoteAddr 10.0.0.1 when TrustProxyHeaders=false, got %q", got)
	}
}

func TestValidateDiscordWebhookURLAndBlockedIPs(t *testing.T) {
	valid := []string{
		"",
		"https://discord.com/api/webhooks/123456/abcdef",
		"https://discordapp.com/api/webhooks/123456/abcdef",
		"https://canary.discord.com/api/webhooks/123456/abcdef",
	}
	for _, u := range valid {
		if err := ValidateDiscordWebhookURL(u); err != nil {
			t.Fatalf("expected valid webhook %q, got err=%v", u, err)
		}
	}

	invalid := []string{
		"http://discord.com/api/webhooks/123/abc",
		"https://127.0.0.1/api/webhooks/123/abc",
		"http://169.254.169.254/latest/meta-data/",
		"https://evil.com/api/webhooks/123/abc",
		"https://discord.com/other/path",
	}
	for _, u := range invalid {
		if err := ValidateDiscordWebhookURL(u); err == nil {
			t.Fatalf("expected invalid webhook %q to fail", u)
		}
	}

	blockedIPs := []string{"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "0.0.0.0"}
	for _, s := range blockedIPs {
		if !IsBlockedIP(net.ParseIP(s)) {
			t.Fatalf("expected %s to be blocked", s)
		}
	}
	if IsBlockedIP(net.ParseIP("8.8.8.8")) {
		t.Fatal("expected public IP 8.8.8.8 to be allowed")
	}
}

func TestRateLimiter(t *testing.T) {
	rl := NewRateLimiter(60, 2)
	if ok, _ := rl.Allow("ip1"); !ok {
		t.Fatal("expected 1st request allowed")
	}
	if ok, _ := rl.Allow("ip1"); !ok {
		t.Fatal("expected 2nd request allowed")
	}
	if ok, retry := rl.Allow("ip1"); ok || retry < 1 {
		t.Fatalf("expected 3rd request denied with retry>=1, got ok=%v retry=%d", ok, retry)
	}
	if ok, _ := rl.Allow("ip2"); !ok {
		t.Fatal("expected distinct IP allowed")
	}
}

func TestReadJSONBodyLimit(t *testing.T) {
	oversized := bytes.Repeat([]byte("a"), int(MaxRequestBodyBytes)+10)
	req := httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(oversized))
	var dst map[string]any
	if err := ReadJSON(req, &dst); err != ErrPayloadTooLarge {
		t.Fatalf("expected ErrPayloadTooLarge, got %v", err)
	}
}
