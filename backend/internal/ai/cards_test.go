package ai

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestCardsExtractDuplicateMergeSoftDeleteAndSyncIgnore(t *testing.T) {
	cfg, stateDir, key := setupTestArchiveWithSession(t, []string{
		`{"type":"user","timestamp":"2026-12-01T10:00:00Z","message":{"role":"user","content":"前端严格禁止使用 innerHTML，全部使用纯 DOM 构造防止 XSS。"}}`,
		`{"type":"assistant","timestamp":"2026-12-01T10:01:00Z","message":{"role":"assistant","content":"明白，后续所有组件均采用 textContent 与 createElement。"}}`,
	})
	aiCfg := DefaultConfig()
	aiCfg.Providers[0].APIKey = "mock-key"
	if err := SaveConfig(stateDir, aiCfg); err != nil {
		t.Fatal(err)
	}

	// Create an existing active card
	existing, err := UpsertCard(cfg.ArchiveRoot, protocol.ExperienceCard{
		Title:    "前端零 innerHTML 规范",
		Content:  "所有前端渲染严禁使用 innerHTML，必须使用纯 DOM 构造防 XSS。",
		Category: "coding",
		Status:   "active",
	})
	if err != nil {
		t.Fatalf("UpsertCard failed: %v", err)
	}

	// Extract drafts via mock LLM -> should detect duplicate_of existing active card
	mockJSON := `[{"title":"前端严禁 innerHTML","content":"前端渲染严格禁止使用 innerHTML，全部纯 DOM 构造防 XSS。","category":"coding","tags":["xss","dom"]}]`
	drafts, err := ExtractCards(context.Background(), cfg, stateDir, protocol.AICardsExtractRequest{
		Keys:    []protocol.SessionKey{key},
		Compact: true,
	}, mockAIClient(mockJSON))
	if err != nil {
		t.Fatalf("ExtractCards failed: %v", err)
	}
	if len(drafts) != 1 || drafts[0].Status != "draft" {
		t.Fatalf("expected 1 draft card, got %+v", drafts)
	}
	if drafts[0].DuplicateOf != existing.ID {
		t.Fatalf("expected DuplicateOf=%q, got %q", existing.ID, drafts[0].DuplicateOf)
	}

	// Merge draft into existing active card -> source soft-deleted
	if err := MergeCards(cfg.ArchiveRoot, protocol.AICardsMergeRequest{
		TargetID: existing.ID,
		SourceID: drafts[0].ID,
	}); err != nil {
		t.Fatalf("MergeCards failed: %v", err)
	}
	remainingDrafts, _ := ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{Status: "draft"})
	if len(remainingDrafts) != 0 {
		t.Fatalf("expected 0 remaining drafts after merge, got %d", len(remainingDrafts))
	}
	activeCards, _ := ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{Status: "active"})
	if len(activeCards) != 1 || len(activeCards[0].SourceKeys) != 1 {
		t.Fatalf("expected merged active card with source key, got %+v", activeCards)
	}

	// Verify .stignore generation for per-category sync switches
	if err := WriteSyncIgnore(cfg.ArchiveRoot, protocol.AISyncConfig{
		SyncTitles:    true,
		SyncSummaries: false,
		SyncCards:     true,
		SyncTemplates: false,
	}); err != nil {
		t.Fatalf("WriteSyncIgnore failed: %v", err)
	}
	rawIgnore, err := os.ReadFile(filepath.Join(cfg.ArchiveRoot, "ai-meta", ".stignore"))
	if err != nil {
		t.Fatalf("read .stignore failed: %v", err)
	}
	text := string(rawIgnore)
	if strings.Contains(text, "/titles") || strings.Contains(text, "/cards") {
		t.Fatalf("enabled sync categories must not be ignored:\n%s", text)
	}
	if !strings.Contains(text, "/summaries") || !strings.Contains(text, "/templates") {
		t.Fatalf("disabled sync categories must be ignored:\n%s", text)
	}
}
