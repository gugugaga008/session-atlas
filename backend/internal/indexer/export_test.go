package indexer

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const piExportBody = `{"type":"session","version":3,"timestamp":"2026-12-01T00:00:00Z","cwd":"E:\\tools\\demo"}
{"type":"message","id":"u1","message":{"role":"user","timestamp":"2026-12-01T00:01:00Z","content":[{"type":"text","text":"请检查 <script>alert(1)</script> 的转义"}]}}
{"type":"message","id":"a1","message":{"role":"assistant","model":"demo/model","timestamp":"2026-12-01T00:02:00Z","content":[{"type":"thinking","thinking":"先读一下构建脚本"},{"type":"text","text":"我来查看这个文件。"},{"type":"toolCall","id":"call-1","name":"bash","arguments":{"command":"ls -la"}}]}}
{"type":"message","id":"r1","message":{"role":"toolResult","toolCallId":"call-1","toolName":"bash","isError":false,"content":[{"type":"text","text":"total 0"}]}}
`

type exportFixture struct {
	cfg      protocol.Config
	stateDir string
	srcRoot  string
	index    fileMetadataIndex
}

func newExportFixture(t *testing.T) exportFixture {
	t.Helper()
	srcRoot := t.TempDir()
	writeTemp(t, srcRoot, "a.jsonl", piExportBody)
	writeTemp(t, srcRoot, "b.jsonl", `{"type":"session","timestamp":"2026-12-02T00:00:00Z"}`+"\n"+
		`{"type":"message","message":{"role":"user","timestamp":"2026-12-02T00:01:00Z","content":[{"type":"text","text":"第二个会话"}]}}`+"\n")
	writeTemp(t, srcRoot, "c.md", "# 笔记\n\n纯文本无时间戳。\n")

	cfg := protocol.Config{
		DeviceID:    "dev-a",
		DeviceLabel: "本机",
		ArchiveRoot: filepath.Join(t.TempDir(), "archive"),
		Sources: []protocol.Source{
			{ID: "pi-sessions", Agent: "pi", Path: srcRoot},
		},
	}
	stateDir := t.TempDir()

	makeEntry := func(rel string, turns int) fileIndexEntry {
		p := filepath.Join(srcRoot, rel)
		st, err := os.Stat(p)
		if err != nil {
			t.Fatalf("stat %s: %v", rel, err)
		}
		real, err := config.ResolveCanonical(p)
		if err != nil {
			t.Fatalf("canonical %s: %v", rel, err)
		}
		times := scanSessionTimestamps(p, rel, "pi", st.ModTime().UnixNano())
		return fileIndexEntry{
			DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "pi", RelativePath: rel,
			Path: real, Size: st.Size(), MtimeNS: st.ModTime().UnixNano(), Local: true,
			Title: rel, Project: "demo", Turns: turns, Format: FormatOf(rel),
			CreatedMS: times.CreatedMS, LastActivityMS: times.LastActivityMS,
			LastMessageMS: times.LastMessageMS, ActivityMinutes: times.ActivityMinutes,
			TimeFallback: times.Fallback,
		}
	}
	index := fileMetadataIndex{
		SchemaVersion: fileIndexSchemaVersion,
		Sources:       []protocol.IndexSource{{DeviceID: "dev-a", DeviceLabel: "本机", SourceID: "pi-sessions", Agent: "pi", Local: true}},
		Files:         []fileIndexEntry{makeEntry("a.jsonl", 2), makeEntry("b.jsonl", 1), makeEntry("c.md", 0)},
	}
	if err := config.WriteJSONAtomic(filepath.Join(stateDir, "file-index.json"), index, 0o600); err != nil {
		t.Fatalf("write index: %v", err)
	}
	return exportFixture{cfg: cfg, stateDir: stateDir, srcRoot: srcRoot, index: index}
}

func keyFor(rel string) protocol.SessionKey {
	return protocol.SessionKey{DeviceID: "dev-a", SourceID: "pi-sessions", RelativePath: rel}
}

func TestExportJSONLMarkdownHTMLAndCSV(t *testing.T) {
	f := newExportFixture(t)

	jsonlDir := t.TempDir()
	result, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "jsonl", OutDir: jsonlDir,
	})
	if err != nil {
		t.Fatalf("export jsonl: %v", err)
	}
	if result.Count != 1 {
		t.Fatalf("jsonl count = %d", result.Count)
	}
	copied, err := os.ReadFile(result.Items[0].Dest)
	if err != nil {
		t.Fatalf("read copied jsonl: %v", err)
	}
	if string(copied) != piExportBody {
		t.Errorf("jsonl copy is not byte-identical")
	}

	mdDir := t.TempDir()
	result, err = ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "md", Granularity: "full", OutDir: mdDir,
	})
	if err != nil {
		t.Fatalf("export md: %v", err)
	}
	md, err := os.ReadFile(result.Items[0].Dest)
	if err != nil {
		t.Fatalf("read md: %v", err)
	}
	text := string(md)
	if !strings.Contains(text, "# ") || !strings.Contains(text, "先读一下构建脚本") {
		t.Errorf("full markdown missing title/thinking: %s", text)
	}
	if !strings.Contains(text, "### Tool: bash") || !strings.Contains(text, "ls -la") {
		t.Errorf("full markdown missing tool input")
	}

	compactDir := t.TempDir()
	result, err = ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "md", Granularity: "compact", OutDir: compactDir,
	})
	if err != nil {
		t.Fatalf("export compact md: %v", err)
	}
	compact, _ := os.ReadFile(result.Items[0].Dest)
	compactText := string(compact)
	if strings.Contains(compactText, "先读一下构建脚本") {
		t.Errorf("compact markdown must omit thinking")
	}
	if !strings.Contains(compactText, "工具：bash") {
		t.Errorf("compact markdown must list tool names: %s", compactText)
	}

	htmlDir := t.TempDir()
	result, err = ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "html", OutDir: htmlDir,
	})
	if err != nil {
		t.Fatalf("export html: %v", err)
	}
	htmlBytes, _ := os.ReadFile(result.Items[0].Dest)
	htmlText := string(htmlBytes)
	if strings.Contains(htmlText, "<script>alert(1)</script>") {
		t.Errorf("html export must escape user content")
	}
	if !strings.Contains(htmlText, "&lt;script&gt;") {
		t.Errorf("html export must contain escaped user content: %s", htmlText)
	}
	if !strings.Contains(htmlText, "color-scheme: light dark") {
		t.Errorf("html export must be light/dark adaptive")
	}

	csvDir := t.TempDir()
	result, err = ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{SelectAllMatching: true, Format: "csv", OutDir: csvDir})
	if err != nil {
		t.Fatalf("export csv: %v", err)
	}
	if result.Count != 1 || result.Items[0].Format != "csv" {
		t.Fatalf("csv result = %+v", result)
	}
	raw, _ := os.ReadFile(result.Items[0].Dest)
	if len(raw) < 3 || raw[0] != 0xEF || raw[1] != 0xBB || raw[2] != 0xBF {
		t.Errorf("csv must start with a UTF-8 BOM")
	}
	csvText := string(raw)
	if !strings.Contains(csvText, "agent,device_label,local,recovered,title") {
		t.Errorf("csv header missing: %s", csvText)
	}
	if !strings.Contains(csvText, "a.jsonl") {
		t.Errorf("csv must list every matched session")
	}
}

func TestExportDecompressesDSHZstdByDefault(t *testing.T) {
	f := newExportFixture(t)
	// Add a compressed DSH transcript to the source + index.
	body := `{"type":"session","timestamp":"2026-12-03T00:00:00Z"}` + "\n" +
		`{"type":"user/message","timestamp":"2026-12-03T00:01:00Z","data":{"content":[{"type":"text","text":"压缩文本"}]}}` + "\n"
	p := filepath.Join(f.srcRoot, "dsh.jsonl.zstd")
	out, err := os.Create(p)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	encoder, _ := zstd.NewWriter(out)
	if _, err := encoder.Write([]byte(body)); err != nil {
		t.Fatalf("zstd write: %v", err)
	}
	encoder.Close()
	out.Close()
	st, _ := os.Stat(p)
	real, _ := config.ResolveCanonical(p)
	times := scanSessionTimestamps(p, "dsh.jsonl.zstd", "deepseek-harness", st.ModTime().UnixNano())
	entry := fileIndexEntry{
		DeviceID: "dev-a", SourceID: "pi-sessions", Agent: "deepseek-harness", RelativePath: "dsh.jsonl.zstd",
		Path: real, Size: st.Size(), MtimeNS: st.ModTime().UnixNano(), Local: true,
		Title: "DSH 压缩", Turns: 1, Format: "jsonl",
		CreatedMS: times.CreatedMS, LastActivityMS: times.LastActivityMS,
		LastMessageMS: times.LastMessageMS, ActivityMinutes: times.ActivityMinutes,
	}
	cfgIndex := f.index
	cfgIndex.Files = append(cfgIndex.Files, entry)
	if err := config.WriteJSONAtomic(filepath.Join(f.stateDir, "file-index.json"), cfgIndex, 0o600); err != nil {
		t.Fatalf("rewrite index: %v", err)
	}

	decompressedDir := t.TempDir()
	result, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("dsh.jsonl.zstd")}, Format: "jsonl", OutDir: decompressedDir,
	})
	if err != nil {
		t.Fatalf("export zstd: %v", err)
	}
	if !strings.HasSuffix(result.Items[0].Dest, ".jsonl") {
		t.Errorf("default export must decompress to .jsonl, got %s", result.Items[0].Dest)
	}
	decoded, _ := os.ReadFile(result.Items[0].Dest)
	if !strings.Contains(string(decoded), "压缩文本") {
		t.Errorf("decompressed export must be readable JSONL")
	}

	keepFalse := false
	rawDir := t.TempDir()
	result, err = ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("dsh.jsonl.zstd")}, Format: "jsonl",
		DecompressZstd: &keepFalse, OutDir: rawDir,
	})
	if err != nil {
		t.Fatalf("export raw zstd: %v", err)
	}
	if !strings.HasSuffix(result.Items[0].Dest, ".jsonl.zstd") {
		t.Errorf("opt-out export must keep .jsonl.zstd, got %s", result.Items[0].Dest)
	}
}

func TestExportNeverOverwritesAndArchivesManifest(t *testing.T) {
	f := newExportFixture(t)
	dir := t.TempDir()
	req := protocol.ExportSessionsRequest{Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "jsonl", OutDir: dir}

	first, err := ExportSessions(f.cfg, f.stateDir, req)
	if err != nil {
		t.Fatalf("first export: %v", err)
	}
	if _, err := os.Stat(first.ManifestPath); err != nil {
		t.Fatalf("manifest missing: %v", err)
	}
	second, err := ExportSessions(f.cfg, f.stateDir, req)
	if err != nil {
		t.Fatalf("second export: %v", err)
	}
	if second.Items[0].Dest == first.Items[0].Dest {
		t.Errorf("second export overwrote the first file: %s", second.Items[0].Dest)
	}
	if !strings.Contains(second.Items[0].Dest, "-1") {
		t.Errorf("collision suffix missing: %s", second.Items[0].Dest)
	}
	if second.PreviousManifest == "" {
		t.Fatalf("previous manifest was not archived")
	}
	if _, err := os.Stat(second.PreviousManifest); err != nil {
		t.Errorf("archived manifest missing: %v", err)
	}
	if filepath.Base(second.PreviousManifest) == "manifest.json" {
		t.Errorf("previous manifest must be renamed with a timestamp")
	}
}

func TestExportRejectsProtectedDirectories(t *testing.T) {
	f := newExportFixture(t)
	req := protocol.ExportSessionsRequest{Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "jsonl"}

	for _, outDir := range []string{
		f.srcRoot,
		filepath.Join(f.srcRoot, "nested"),
		f.stateDir,
		f.cfg.ArchiveRoot,
		filepath.Join(f.cfg.ArchiveRoot, "latest"),
		filepath.Join(f.cfg.ArchiveRoot, "recovered", "pi-sessions"),
	} {
		req.OutDir = outDir
		if _, err := ExportSessions(f.cfg, f.stateDir, req); err == nil {
			t.Errorf("export into protected dir %q must be rejected", outDir)
		}
	}
	if _, err := os.Stat(filepath.Join(f.srcRoot, "nested")); !os.IsNotExist(err) {
		t.Errorf("rejected export must not create directories inside the source tree")
	}
}

func TestExportSelectAllMatchingHonoursExclusions(t *testing.T) {
	f := newExportFixture(t)
	dir := t.TempDir()
	result, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		SelectAllMatching: true,
		Filter:            &protocol.SessionListRequest{IncludeAux: true},
		ExcludedKeys:      []protocol.SessionKey{keyFor("c.md")},
		Format:            "jsonl",
		OutDir:            dir,
	})
	if err != nil {
		t.Fatalf("export all matching: %v", err)
	}
	if result.Count != 2 {
		t.Fatalf("select-all matched %d rows, want 2", result.Count)
	}
	for _, item := range result.Items {
		if item.RelativePath == "c.md" {
			t.Errorf("excluded session leaked into the export")
		}
	}
}

func TestExportRejectsUnindexedKey(t *testing.T) {
	f := newExportFixture(t)
	dir := t.TempDir()
	result, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys:   []protocol.SessionKey{keyFor("../escape.jsonl")},
		Format: "jsonl",
		OutDir: dir,
	})
	if err != nil {
		t.Fatalf("export: %v", err)
	}
	if len(result.Failures) != 1 || result.Count != 0 {
		t.Errorf("unindexed key must fail without writing: %+v", result)
	}
}

func TestExportRejectsRelativeOutDirAndUnknownFormat(t *testing.T) {
	f := newExportFixture(t)
	if _, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "jsonl", OutDir: "relative/dir",
	}); err == nil {
		t.Errorf("relative out dir must be rejected")
	}
	if _, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl")}, Format: "pdf", OutDir: t.TempDir(),
	}); err == nil {
		t.Errorf("unknown format must be rejected")
	}
}

func TestExportLeavesSourceTreeUntouched(t *testing.T) {
	f := newExportFixture(t)
	before, err := os.ReadDir(f.srcRoot)
	if err != nil {
		t.Fatalf("read source: %v", err)
	}
	if _, err := ExportSessions(f.cfg, f.stateDir, protocol.ExportSessionsRequest{
		Keys: []protocol.SessionKey{keyFor("a.jsonl"), keyFor("c.md")}, Format: "md", OutDir: t.TempDir(),
	}); err != nil {
		t.Fatalf("export: %v", err)
	}
	after, err := os.ReadDir(f.srcRoot)
	if err != nil {
		t.Fatalf("read source: %v", err)
	}
	if len(before) != len(after) {
		t.Fatalf("export wrote into the source directory: %d -> %d entries", len(before), len(after))
	}
}

func TestDefaultExportDirIsTimestampedAndAbsolute(t *testing.T) {
	t.Setenv("SESSION_ATLAS_EXPORT_DIR", "")
	dir, err := DefaultExportDir()
	if err != nil {
		t.Fatalf("default export dir: %v", err)
	}
	if !filepath.IsAbs(dir) {
		t.Errorf("default export dir must be absolute: %s", dir)
	}
	if !strings.Contains(filepath.Base(dir), "session-atlas-export-") {
		t.Errorf("default export dir must carry the documented prefix: %s", dir)
	}
}

func TestDefaultExportDirUsesConfiguredBase(t *testing.T) {
	base := t.TempDir()
	t.Setenv("SESSION_ATLAS_EXPORT_DIR", "  "+base+"  ")

	dir, err := DefaultExportDir()
	if err != nil {
		t.Fatalf("configured export dir: %v", err)
	}
	if filepath.Dir(dir) != filepath.Clean(base) {
		t.Errorf("export dir used base %q, want %q", filepath.Dir(dir), filepath.Clean(base))
	}
	if !strings.Contains(filepath.Base(dir), "session-atlas-export-") {
		t.Errorf("configured export dir must carry the timestamped prefix: %s", dir)
	}
}

func TestDefaultExportDirTreatsWhitespaceOverrideAsUnset(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		t.Skip("home directory unavailable")
	}
	expectedBase := home
	downloads := filepath.Join(home, "Downloads")
	if st, statErr := os.Stat(downloads); statErr == nil && st.IsDir() {
		expectedBase = downloads
	}
	t.Setenv("SESSION_ATLAS_EXPORT_DIR", "   ")

	dir, err := DefaultExportDir()
	if err != nil {
		t.Fatalf("default export dir with whitespace override: %v", err)
	}
	if filepath.Dir(dir) != filepath.Clean(expectedBase) {
		t.Errorf("whitespace override must preserve the default base: got %q, want %q", filepath.Dir(dir), expectedBase)
	}
}

func TestDefaultExportDirRejectsRelativeOverride(t *testing.T) {
	t.Setenv("SESSION_ATLAS_EXPORT_DIR", "relative/export")

	dir, err := DefaultExportDir()
	if err == nil {
		t.Fatalf("relative export override must be rejected, got %q", dir)
	}
	if dir != "" {
		t.Errorf("failed export dir lookup must return an empty path, got %q", dir)
	}
	if !strings.Contains(err.Error(), "SESSION_ATLAS_EXPORT_DIR") || !strings.Contains(err.Error(), "绝对路径") {
		t.Errorf("relative override error must explain the contract: %v", err)
	}
}
