package ai

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sessionatlas/internal/protocol"
)

func TestCardsRuleTemplateExportAndSafetyBoundary(t *testing.T) {
	tmp := t.TempDir()
	archiveRoot := filepath.Join(tmp, "archive")
	stateDir := filepath.Join(tmp, "state")
	outDir := filepath.Join(tmp, "export-out")

	_, err := UpsertCard(archiveRoot, protocol.ExperienceCard{
		Title:    "Go 错误必须显式处理",
		Content:  "不要吞掉文件写入错误，优先原子写盘。",
		Category: "coding",
		Status:   "active",
		Pinned:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = UpsertCard(archiveRoot, protocol.ExperienceCard{
		Title:    "草稿不应导出",
		Content:  "draft only",
		Category: "coding",
		Status:   "draft",
	})
	if err != nil {
		t.Fatal(err)
	}

	cfg := protocol.Config{ArchiveRoot: archiveRoot}

	// Preview mode (no out_dir)
	res, err := ExportCardsRuleTemplate(cfg, stateDir, protocol.CardsRuleExportRequest{Format: "cursor_mdc"})
	if err != nil {
		t.Fatalf("preview export: %v", err)
	}
	if res.CardCount != 1 || res.Filename != "session-atlas.mdc" {
		t.Fatalf("unexpected export result: %+v", res)
	}
	if !strings.Contains(res.Content, "alwaysApply: true") || !strings.Contains(res.Content, "Go 错误必须显式处理") {
		t.Fatalf("unexpected rendered content:\n%s", res.Content)
	}
	if strings.Contains(res.Content, "草稿不应导出") {
		t.Fatalf("draft card must not be exported")
	}

	// Safety boundary: refusing to write into archiveRoot
	if _, err := ExportCardsRuleTemplate(cfg, stateDir, protocol.CardsRuleExportRequest{
		Format: "claude_md",
		OutDir: archiveRoot,
	}); err == nil {
		t.Fatalf("expected error when exporting into archiveRoot")
	}

	// Safe write to user-chosen outDir
	written, err := ExportCardsRuleTemplate(cfg, stateDir, protocol.CardsRuleExportRequest{
		Format: "agents_md",
		OutDir: outDir,
	})
	if err != nil {
		t.Fatalf("write export: %v", err)
	}
	if written.WrittenPath == "" {
		t.Fatalf("expected WrittenPath to be set")
	}
	data, err := os.ReadFile(written.WrittenPath)
	if err != nil || !strings.Contains(string(data), "# AGENTS.md") {
		t.Fatalf("failed reading written file: %v", err)
	}
}

func TestMetaVersionsListRestoreAndClean(t *testing.T) {
	tmp := t.TempDir()
	archiveRoot := filepath.Join(tmp, "archive")
	metaDir := MetaRoot(archiveRoot)
	verFile := filepath.Join(metaDir, ".stversions", "cards", "card-1~20261203-101500.json")
	if err := os.MkdirAll(filepath.Dir(verFile), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(verFile, []byte(`{"id":"card-1","title":"old"}`), 0644); err != nil {
		t.Fatal(err)
	}

	prefs := protocol.DefaultPreferences()
	list, err := ListMetaVersions(archiveRoot, prefs)
	if err != nil {
		t.Fatalf("ListMetaVersions: %v", err)
	}
	if list.TotalFiles != 1 || len(list.Items) != 1 {
		t.Fatalf("expected 1 version item, got %+v", list)
	}
	if list.Items[0].OriginalRelPath != "cards/card-1.json" || list.Items[0].Category != "cards" {
		t.Fatalf("unexpected version mapping: %+v", list.Items[0])
	}

	// Restore
	if err := RestoreMetaVersion(archiveRoot, list.Items[0].VersionRelPath); err != nil {
		t.Fatalf("RestoreMetaVersion: %v", err)
	}
	restored, err := os.ReadFile(filepath.Join(metaDir, "cards", "card-1.json"))
	if err != nil || !strings.Contains(string(restored), `"old"`) {
		t.Fatalf("restored file mismatch: %v %s", err, string(restored))
	}

	// Reject path traversal
	if err := RestoreMetaVersion(archiveRoot, "../../etc/passwd"); err == nil {
		t.Fatalf("expected traversal rejection")
	}

	// Clean
	cleaned, err := CleanMetaVersions(archiveRoot, prefs)
	if err != nil {
		t.Fatalf("CleanMetaVersions: %v", err)
	}
	if cleaned.CleanedFiles != 1 || cleaned.TotalFiles != 0 {
		t.Fatalf("unexpected clean result: %+v", cleaned)
	}
}

func TestResolveDigestWindow(t *testing.T) {
	now := time.Date(2026, 12, 3, 18, 30, 0, 0, time.Local) // Thursday
	k, pk, _, from, to := ResolveDigestWindow("daily", "today", now)
	if k != "daily" || pk != "2026-12-03" || to-from != 24*int64(time.Hour/time.Millisecond) {
		t.Fatalf("unexpected daily window: %s %s %d..%d", k, pk, from, to)
	}
	k2, pk2, _, from2, to2 := ResolveDigestWindow("weekly", "this_week", now)
	if k2 != "weekly" || pk2 != "2026-W49" || to2-from2 != 7*24*int64(time.Hour/time.Millisecond) {
		t.Fatalf("unexpected weekly window: %s %s %d..%d", k2, pk2, from2, to2)
	}
}
