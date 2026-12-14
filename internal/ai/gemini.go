package ai

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"modl-go/internal/config"
)

const SettingTypeCredentials = "aiCredentials"

type Credentials struct {
	Provider     string `json:"provider"` // "gemini" or "openai"
	APIKey       string `json:"apiKey,omitempty"`
	BaseURL      string `json:"baseUrl,omitempty"`
	Model        string `json:"model,omitempty"`
	SystemPrompt string `json:"systemPrompt,omitempty"`
}

type Client struct {
	cfg        *config.Config
	db         *sql.DB
	httpClient *http.Client
}

func NewClient(cfg *config.Config, db ...*sql.DB) *Client {
	var sqlDB *sql.DB
	if len(db) > 0 {
		sqlDB = db[0]
	}
	return &Client{
		cfg:        cfg,
		db:         sqlDB,
		httpClient: &http.Client{Timeout: 30 * time.Second},
	}
}

func MaskAPIKey(key string) string {
	k := strings.TrimSpace(key)
	if k == "" {
		return ""
	}
	if len(k) <= 8 {
		return "••••••••"
	}
	return k[:4] + "••••••••" + k[len(k)-4:]
}

func (c *Client) LoadStoredCredentials(ctx context.Context, serverID string) (Credentials, bool) {
	var creds Credentials
	if c == nil || c.db == nil || strings.TrimSpace(serverID) == "" {
		return creds, false
	}
	var raw string
	err := c.db.QueryRowContext(ctx,
		`SELECT data_json FROM settings WHERE server_id = ? AND type = ? LIMIT 1`,
		serverID, SettingTypeCredentials,
	).Scan(&raw)
	if err != nil || strings.TrimSpace(raw) == "" {
		return creds, false
	}
	if err := json.Unmarshal([]byte(raw), &creds); err != nil {
		return Credentials{}, false
	}
	return creds, true
}

func (c *Client) ResolveCredentials(ctx context.Context, serverID string) (creds Credentials, source string) {
	if stored, ok := c.LoadStoredCredentials(ctx, serverID); ok {
		creds = stored
		if strings.TrimSpace(creds.APIKey) != "" {
			source = "panel"
		}
	}
	if strings.TrimSpace(creds.Provider) == "" {
		creds.Provider = "gemini"
	}
	if strings.TrimSpace(creds.APIKey) == "" && c != nil && c.cfg != nil && strings.TrimSpace(c.cfg.GeminiAPIKey) != "" {
		creds.APIKey = strings.TrimSpace(c.cfg.GeminiAPIKey)
		source = "env"
	}
	if strings.TrimSpace(creds.Model) == "" {
		if creds.Provider == "openai" {
			creds.Model = "gpt-4o-mini"
		} else if c != nil && c.cfg != nil && strings.TrimSpace(c.cfg.GeminiModelID) != "" {
			creds.Model = strings.TrimSpace(c.cfg.GeminiModelID)
		} else {
			creds.Model = "gemini-2.5-flash-lite"
		}
	}
	if source == "" {
		source = "none"
	}
	return creds, source
}

func (c *Client) Enabled() bool {
	if c == nil || c.cfg == nil {
		return false
	}
	return strings.TrimSpace(c.cfg.GeminiAPIKey) != ""
}

func (c *Client) EnabledForServer(ctx context.Context, serverID string) bool {
	creds, _ := c.ResolveCredentials(ctx, serverID)
	return strings.TrimSpace(creds.APIKey) != ""
}

func (c *Client) Generate(ctx context.Context, systemPrompt, userPrompt string) (string, error) {
	return c.GenerateForServer(ctx, "", systemPrompt, userPrompt)
}

func (c *Client) GenerateForServer(ctx context.Context, serverID, systemPrompt, userPrompt string) (string, error) {
	creds, _ := c.ResolveCredentials(ctx, serverID)
	if strings.TrimSpace(creds.SystemPrompt) != "" {
		if systemPrompt != "" {
			systemPrompt = strings.TrimSpace(creds.SystemPrompt) + "\n\n" + systemPrompt
		} else {
			systemPrompt = strings.TrimSpace(creds.SystemPrompt)
		}
	}
	return c.GenerateWithCredentials(ctx, creds, systemPrompt, userPrompt)
}

func (c *Client) GenerateWithCredentials(ctx context.Context, creds Credentials, systemPrompt, userPrompt string) (string, error) {
	apiKey := strings.TrimSpace(creds.APIKey)
	if apiKey == "" {
		return "", fmt.Errorf("AI is not configured (set an API key in Settings -> AI Moderation)")
	}
	provider := strings.ToLower(strings.TrimSpace(creds.Provider))
	if provider == "" {
		provider = "gemini"
	}
	if provider == "openai" {
		return c.generateOpenAI(ctx, creds, systemPrompt, userPrompt)
	}
	return c.generateGemini(ctx, creds, systemPrompt, userPrompt)
}

func (c *Client) generateGemini(ctx context.Context, creds Credentials, systemPrompt, userPrompt string) (string, error) {
	model := strings.TrimSpace(creds.Model)
	if model == "" {
		model = "gemini-2.5-flash-lite"
	}
	base := strings.TrimRight(strings.TrimSpace(creds.BaseURL), "/")
	if base == "" {
		base = "https://generativelanguage.googleapis.com"
	}
	url := fmt.Sprintf("%s/v1beta/models/%s:generateContent?key=%s", base, model, strings.TrimSpace(creds.APIKey))
	payload := map[string]any{
		"contents": []map[string]any{
			{
				"role":  "user",
				"parts": []map[string]string{{"text": userPrompt}},
			},
		},
		"generationConfig": map[string]any{
			"temperature":     0.1,
			"maxOutputTokens": 1024,
		},
	}
	if systemPrompt != "" {
		payload["systemInstruction"] = map[string]any{
			"parts": []map[string]string{{"text": systemPrompt}},
		}
	}
	b, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("gemini error %d: %s", resp.StatusCode, string(raw))
	}
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", err
	}
	if len(out.Candidates) == 0 || len(out.Candidates[0].Content.Parts) == 0 {
		return "", fmt.Errorf("empty gemini response")
	}
	return out.Candidates[0].Content.Parts[0].Text, nil
}

func (c *Client) generateOpenAI(ctx context.Context, creds Credentials, systemPrompt, userPrompt string) (string, error) {
	model := strings.TrimSpace(creds.Model)
	if model == "" {
		model = "gpt-4o-mini"
	}
	base := strings.TrimRight(strings.TrimSpace(creds.BaseURL), "/")
	if base == "" {
		base = "https://api.openai.com/v1"
	}
	if !strings.HasSuffix(base, "/chat/completions") {
		if !strings.HasSuffix(base, "/v1") && !strings.Contains(base, "/v1/") {
			base = base + "/v1"
		}
		base = base + "/chat/completions"
	}
	msgs := make([]map[string]string, 0, 2)
	if systemPrompt != "" {
		msgs = append(msgs, map[string]string{"role": "system", "content": systemPrompt})
	}
	msgs = append(msgs, map[string]string{"role": "user", "content": userPrompt})
	payload := map[string]any{
		"model":       model,
		"messages":    msgs,
		"temperature": 0.1,
		"max_tokens":  1024,
	}
	b, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base, bytes.NewReader(b))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(creds.APIKey))
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		return "", fmt.Errorf("openai-compatible error %d: %s", resp.StatusCode, string(raw))
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", err
	}
	if len(out.Choices) == 0 || strings.TrimSpace(out.Choices[0].Message.Content) == "" {
		return "", fmt.Errorf("empty openai-compatible response")
	}
	return out.Choices[0].Message.Content, nil
}
