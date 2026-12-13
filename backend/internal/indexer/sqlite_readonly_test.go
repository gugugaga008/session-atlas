package indexer

import (
	"sessionatlas/internal/protocol"
	"testing"
)

func TestSearchAndPreviewNeverMigrateOrResetIndex(t *testing.T) {
	cfg, state, _ := startupFixture(t)
	if _, err := RebuildFileIndex(cfg, state, nil); err != nil {
		t.Fatal(err)
	}
	db, err := openIndexDB(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// A read request during an upgrade must not run ensureIndexSchema, which
	// would delete all cached messages when it sees an earlier version marker.
	if _, err := db.Exec(`UPDATE meta SET value = '5' WHERE key = 'schema_version'`); err != nil {
		t.Fatal(err)
	}
	result, err := ListSessions(cfg, state, protocol.SessionListRequest{Query: "originalneedle", SearchMode: "fulltext"})
	if err != nil || result.Total != 1 {
		t.Fatalf("read-only search: %+v %v", result, err)
	}
	preview, err := loadSQLitePreviewTurns(state, "dev|pi-sessions|project/session.jsonl", 0, 100)
	if err != nil || preview.TotalTurns == 0 {
		t.Fatalf("read-only preview: %+v %v", preview, err)
	}
	var version string
	if err := db.QueryRow(`SELECT value FROM meta WHERE key = 'schema_version'`).Scan(&version); err != nil || version != "5" {
		t.Fatalf("read endpoint changed schema version: %s %v", version, err)
	}
}
