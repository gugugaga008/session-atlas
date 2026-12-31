package indexer

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

func TestAntigravityParserUpgradeRebuildsUnchangedCaches(t *testing.T) {
	const wantUserText = "Print <USER_REQUEST> literally."
	for _, sqliteOnly := range []bool{false, true} {
		name := "legacy-json-and-sqlite"
		if sqliteOnly {
			name = "legacy-sqlite-only"
		}
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			source := filepath.Join(root, "brain")
			rel := "11111111-2222-3333-4444-555555555555/.system_generated/logs/transcript.jsonl"
			p := writeTemp(t, source, rel, joinJSONL(
				`{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","content":"<USER_REQUEST>Print <USER_REQUEST> literally.</USER_REQUEST><ADDITIONAL_METADATA>clock</ADDITIONAL_METADATA>"}`,
				`{"step_index":1,"source":"MODEL","type":"GENERIC","content":"Command output: orphan result"}`,
				`{"step_index":2,"source":"MODEL","type":"PLANNER_RESPONSE","content":"Done."}`,
			))
			cfg := protocol.Config{DeviceID: "dev", Sources: []protocol.Source{{ID: "ag-brain", Agent: "antigravity", Path: source, Required: true}}}
			state := filepath.Join(root, "state")
			if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
				t.Fatal(err)
			}
			before, err := os.Stat(p)
			if err != nil {
				t.Fatal(err)
			}
			// Simulate the previous release's caches with the original transcript
			// untouched. Both cache layers must reject their old version markers.
			index, err := loadFileIndex(state)
			if err != nil {
				t.Fatal(err)
			}
			index.SchemaVersion = 6
			index.Files[0].Title = "stale title"
			index.Files[0].Turns = 3
			index.Files[0].HasToolCalls = false
			indexPath := filepath.Join(state, "file-index.json")
			if err := config.WriteJSONAtomic(indexPath, index, 0600); err != nil {
				t.Fatal(err)
			}
			if sqliteOnly {
				if err := os.Remove(indexPath); err != nil {
					t.Fatal(err)
				}
			}
			db, err := openIndexDB(state)
			if err != nil {
				t.Fatal(err)
			}
			for _, stmt := range []string{
				`UPDATE meta SET value = '8' WHERE key = 'schema_version'`,
				`UPDATE sessions SET parse_version = 8, title = 'stale title', turns = 3, has_tool_calls = 0`,
				`UPDATE messages SET role = 'assistant', text_content = 'stale raw output'`,
				`UPDATE messages_fts SET raw_text = 'stalecontextneedle'`,
			} {
				if _, err := db.Exec(stmt); err != nil {
					db.Close()
					t.Fatal(err)
				}
			}
			db.Close()

			_, snapshot, err := RebuildMetadataSnapshot(context.Background(), cfg, state, nil)
			if err != nil {
				t.Fatal(err)
			}
			if len(snapshot.parsed) != 1 || len(snapshot.index.Files) != 1 {
				t.Fatalf("upgrade failed to reparse unchanged transcript: %+v", snapshot)
			}
			entry := snapshot.index.Files[0]
			if entry.Title != wantUserText || entry.Turns != 2 || !entry.HasToolCalls {
				t.Fatalf("stale metadata survived upgrade: %+v", entry)
			}
			handoff := BackgroundIndexContext(context.Background())
			if _, changed, err := snapshot.SyncSQLite(handoff, cfg, state); err != nil || len(changed) != 1 {
				t.Fatalf("upgrade sync: %v %v", changed, err)
			}
			assertNoTranscriptReads(t, handoff)
			preview, err := loadSQLitePreviewTurns(state, enrichmentKey(entry), 0, 100)
			if err != nil {
				t.Fatal(err)
			}
			if len(preview.Turns) != 3 || preview.Turns[0].Text != wantUserText || preview.Turns[1].Role != "tool" || preview.Turns[1].ToolOutput != "Command output: orphan result" || preview.Turns[2].Text != "Done." {
				t.Fatalf("stale preview survived upgrade: %+v", preview.Turns)
			}
			persisted, err := loadFileIndex(state)
			if err != nil || persisted.SchemaVersion != 7 {
				t.Fatalf("JSON cache did not upgrade to v7: %+v, %v", persisted, err)
			}
			readDB, err := OpenReadOnlyIndexDB(state)
			if err != nil {
				t.Fatal(err)
			}
			defer readDB.Close()
			var stale int
			if err := readDB.QueryRow(`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH 'stalecontextneedle'`).Scan(&stale); err != nil || stale != 0 {
				t.Fatalf("stale FTS hits after upgrade: %d, %v", stale, err)
			}
			var schemaVersion string
			if err := readDB.QueryRow(`SELECT value FROM meta WHERE key = 'schema_version'`).Scan(&schemaVersion); err != nil || schemaVersion != "9" {
				t.Fatalf("SQLite cache did not upgrade to v9: %q, %v", schemaVersion, err)
			}
			var parseVersion int
			if err := readDB.QueryRow(`SELECT parse_version FROM sessions`).Scan(&parseVersion); err != nil || parseVersion != 9 {
				t.Fatalf("SQLite session did not upgrade to v9: %d, %v", parseVersion, err)
			}
			ctx := BackgroundIndexContext(context.Background())
			_, warm, err := RebuildMetadataSnapshot(ctx, cfg, state, nil)
			if err != nil || len(warm.parsed) != 0 {
				t.Fatalf("warm scan reparsed after upgrade: %v", err)
			}
			if _, changed, err := warm.SyncSQLite(ctx, cfg, state); err != nil || len(changed) != 0 {
				t.Fatalf("warm sync after upgrade: %v %v", changed, err)
			}
			assertNoTranscriptReads(t, ctx)
			after, err := os.Stat(p)
			if err != nil || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) {
				t.Fatalf("source changed during upgrade: %v", err)
			}
		})
	}
}
