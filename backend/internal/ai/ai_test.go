package ai

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"sessionatlas/internal/protocol"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestRedactTextBuiltinsAndCustom(t *testing.T) {
	fakeOpenAI := "sk-" + "proj-" + "FAKE_REDACTION_SAMPLE_ONLY"
	fakeGH := "ghp" + "_" + strings.Repeat("b", 32)
	fakeDB := "postgres://" + "admin:" + "pass12345" + "@db.internal:5432/prod"
	fakePEM := "-----BEGIN " + "RSA PRIVATE KEY-----\nTESTBODY\n-----END " + "RSA PRIVATE KEY-----"
	raw := strings.Join([]string{
		"Key: " + fakeOpenAI,
		"GH: " + fakeGH,
		"DB: " + fakeDB,
		"Path: /Users/alice/projects/app/main.go",
		"Custom: ACME_INTERNAL_MARKER_99",
		fakePEM,
	}, "\n")

	cfg := protocol.RedactionConfig{
		Enabled:          true,
		SkipForLocal:     false,
		MaskUsernamePath: true,
		CustomRules: []protocol.RedactionRule{
			{ID: "r1", Name: "acme", Pattern: "ACME_INTERNAL_MARKER_99", IsRegex: false, Replacement: "[ACME_MASKED]", Enabled: true},
		},
	}

	out, hits := RedactText(raw, cfg, false)
	for _, secret := range []string{fakeOpenAI, fakeGH, "pass12345", "/Users/alice/", "ACME_INTERNAL_MARKER_99", "TESTBODY"} {
		if strings.Contains(out, secret) {
			t.Fatalf("expected %q to be redacted, got:\n%s", secret, out)
		}
	}
	if !strings.Contains(out, "/Users/<user>/projects/app/main.go") {
		t.Fatalf("expected username masked in path, got:\n%s", out)
	}
	if !strings.Contains(out, "[ACME_MASKED]") {
		t.Fatalf("expected custom rule replacement, got:\n%s", out)
	}
	if len(hits) < 5 {
		t.Fatalf("expected at least 5 redaction hit categories, got %d", len(hits))
	}

	cfg.SkipForLocal = true
	localOut, localHits := RedactText(raw, cfg, true)
	if localOut != raw || len(localHits) != 0 {
		t.Fatalf("expected local model to skip redaction when SkipForLocal=true")
	}
}

func TestConfigSaveLoadPermissionsAndKeepKey(t *testing.T) {
	dir := t.TempDir()
	cfg := DefaultConfig()
	cfg.Providers[0].APIKey = "test-placeholder-credential"
	if err := SaveConfig(dir, cfg); err != nil {
		t.Fatalf("SaveConfig failed: %v", err)
	}
	info, err := os.Stat(ConfigPath(dir))
	if err != nil {
		t.Fatalf("stat ai-config.json failed: %v", err)
	}
	if runtime.GOOS != "windows" {
		if perm := info.Mode().Perm(); perm != 0600 {
			t.Fatalf("expected 0600 permissions, got %o", perm)
		}
	}
	cfg.Providers[0].APIKey = "__KEEP__"
	if err := SaveConfig(dir, cfg); err != nil {
		t.Fatalf("SaveConfig keep failed: %v", err)
	}
	loaded, err := LoadConfig(dir)
	if err != nil {
		t.Fatalf("LoadConfig failed: %v", err)
	}
	if loaded.Providers[0].APIKey != "test-placeholder-credential" {
		t.Fatalf("expected preserved API key, got %q", loaded.Providers[0].APIKey)
	}
	if filepath.Base(ConfigPath(dir)) != "ai-config.json" {
		t.Fatalf("unexpected config filename")
	}
}

func TestMultiProtocolClientComplete(t *testing.T) {
	client := &Client{
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				var body string
				switch {
				case strings.Contains(req.URL.Path, "/responses"):
					body = `{"output_text":"hello-openai-responses"}`
				case strings.Contains(req.URL.Path, "/chat/completions"):
					body = `{"choices":[{"message":{"content":"hello-openai"}}]}`
				case strings.Contains(req.URL.Path, "/messages"):
					body = `{"content":[{"type":"text","text":"hello-anthropic"}]}`
				case strings.Contains(req.URL.Path, ":generateContent"):
					body = `{"candidates":[{"content":{"parts":[{"text":"hello-gemini"}]}}]}`
				default:
					body = `{"data":[{"id":"qwen2.5:7b"}]}`
				}
				return &http.Response{
					StatusCode: 200,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(body)),
				}, nil
			}),
		},
	}

	if got := DefaultConfig().TitlePolicy.MinTurns; got != 3 {
		t.Fatalf("expected DefaultConfig TitlePolicy.MinTurns=3, got %d", got)
	}

	cases := []struct {
		proto string
		want  string
	}{
		{"openai", "hello-openai"},
		{"openai-responses", "hello-openai-responses"},
		{"anthropic", "hello-anthropic"},
		{"gemini", "hello-gemini"},
	}
	for _, tc := range cases {
		got, err := client.Complete(context.Background(), protocol.AIProvider{
			ID:           tc.proto,
			Protocol:     tc.proto,
			BaseURL:      "https://mock.local/v1",
			APIKey:       "mock-token",
			DefaultModel: "test-model",
		}, "test-model", "sys", []ChatMessage{{Role: "user", Content: "hi"}}, 0.2)
		if err != nil {
			t.Fatalf("%s Complete failed: %v", tc.proto, err)
		}
		if got != tc.want {
			t.Fatalf("%s got %q, want %q", tc.proto, got, tc.want)
		}
	}

	testRes := client.TestProvider(context.Background(), protocol.AIProvider{
		ID:       "ollama",
		Protocol: "openai",
		BaseURL:  "http://localhost:11434/v1",
		IsLocal:  true,
	})
	if !testRes.OK || len(testRes.Models) != 1 || testRes.Models[0] != "qwen2.5:7b" {
		t.Fatalf("unexpected TestProvider result: %+v", testRes)
	}

	probeRes := client.TestProviderRequest(context.Background(), protocol.AIProviderTestRequest{
		Provider: protocol.AIProvider{
			ID:       "custom",
			Protocol: "openai-responses",
			BaseURL:  "https://mock.local/v1",
			Models:   []string{"gpt-5-mini", "gpt-5"},
		},
		Mode: "probe_models",
	})
	if !probeRes.OK || len(probeRes.ModelResults) != 2 {
		t.Fatalf("unexpected probe_models result: %+v", probeRes)
	}

	detectRes := client.TestProviderRequest(context.Background(), protocol.AIProviderTestRequest{
		Provider: protocol.AIProvider{
			ID:       "custom",
			Protocol: "openai-responses",
			BaseURL:  "https://mock.local/v1",
		},
		Mode:       "detect_protocol",
		ProbeModel: "gpt-5-mini",
	})
	if !detectRes.OK || detectRes.DetectedProtocol != "openai-responses" {
		t.Fatalf("unexpected detect_protocol result: %+v", detectRes)
	}
}
