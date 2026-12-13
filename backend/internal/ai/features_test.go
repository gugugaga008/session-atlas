package ai

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

func setupTestArchiveWithSession(t *testing.T, lines []string) (protocol.Config, string, protocol.SessionKey) {
	t.Helper()
	root := t.TempDir()
	srcDir := filepath.Join(root, "src-claude")
	archiveDir := filepath.Join(root, "SessionAtlasArchive")
	stateDir := filepath.Join(root, ".sync")
	if err := os.MkdirAll(srcDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(archiveDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(stateDir, 0700); err != nil {
		t.Fatal(err)
	}
	sessionPath := filepath.Join(srcDir, "demo.jsonl")
	if err := os.WriteFile(sessionPath, []byte(strings.Join(lines, "\n")+"\n"), 0644); err != nil {
		t.Fatal(err)
	}
	cfg := protocol.Config{
		SchemaVersion: protocol.SchemaVersion,
		ArchiveRoot:   archiveDir,
		DeviceID:      "dev-local",
		DeviceLabel:   "MacBook",
		Sources: []protocol.Source{
			{ID: "claude-projects", Agent: "claude", Path: srcDir, Required: true},
		},
		Preferences: protocol.DefaultPreferences(),
	}
	if _, err := indexer.RebuildFileIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("RebuildFileIndex failed: %v", err)
	}
	return cfg, stateDir, protocol.SessionKey{
		DeviceID:     "dev-local",
		SourceID:     "claude-projects",
		RelativePath: "demo.jsonl",
	}
}

func mockAIClient(reply string) *Client {
	return &Client{
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				escaped := strings.ReplaceAll(reply, `"`, `\"`)
				escaped = strings.ReplaceAll(escaped, "\n", `\n`)
				body := `{"choices":[{"message":{"content":"` + escaped + `"}}]}`
				return &http.Response{
					StatusCode: 200,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(body)),
				}, nil
			}),
		},
	}
}

func TestM4TitleThresholdSummaryHandoffAndChat(t *testing.T) {
	cfg, stateDir, key := setupTestArchiveWithSession(t, []string{
		`{"type":"user","timestamp":"2026-12-01T10:00:00Z","message":{"role":"user","content":"帮我排查 SQLite FTS5 中文搜索不命中的问题，需要支持多机同步。"}}`,
		`{"type":"assistant","timestamp":"2026-12-01T10:01:00Z","message":{"role":"assistant","content":"已定位原因：需要为中文构建 trigram 或分词索引，并且不能同步 .db 文件。"}}`,
		`{"type":"user","timestamp":"2026-12-01T10:02:00Z","message":{"role":"user","content":"请给出完整的修复方案和回归测试。"}}`,
		`{"type":"assistant","timestamp":"2026-12-01T10:03:00Z","message":{"role":"assistant","content":"已完成 sqlite_index.go 修复并通过 go test。"}}`,
	})
	aiCfg := DefaultConfig()
	aiCfg.Providers[0].APIKey = "mock-key"
	aiCfg.TitlePolicy.MinTurns = 5 // higher than 4 turns -> should skip when Force=false
	aiCfg.TitlePolicy.MinChars = 10
	if err := SaveConfig(stateDir, aiCfg); err != nil {
		t.Fatal(err)
	}

	// 1. MinTurns threshold skips short session
	skippedRes, err := GenerateTitles(context.Background(), cfg, stateDir, protocol.AIGenerateTitleRequest{
		Keys: []protocol.SessionKey{key},
	}, mockAIClient("SQLite FTS5 中文检索修复"))
	if err != nil {
		t.Fatalf("GenerateTitles skip test failed: %v", err)
	}
	if len(skippedRes) != 1 || !skippedRes[0].Skipped {
		t.Fatalf("expected session to be skipped by MinTurns=5, got %+v", skippedRes)
	}

	// 2. Force=true generates and persists to ai-meta/titles/
	genRes, err := GenerateTitles(context.Background(), cfg, stateDir, protocol.AIGenerateTitleRequest{
		Keys:  []protocol.SessionKey{key},
		Force: true,
	}, mockAIClient("SQLite FTS5 中文检索修复"))
	if err != nil {
		t.Fatalf("GenerateTitles force failed: %v", err)
	}
	if len(genRes) != 1 || genRes[0].Title != "SQLite FTS5 中文检索修复" {
		t.Fatalf("unexpected generated title: %+v", genRes)
	}

	// 3. Single summary persists to ai-meta/summaries/ and enriches session list
	sumRes, err := Summarize(context.Background(), cfg, stateDir, protocol.AISummarizeRequest{
		Keys:     []protocol.SessionKey{key},
		Template: "structured",
		Compact:  true,
	}, mockAIClient("## 原始目标\n修复 SQLite FTS5 中文检索不命中问题。\n## 遗留待办（TODO）\n无"))
	if err != nil {
		t.Fatalf("Summarize failed: %v", err)
	}
	if !sumRes.Saved || sumRes.Brief == "" {
		t.Fatalf("expected single summary saved with brief, got %+v", sumRes)
	}
	list := &protocol.SessionListResult{
		Sessions: []protocol.SessionSummary{{
			DeviceID:     key.DeviceID,
			SourceID:     key.SourceID,
			RelativePath: key.RelativePath,
			Title:        "original",
		}},
	}
	EnrichSessionList(cfg.ArchiveRoot, list)
	if list.Sessions[0].AITitle != "SQLite FTS5 中文检索修复" {
		t.Fatalf("expected EnrichSessionList to inject AITitle, got %q", list.Sessions[0].AITitle)
	}
	if list.Sessions[0].AISummaryBrief == "" {
		t.Fatalf("expected EnrichSessionList to inject AISummaryBrief")
	}

	// 4. Handoff generation
	handoff, err := GenerateHandoff(context.Background(), cfg, stateDir, protocol.AIHandoffRequest{
		Keys:    []protocol.SessionKey{key},
		Compact: true,
	}, mockAIClient("1. 当前任务背景：修复 FTS5"))
	if err != nil || !strings.Contains(handoff.Content, "FTS5") {
		t.Fatalf("GenerateHandoff failed: %v %+v", err, handoff)
	}

	// 5. Temporary multi-session chat (stateless, returns labels)
	chatRes, err := Chat(context.Background(), cfg, stateDir, protocol.AIChatRequest{
		Keys:    []protocol.SessionKey{key},
		Compact: true,
		Messages: []protocol.AIChatMessage{
			{Role: "user", Content: "我们最后修了什么？"},
		},
	}, mockAIClient("修复了 sqlite_index.go [会话 A · 第 4 轮]。"))
	if err != nil || len(chatRes.Labels) != 1 || chatRes.Labels[0].Label != "A" {
		t.Fatalf("Chat failed: %v %+v", err, chatRes)
	}
}
