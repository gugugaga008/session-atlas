package indexer

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"sessionatlas/internal/protocol"
)

func startupFixture(t *testing.T) (protocol.Config, string, string) {
	t.Helper()
	root := t.TempDir()
	source := filepath.Join(root, "pi")
	p := writeTemp(t, source, "project/session.jsonl", joinJSONL(
		`{"type":"session","version":3,"cwd":"C:\\work\\project","timestamp":"2026-01-01T00:00:00Z"}`,
		`{"type":"message","timestamp":"2026-01-02T03:04:00Z","message":{"role":"user","content":"originalneedle"}}`,
		`{"type":"message","timestamp":"2026-01-03T04:05:00Z","message":{"role":"assistant","content":[{"type":"text","text":"answer"},{"type":"toolCall","id":"c1","name":"Edit","arguments":{"path":"main.go"}}]}}`,
	))
	cfg := protocol.Config{DeviceID: "dev", DeviceLabel: "Local", Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source, Required: true}}}
	return cfg, filepath.Join(root, "state"), p
}

func assertNoTranscriptReads(t *testing.T, ctx context.Context) {
	t.Helper()
	if budget := ctx.Value(indexBudgetKey{}).(*indexReadBudget); !budget.next.IsZero() {
		t.Fatal("unchanged transcript reached the source reader")
	}
}

func TestWarmStartupSkipsParsingReadsAndCacheWrites(t *testing.T) {
	cfg, state, _ := startupFixture(t)
	info, cold, err := RebuildMetadataSnapshot(context.Background(), cfg, state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(cold.parsed) != 1 {
		t.Fatal("cold scan did not parse the transcript")
	}
	// A fresh budget during the handoff proves SQLite uses the supplied parse.
	handoff := BackgroundIndexContext(context.Background())
	rev, changed, err := cold.SyncSQLite(handoff, cfg, state)
	if err != nil || len(changed) != 1 {
		t.Fatalf("cold sync: %v %v", changed, err)
	}
	assertNoTranscriptReads(t, handoff)
	cached := map[string]os.FileInfo{}
	for _, name := range []string{"file-index.json", "agentsview-sources.toml", sqliteIndexFileName} {
		st, err := os.Stat(filepath.Join(state, name))
		if err != nil {
			t.Fatal(err)
		}
		cached[name] = st
	}
	ctx := BackgroundIndexContext(context.Background())
	nextInfo, warm, err := RebuildMetadataSnapshot(ctx, cfg, state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(info, nextInfo) || len(warm.parsed) != 0 {
		t.Fatalf("warm scan changed metadata or reparsed: %+v", nextInfo)
	}
	nextRev, changed, err := warm.SyncSQLite(ctx, cfg, state)
	if err != nil || nextRev != rev || len(changed) != 0 {
		t.Fatalf("warm sync: rev=%d changed=%v err=%v", nextRev, changed, err)
	}
	assertNoTranscriptReads(t, ctx)
	for name, before := range cached {
		after, err := os.Stat(filepath.Join(state, name))
		if err != nil {
			t.Fatal(err)
		}
		if !os.SameFile(before, after) || !before.ModTime().Equal(after.ModTime()) {
			t.Fatalf("no-op rewrote %s", name)
		}
	}
}

func TestWarmStartupRecoversMissingOrCorruptJSONFromSQLite(t *testing.T) {
	for _, corrupt := range []bool{false, true} {
		t.Run(map[bool]string{false: "missing", true: "corrupt"}[corrupt], func(t *testing.T) {
			cfg, state, _ := startupFixture(t)
			if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
				t.Fatal(err)
			}
			indexPath := filepath.Join(state, "file-index.json")
			if corrupt {
				if err := os.WriteFile(indexPath, []byte("broken"), 0600); err != nil {
					t.Fatal(err)
				}
			} else if err := os.Remove(indexPath); err != nil {
				t.Fatal(err)
			}
			ctx := BackgroundIndexContext(context.Background())
			info, snapshot, err := RebuildMetadataSnapshot(ctx, cfg, state, nil)
			if err != nil || info.LocalFiles != 1 || len(snapshot.parsed) != 0 {
				t.Fatalf("cache recovery: info=%+v err=%v", info, err)
			}
			if _, _, err := snapshot.SyncSQLite(ctx, cfg, state); err != nil {
				t.Fatal(err)
			}
			assertNoTranscriptReads(t, ctx)
			if snapshot.index.Files[0].Title != "originalneedle" {
				t.Fatal("lost enrichment during recovery")
			}
		})
	}
}

func TestIncrementalChangesDeletesAndFTSLookupUpgrade(t *testing.T) {
	cfg, state, p := startupFixture(t)
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	// Simulate the previous release: keep FTS and sessions but remove the lookup.
	db, err := openIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{`DROP TABLE fts_rows`, `DELETE FROM meta WHERE key = 'fts_lookup_version'`} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	ctx := BackgroundIndexContext(context.Background())
	_, snapshot, err := RebuildMetadataSnapshot(ctx, cfg, state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, changed, err := snapshot.SyncSQLite(ctx, cfg, state); err != nil || len(changed) != 0 {
		t.Fatalf("migration reparsed: %v %v", changed, err)
	}
	assertNoTranscriptReads(t, ctx)
	db, err = openIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	var ftsCount, lookupCount int
	db.QueryRow(`SELECT COUNT(*) FROM messages_fts`).Scan(&ftsCount)
	db.QueryRow(`SELECT COUNT(*) FROM fts_rows`).Scan(&lookupCount)
	db.Close()
	if ftsCount == 0 || ftsCount != lookupCount {
		t.Fatalf("FTS lookup backfill: %d/%d", ftsCount, lookupCount)
	}
	body, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	oldStat, _ := os.Stat(p)
	// Same byte length, different mtime must still reparse/reindex.
	body = []byte(strings.ReplaceAll(string(body), "originalneedle", "replacedneedle"))
	if err := os.WriteFile(p, body, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, time.Now(), oldStat.ModTime().Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	_, _, changed, err := RebuildFileIndexWithChanges(cfg, state, nil)
	if err != nil || len(changed) != 1 {
		t.Fatalf("changed session: %v %v", changed, err)
	}
	for query, want := range map[string]int{"originalneedle": 0, "replacedneedle": 1} {
		result, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: query, SearchMode: "fulltext"})
		if err != nil || result.Total != want {
			t.Fatalf("query %s: %+v %v", query, result, err)
		}
	}
	if err := os.Remove(p); err != nil {
		t.Fatal(err)
	}
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	db, err = openIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, table := range []string{"sessions", "messages", "messages_fts", "fts_rows", "session_files"} {
		var count int
		if err := db.QueryRow("SELECT COUNT(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("orphan rows in %s: %d %v", table, count, err)
		}
	}
}

func TestSnapshotDoesNotStampStaleOrFailedParses(t *testing.T) {
	cfg, state, p := startupFixture(t)
	_, snapshot, err := RebuildMetadataSnapshot(context.Background(), cfg, state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("changed after snapshot"), 0600); err != nil {
		t.Fatal(err)
	}
	if rev, changed, err := snapshot.SyncSQLite(context.Background(), cfg, state); err != nil || rev != 0 || len(changed) != 0 {
		t.Fatalf("stale snapshot indexed: %d %v %v", rev, changed, err)
	}
	// An explicit read failure is retryable and must not create an empty success row.
	e := snapshot.index.Files[0]
	if err := os.Remove(p); err != nil {
		t.Fatal(err)
	}
	if _, changed, err := syncSQLiteIndex(state, []fileIndexEntry{e}, nil); err != nil || len(changed) != 0 {
		t.Fatalf("missing file indexed: %v %v", changed, err)
	}
}

func TestBackgroundIndexCancellationPreservesCache(t *testing.T) {
	cfg, state, _ := startupFixture(t)
	if _, err := RebuildMetadataIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(filepath.Join(state, "file-index.json"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(BackgroundIndexContext(context.Background()))
	cancel()
	if _, _, err := RebuildMetadataSnapshot(ctx, cfg, state, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled scan: %v", err)
	}
	after, _ := os.ReadFile(filepath.Join(state, "file-index.json"))
	if string(before) != string(after) {
		t.Fatal("cancelled scan replaced metadata")
	}
	if _, _, err := SyncSQLiteFromFileIndex(ctx, cfg, state); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled sync: %v", err)
	}
}

func TestFullParserCollectsTimestampModelInSamePass(t *testing.T) {
	_, _, p := startupFixture(t)
	parsed, err := parseSessionFileFull(p, "session.jsonl", "pi")
	if err != nil {
		t.Fatal(err)
	}
	st, _ := os.Stat(p)
	want := scanSessionTimestamps(p, "session.jsonl", "pi", st.ModTime().UnixNano())
	got := parsed.timestamps.result(st.ModTime().UnixNano())
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("timestamp model: got %+v want %+v", got, want)
	}
}

func TestPiAgentAliasUsesPiParser(t *testing.T) {
	_, _, p := startupFixture(t)
	pi, err := parseSessionFileFull(p, "session.jsonl", "pi")
	if err != nil {
		t.Fatal(err)
	}
	alias, err := parseSessionFileFull(p, "session.jsonl", "pi-agent")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(pi, alias) || canonicalAgent("pi-agent") != "pi" {
		t.Fatal("pi-agent alias differs from pi")
	}
}
