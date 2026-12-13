package indexer

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/protocol"
)

func writeIndexFixture(t *testing.T, index fileMetadataIndex) string {
	t.Helper()
	dir := t.TempDir()
	raw, err := json.Marshal(index)
	if err != nil {
		t.Fatalf("marshal index: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "file-index.json"), raw, 0o644); err != nil {
		t.Fatalf("write index: %v", err)
	}
	return dir
}

func fixtureIndex(now int64) fileMetadataIndex {
	return fileMetadataIndex{
		SchemaVersion: fileIndexSchemaVersion,
		Sources: []protocol.IndexSource{
			{DeviceID: "dev-a", DeviceLabel: "本机", SourceID: "pi-sessions", Agent: "pi", Local: true},
			{DeviceID: "dev-b", DeviceLabel: "远端笔记本", SourceID: "claude-projects", Agent: "claude"},
		},
		Files: []fileIndexEntry{
			{DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "pi", RelativePath: "a.jsonl", Title: "构建", Project: "session-atlas", Turns: 4, Size: 2048, MtimeNS: now - 1000, Local: true, HasToolCalls: true, HasThinking: true, Format: "jsonl"},
			{DeviceID: "dev-b", SourceID: "claude-projects", Agent: "claude", RelativePath: "b.jsonl", Title: "空会话", Project: "demo-app", Turns: 0, Size: 4096, MtimeNS: now - 2000, Format: "jsonl"},
			{DeviceID: "dev-b", SourceID: "claude-projects", Agent: "claude", RelativePath: "c.jsonl", Title: "单条", Project: "demo-app", Turns: 1, Size: 1024, MtimeNS: now - 3600*1e9, Format: "markdown"},
			{DeviceID: "dev-a", SourceID: "recovered-codex-sessions", Agent: "codex", RelativePath: "x.db", Title: "原始库", Project: "", Turns: 9, Size: 100, MtimeNS: now - 100, Local: true, Recovered: true, Auxiliary: true, Format: "binary"},
			{DeviceID: "dev-a", SourceID: "dsh-sessions", Agent: "deepseek-harness", RelativePath: "d.jsonl", Title: "日报", Project: "bili-duty", Turns: 2, Size: 512, MtimeNS: now - 30*3600*1e9, Local: true, HasThinking: true, Format: "jsonl"},
		},
	}
}

func listFixture(t *testing.T, dir string, req protocol.SessionListRequest) *protocol.SessionListResult {
	t.Helper()
	result, err := ListSessions(protocol.Config{DeviceID: "dev-a", DeviceLabel: "本机"}, dir, req)
	if err != nil {
		t.Fatalf("list sessions: %v", err)
	}
	return result
}

func titlesOf(result *protocol.SessionListResult) []string {
	out := []string{}
	for _, session := range result.Sessions {
		out = append(out, session.Title)
	}
	return out
}

func TestListSessionsHidesAuxiliaryAndEmptyByDefault(t *testing.T) {
	dir := writeIndexFixture(t, fixtureIndex(nowNanos()))
	result := listFixture(t, dir, protocol.SessionListRequest{})
	if result.Total != 4 {
		t.Fatalf("default total = %d, want 4 (auxiliary .db hidden)", result.Total)
	}
	for _, session := range result.Sessions {
		if session.Auxiliary {
			t.Errorf("auxiliary row leaked into the default list")
		}
	}
}

func TestListSessionsMultiDimensionalFilters(t *testing.T) {
	dir := writeIndexFixture(t, fixtureIndex(nowNanos()))

	result := listFixture(t, dir, protocol.SessionListRequest{HideEmpty: true})
	if len(titlesOf(result)) != 3 {
		t.Errorf("hide_empty titles = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{HideEmpty: true, HideSingle: true})
	if len(titlesOf(result)) != 2 {
		t.Errorf("hide_single titles = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{Agents: []string{"pi", "deepseek-harness"}})
	if len(titlesOf(result)) != 2 {
		t.Errorf("agent multi-select titles = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{DeviceScope: "remote"})
	if result.Total != 2 {
		t.Errorf("remote scope total = %d", result.Total)
	}

	result = listFixture(t, dir, protocol.SessionListRequest{DeviceScope: "recovered", IncludeAux: true})
	if result.Total != 1 || result.Sessions[0].Title != "原始库" {
		t.Errorf("recovered scope = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{Formats: []string{"markdown"}})
	if len(titlesOf(result)) != 1 || result.Sessions[0].Title != "单条" {
		t.Errorf("format filter = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{SinceDays: 1})
	if len(titlesOf(result)) != 3 {
		t.Errorf("time window filter = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{OnlyTools: true})
	if result.Total != 1 || result.Sessions[0].Agent != "pi" {
		t.Errorf("only_tools = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{OnlyThinking: true})
	if result.Total != 2 {
		t.Errorf("only_thinking = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{Project: "demo-app"})
	if result.Total != 2 {
		t.Errorf("project filter = %v", titlesOf(result))
	}

	result = listFixture(t, dir, protocol.SessionListRequest{IncludeAux: true, Sort: "project"})
	if result.Total != 5 {
		t.Errorf("include_aux total = %d", result.Total)
	}
}

func TestListSessionsFacetsAreFilterIndependent(t *testing.T) {
	dir := writeIndexFixture(t, fixtureIndex(nowNanos()))
	result := listFixture(t, dir, protocol.SessionListRequest{Agents: []string{"pi"}, HideEmpty: true})
	if result.Facets == nil {
		t.Fatalf("facets missing")
	}
	if result.Facets.Agents["claude"] != 2 || result.Facets.Agents["pi"] != 1 {
		t.Errorf("facet agent counts = %#v", result.Facets.Agents)
	}
	// The only recovered row is an auxiliary .db, so it is not part of the
	// default facet counts until "show auxiliary files" is enabled.
	if result.Facets.Recovered != 0 || result.Facets.Remote != 2 || result.Facets.Local != 2 {
		t.Errorf("facet scopes = %+v", result.Facets)
	}
	if len(result.Facets.Projects) == 0 {
		t.Errorf("project facets missing")
	}
}

func TestListSessionsSortByTurnsAndSize(t *testing.T) {
	dir := writeIndexFixture(t, fixtureIndex(nowNanos()))
	result := listFixture(t, dir, protocol.SessionListRequest{Sort: "turns", IncludeAux: true})
	if result.Sessions[0].Turns < result.Sessions[len(result.Sessions)-1].Turns {
		t.Errorf("turns sort not descending")
	}
	result = listFixture(t, dir, protocol.SessionListRequest{Sort: "size"})
	if result.Sessions[0].Size < result.Sessions[len(result.Sessions)-1].Size {
		t.Errorf("size sort not descending")
	}
}

func TestRebuildFileIndexFiltersMacOSNoise(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	state := filepath.Join(root, "state")
	if err := os.MkdirAll(filepath.Join(source, "nested"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	files := map[string]string{
		"conversation.jsonl":   `{"type":"message","message":{"role":"user","content":"hello"}}`,
		"nested/real.jsonl":    `{"type":"message","message":{"role":"user","content":"nested"}}`,
		".DS_Store":            "finder noise",
		"._conversation.jsonl": "apple double noise",
		"nested/.DS_Store":     "finder noise",
		"Thumbs.db":            "windows thumbnail noise",
		"desktop.ini":          "windows desktop noise",
	}
	for name, body := range files {
		p := filepath.Join(source, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatalf("mkdir parent: %v", err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}
	cfg := protocol.Config{
		DeviceID: "dev-mac", DeviceLabel: "Mac",
		Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source, Required: true}},
	}
	info, err := RebuildFileIndex(cfg, state, nil)
	if err != nil {
		t.Fatalf("rebuild: %v", err)
	}
	if info.LocalFiles != 2 {
		t.Fatalf("local files = %d, want 2 (noise must be filtered)", info.LocalFiles)
	}
	raw, err := os.ReadFile(filepath.Join(state, "file-index.json"))
	if err != nil {
		t.Fatalf("read index: %v", err)
	}
	var index fileMetadataIndex
	if err := json.Unmarshal(raw, &index); err != nil {
		t.Fatalf("unmarshal index: %v", err)
	}
	if len(index.Files) != 2 {
		t.Fatalf("index rows = %d, want 2: %#v", len(index.Files), index.Files)
	}
	for _, entry := range index.Files {
		base := filepath.Base(entry.RelativePath)
		if isNoiseFileName(base) {
			t.Errorf("noise file leaked into index: %s", entry.RelativePath)
		}
	}
}
