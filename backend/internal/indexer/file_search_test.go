package indexer

import (
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestFindSessionsByFileAndSkipStVersions(t *testing.T) {
	tmp := t.TempDir()
	srcDir := filepath.Join(tmp, "claude-src")
	stateDir := filepath.Join(tmp, "state")
	if err := os.MkdirAll(srcDir, 0755); err != nil {
		t.Fatal(err)
	}
	// Create a Claude JSONL session that edits daemon.go and reads readme.md.
	jsonl := `{"type":"user","timestamp":"2026-12-03T10:00:00Z","cwd":"/Users/dev/app","message":{"role":"user","content":"fix daemon.go"}}
{"type":"assistant","timestamp":"2026-12-03T10:00:05Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"E:\\tools\\app\\backend\\internal\\service\\daemon.go","old_string":"a","new_string":"b"}},{"type":"tool_use","id":"t2","name":"Read","input":{"file_path":"/Users/dev/app/README.md"}}]}}
{"type":"user","timestamp":"2026-12-03T10:00:06Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"},{"type":"tool_result","tool_use_id":"t2","content":"readme"}]}}
`
	if err := os.WriteFile(filepath.Join(srcDir, "sess1.jsonl"), []byte(jsonl), 0644); err != nil {
		t.Fatal(err)
	}
	// Also place a fake file inside .stversions — indexer must skip it!
	stVerDir := filepath.Join(srcDir, ".stversions")
	if err := os.MkdirAll(stVerDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stVerDir, "sess1~20261203-100000.jsonl"), []byte(jsonl), 0644); err != nil {
		t.Fatal(err)
	}

	cfg := protocol.Config{
		DeviceID:    "dev-local",
		DeviceLabel: "MyMac",
		ArchiveRoot: filepath.Join(tmp, "archive"),
		Sources: []protocol.Source{
			{ID: "claude-projects", Agent: "claude", Path: srcDir},
		},
	}

	info, err := RebuildFileIndex(cfg, stateDir, nil)
	if err != nil {
		t.Fatalf("RebuildFileIndex: %v", err)
	}
	if info.LocalFiles != 1 {
		t.Fatalf("expected 1 indexed file (skipping .stversions), got %d", info.LocalFiles)
	}

	// Cross-platform lookup using forward slashes against Windows path
	res, err := FindSessionsByFile(cfg, stateDir, protocol.FileSearchRequest{
		Query:  "service/daemon.go",
		Action: "modified",
	})
	if err != nil {
		t.Fatalf("FindSessionsByFile: %v", err)
	}
	if res.Total != 1 || len(res.Matches) != 1 {
		t.Fatalf("expected 1 match for daemon.go, got total=%d len=%d", res.Total, len(res.Matches))
	}
	m := res.Matches[0]
	if m.Edits != 1 || m.Reads != 0 {
		t.Fatalf("unexpected counts: edits=%d reads=%d", m.Edits, m.Reads)
	}

	// Read-only lookup for README.md should not match action=modified
	modReadme, err := FindSessionsByFile(cfg, stateDir, protocol.FileSearchRequest{
		Query:  "readme.md",
		Action: "modified",
	})
	if err != nil {
		t.Fatalf("FindSessionsByFile modified readme: %v", err)
	}
	if modReadme.Total != 0 {
		t.Fatalf("expected 0 modified matches for README.md, got %d", modReadme.Total)
	}
	readReadme, err := FindSessionsByFile(cfg, stateDir, protocol.FileSearchRequest{
		Query:  "readme.md",
		Action: "read",
	})
	if err != nil {
		t.Fatalf("FindSessionsByFile read readme: %v", err)
	}
	if readReadme.Total != 1 {
		t.Fatalf("expected 1 read match for README.md, got %d", readReadme.Total)
	}
}
