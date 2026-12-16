package ai

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestProvidersAndSafeDiagnostics(t *testing.T) {
	key := t.Name()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.RawQuery != "" {
			t.Error("unexpected request")
		}
		switch r.URL.Path {
		case "/v1beta/models/demo:generateContent":
			if r.Header.Get("X-Goog-Api-Key") != key {
				t.Error("missing Gemini header")
			}
			fmt.Fprint(w, `{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}`)
		case "/custom/v1/chat/completions":
			if r.Header.Get("Authorization") != "Bearer "+key {
				t.Error("missing OpenAI header")
			}
			fmt.Fprint(w, `{"choices":[{"message":{"content":"OK"}}]}`)
		case "/slow/v1/chat/completions":
			time.Sleep(80 * time.Millisecond)
		default:
			http.Error(w, key, 429)
		}
	}))
	defer srv.Close()
	client := NewClient(nil)
	for _, tc := range []struct{ provider, path string }{{"gemini", "/v1beta/"}, {"openai", "/custom"}, {"openai", "/custom/v1/"}, {"openai", "/custom/v1/chat/completions"}} {
		result, err := client.GenerateWithCredentials(t.Context(), Credentials{Provider: tc.provider, APIKey: key, BaseURL: srv.URL + tc.path, Model: "demo"}, "system", "prompt")
		if result != "OK" || err != nil {
			t.Fatalf("%v: %v", tc, err)
		}
	}
	creds := Credentials{Provider: "openai", APIKey: key, BaseURL: srv.URL}
	_, err := client.GenerateWithCredentials(t.Context(), creds, "", "prompt")
	if err == nil || !strings.Contains(err.Error(), "429") || strings.Contains(err.Error(), key) {
		t.Fatal("unsafe or missing quota diagnostic")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	creds.BaseURL += "/slow"
	_, err = client.GenerateWithCredentials(ctx, creds, "", "prompt")
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatal("missing timeout diagnostic")
	}
}
