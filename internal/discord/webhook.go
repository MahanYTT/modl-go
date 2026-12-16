package discord

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
	modlv1 "modl-go/gen/modl/v1"
)

func Load(ctx context.Context, db *sql.DB, sid string) *modlv1.WebhookSettings {
	var raw string
	var ws modlv1.WebhookSettings
	if db.QueryRowContext(ctx, "SELECT data_json FROM settings WHERE server_id=? AND type='webhooks'", sid).Scan(&raw) != nil || protojson.Unmarshal([]byte(raw), &ws) != nil {
		return nil
	}
	return &ws
}

func Send(ctx context.Context, ws *modlv1.WebhookSettings, title, description string, color int) error {
	u, err := url.Parse(strings.TrimSpace(ws.DiscordWebhookUrl))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || !strings.HasPrefix(u.Path, "/api/webhooks/") {
		return fmt.Errorf("enter a Discord webhook URL")
	}
	switch u.Hostname() {
	case "discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com":
	default:
		return fmt.Errorf("enter a Discord webhook URL")
	}
	name := strings.TrimSpace(ws.BotName)
	if name == "" {
		name = "Orbital Control"
	}
	body := map[string]any{"username": name, "allowed_mentions": map[string]any{"parse": []string{}}, "embeds": []any{map[string]any{"title": title, "description": fmt.Sprintf("%.1900s", description), "color": color}}}
	if role := strings.TrimSpace(ws.DiscordAdminRoleId); strings.HasPrefix(title, "New ticket #") && len(role) >= 16 {
		if id, err := strconv.ParseUint(role, 10, 64); err == nil && id > 0 {
			body["content"] = "<@&" + role + ">"
			body["allowed_mentions"] = map[string]any{"parse": []string{}, "roles": []string{role}}
		}
	}
	if ws.AvatarUrl != "" {
		body["avatar_url"] = ws.AvatarUrl
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, "POST", u.String(), bytes.NewReader(b))
	if err != nil {
		return fmt.Errorf("invalid webhook URL")
	}
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("Discord unreachable")
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("Discord rejected the embed (HTTP %d)", resp.StatusCode)
	}
	return nil
}

func Notify(ws *modlv1.WebhookSettings, title, description string, color int) {
	if ws == nil || !ws.Enabled || ws.DiscordWebhookUrl == "" {
		return
	}
	go func() {
		if err := Send(context.Background(), ws, title, description, color); err != nil {
			log.Print("Webhook delivery failed: ", err)
		}
	}()
}
