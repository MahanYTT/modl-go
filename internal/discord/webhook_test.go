package discord

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	modlv1 "modl-go/gen/modl/v1"
)

type testTransport func(*http.Request) (*http.Response, error)

func (fn testTransport) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }

func TestWebhookPayloadAndDestination(t *testing.T) {
	original := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = original })
	role := "123456789012345678"
	calls := 0
	http.DefaultTransport = testTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Method != "POST" || req.URL.Host != "discord.com" {
			t.Fatal("unexpected destination")
		}
		var body struct {
			Content  string
			Embeds   []struct{ Title, Description string }
			Mentions struct{ Parse, Roles []string } `json:"allowed_mentions"`
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if len(body.Embeds) != 1 || body.Embeds[0].Description != "@everyone" || len(body.Mentions.Parse) != 0 {
			t.Fatal("unsafe embed")
		}
		if calls == 1 {
			if body.Content != "<@&"+role+">" || len(body.Mentions.Roles) != 1 || body.Mentions.Roles[0] != role {
				t.Fatal("expected only the selected role")
			}
		} else if body.Content != "" || len(body.Mentions.Roles) > 0 {
			t.Fatal("unexpected role mention")
		}
		return &http.Response{StatusCode: 204, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	ws := &modlv1.WebhookSettings{DiscordAdminRoleId: role, DiscordWebhookUrl: "https://discord.com/api/webhooks/" + t.Name()}
	for _, title := range []string{"New ticket #1", "Punishment issued"} {
		if err := Send(t.Context(), ws, title, "@everyone", 123); err != nil {
			t.Fatal(err)
		}
	}
	ws.DiscordWebhookUrl = "https://example.invalid/api/webhooks/"
	if err := Send(t.Context(), ws, "", "", 0); err == nil || calls != 2 {
		t.Fatal("unexpected destination accepted")
	}
}
