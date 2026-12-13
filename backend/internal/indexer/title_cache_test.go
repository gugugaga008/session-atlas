package indexer

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestCompanionTitleChangeDoesNotReparseConversationOrRewriteFTS(t *testing.T) {
	root := t.TempDir()
	const uuid = "12345678-1234-1234-1234-123456789abc"
	conversations := filepath.Join(root, "antigravity", "conversations")
	brain := filepath.Join(root, "antigravity", "brain")
	writeTemp(t, conversations, uuid+".jsonl", joinJSONL(
		`{"source":"USER_EXPLICIT","type":"USER_INPUT","content":"question","created_at":"2026-01-01T00:00:00Z"}`,
		`{"source":"MODEL","type":"PLANNER_RESPONSE","content":"answer","created_at":"2026-01-01T00:01:00Z"}`,
	))
	companion := writeTemp(t, brain, uuid+"/task.md", "# Original title\n")
	cfg := protocol.Config{DeviceID: "dev", Sources: []protocol.Source{{ID: "ag-conversations", Agent: "antigravity", Path: conversations}, {ID: "ag-brain", Agent: "antigravity", Path: brain}}}
	state := filepath.Join(root, "state")
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	key := "dev|ag-conversations|" + uuid + ".jsonl"
	rowID := func() int64 {
		db, err := OpenReadOnlyIndexDB(state)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		var id int64
		if err := db.QueryRow(`SELECT MIN(fts_rowid) FROM fts_rows WHERE session_key = ?`, key).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	before := rowID()
	if err := os.WriteFile(companion, []byte("# Updated companion title\n"), 0600); err != nil {
		t.Fatal(err)
	}
	_, snapshot, err := RebuildMetadataSnapshot(context.Background(), cfg, state, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, reparsed := snapshot.parsed[key]; reparsed {
		t.Fatal("title dependency change reparsed unchanged conversation")
	}
	if _, _, err := snapshot.SyncSQLite(context.Background(), cfg, state); err != nil {
		t.Fatal(err)
	}
	if after := rowID(); after != before {
		t.Fatal("metadata-only title update rewrote FTS messages")
	}
	db, err := OpenReadOnlyIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var title string
	if err := db.QueryRow(`SELECT title FROM sessions WHERE session_key = ?`, key).Scan(&title); err != nil || title != "Updated companion title" {
		t.Fatalf("cached title not refreshed: %q %v", title, err)
	}
	ctx := BackgroundIndexContext(context.Background())
	if _, _, err := RebuildMetadataSnapshot(ctx, cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	assertNoTranscriptReads(t, ctx)
}
