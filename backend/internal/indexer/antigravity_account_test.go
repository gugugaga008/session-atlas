package indexer

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"sessionatlas/internal/protocol"
)

func createTestSummaryDB(t *testing.T, root string, entries map[string]string) {
	t.Helper()
	dbPath := filepath.Join(root, "conversation_summaries.db")
	_ = os.Remove(dbPath)
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open summary db: %v", err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT)`); err != nil {
		t.Fatalf("create summary table: %v", err)
	}
	for id, title := range entries {
		if _, err := db.Exec(`INSERT INTO conversation_summaries(conversation_id, title) VALUES (?, ?)`, id, title); err != nil {
			t.Fatalf("insert summary row: %v", err)
		}
	}
}

func createTestStateVSCDB(t *testing.T, dir string, rows map[string]string) string {
	t.Helper()
	dbDir := filepath.Join(dir, "User", "globalStorage")
	if err := os.MkdirAll(dbDir, 0755); err != nil {
		t.Fatalf("mkdir globalStorage: %v", err)
	}
	dbPath := filepath.Join(dbDir, "state.vscdb")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open state.vscdb: %v", err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)`); err != nil {
		t.Fatalf("create ItemTable: %v", err)
	}
	for k, v := range rows {
		if _, err := db.Exec(`INSERT INTO ItemTable(key, value) VALUES (?, ?)`, k, v); err != nil {
			t.Fatalf("insert ItemTable row: %v", err)
		}
	}
	return dbPath
}

func writeAntigravitySessionFiles(t *testing.T, root, uuid, userText string) {
	t.Helper()
	brainDir := filepath.Join(root, "brain", uuid)
	if err := os.MkdirAll(brainDir, 0755); err != nil {
		t.Fatalf("mkdir brain: %v", err)
	}
	taskMD := filepath.Join(brainDir, "task.md")
	if err := os.WriteFile(taskMD, []byte("# Task\n\n"+userText+"\n"), 0644); err != nil {
		t.Fatalf("write task.md: %v", err)
	}
	convDir := filepath.Join(root, "conversations")
	if err := os.MkdirAll(convDir, 0755); err != nil {
		t.Fatalf("mkdir conversations: %v", err)
	}
	pbPath := filepath.Join(convDir, uuid+".pb")
	if err := os.WriteFile(pbPath, []byte("mock-pb-"+uuid), 0644); err != nil {
		t.Fatalf("write .pb: %v", err)
	}
	annDir := filepath.Join(root, "annotations")
	if err := os.MkdirAll(annDir, 0755); err != nil {
		t.Fatalf("mkdir annotations: %v", err)
	}
	annPath := filepath.Join(annDir, uuid+".pbtxt")
	if err := os.WriteFile(annPath, []byte("last_user_view_time { seconds: 1740000000 }\n"), 0644); err != nil {
		t.Fatalf("write .pbtxt: %v", err)
	}
}

func TestDetectAntigravityAccount_JSON_SQLite_Degrade_And_SecretFiltering(t *testing.T) {
	t.Run("app_storage.json normalizes email and skips secrets", func(t *testing.T) {
		dir := t.TempDir()
		payload := map[string]any{
			"oauth_token":   "ya29.a0AfH6SMFakeSecretToken",
			"access_token":  "eyJhbGciOiJSUzI1NiJ9.fake.jwt",
			"refreshToken":  "secret@should-not-be-read.com",
			"cookie":        "sid=alice-cookie@example.com",
			"activeAccount": map[string]any{"email": "  Alice.Dev@Gmail.com  "},
		}
		b, _ := json.Marshal(payload)
		if err := os.WriteFile(filepath.Join(dir, "app_storage.json"), b, 0644); err != nil {
			t.Fatal(err)
		}
		got := detectAntigravityAccountInDir(dir)
		if got != "alice.dev@gmail.com" {
			t.Fatalf("got %q, want %q", got, "alice.dev@gmail.com")
		}
	})

	t.Run("state.vscdb read-only without creating sidecar files", func(t *testing.T) {
		dir := t.TempDir()
		dbPath := createTestStateVSCDB(t, dir, map[string]string{
			"google.oauth.access_token": `{"email":"wrong-secret@example.com","token":"ya29.abc"}`,
			"antigravity.authStatus":    `{"user":{"email":"Bob.Work@Example.com"}}`,
		})
		stBefore, err := os.Stat(dbPath)
		if err != nil {
			t.Fatal(err)
		}
		got := detectAntigravityAccountInDir(dir)
		if got != "bob.work@example.com" {
			t.Fatalf("got %q, want %q", got, "bob.work@example.com")
		}
		stAfter, err := os.Stat(dbPath)
		if err != nil {
			t.Fatal(err)
		}
		if !stBefore.ModTime().Equal(stAfter.ModTime()) || stBefore.Size() != stAfter.Size() {
			t.Fatalf("state.vscdb was modified during read-only detection")
		}
		if _, err := os.Stat(dbPath + "-wal"); !os.IsNotExist(err) {
			t.Fatalf("unexpected WAL file created for external state.vscdb")
		}
	})

	t.Run("env override ANTIGRAVITY_APP_DIR and token rejection", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "app_storage.json"), []byte(`{"userEmail":"env.user@example.com"}`), 0644); err != nil {
			t.Fatal(err)
		}
		t.Setenv("ANTIGRAVITY_APP_DIR", dir)
		if got := detectAntigravityAccount(); got != "env.user@example.com" {
			t.Fatalf("got %q, want %q", got, "env.user@example.com")
		}
		for _, tok := range []string{"eyJhbGciOiJIUzI1NiJ9.a.b", "ya29.secret", "AIzaSyFakeKey", "sk-test-invalid"} {
			if got := normalizeAccountID(tok); got != "" {
				t.Fatalf("token %q should be rejected, got %q", tok, got)
			}
		}
	})

	t.Run("missing or corrupt files silently degrade to empty string", func(t *testing.T) {
		if got := detectAntigravityAccountInDir(filepath.Join(t.TempDir(), "does-not-exist")); got != "" {
			t.Fatalf("expected empty string for missing dir, got %q", got)
		}
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "app_storage.json"), []byte("{not valid json"), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "state.vscdb"), []byte("corrupt sqlite header"), 0644); err != nil {
			t.Fatal(err)
		}
		if got := detectAntigravityAccountInDir(dir); got != "" {
			t.Fatalf("expected empty string for corrupt files, got %q", got)
		}
	})
}

func TestAntigravityAccountBindingSwitchProtectionBackfillAndFilter(t *testing.T) {
	tmp := t.TempDir()
	agRoot := filepath.Join(tmp, "antigravity")
	archiveRoot := filepath.Join(tmp, "archive")
	stateDir := filepath.Join(tmp, "state")

	uuidA := "11111111-1111-1111-1111-111111111111"
	uuidB := "22222222-2222-2222-2222-222222222222"
	uuidUnbound := "33333333-3333-3333-3333-333333333333"

	writeAntigravitySessionFiles(t, agRoot, uuidA, "Alice session notes")
	writeAntigravitySessionFiles(t, agRoot, uuidUnbound, "Unbound historical session")
	createTestSummaryDB(t, agRoot, map[string]string{
		uuidA: "Alice Architecture Review",
	})

	cfg := protocol.Config{
		DeviceID:    "dev-local",
		DeviceLabel: "Local Mac",
		ArchiveRoot: archiveRoot,
		Sources: []protocol.Source{
			{ID: "antigravity", Agent: "antigravity", Path: agRoot},
		},
	}

	origDetect := detectAntigravityAccountFn
	t.Cleanup(func() { detectAntigravityAccountFn = origDetect })

	// Scan 0: Logged out — both historical sessions start unbound.
	detectAntigravityAccountFn = func() string { return "" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("scan 0 (logged out): %v", err)
	}
	idx0, err := loadFileIndex(stateDir)
	if err != nil {
		t.Fatalf("load index 0: %v", err)
	}
	for _, f := range idx0.Files {
		if f.Account != "" {
			t.Fatalf("expected unbound on logged-out scan, got %q for %s", f.Account, f.RelativePath)
		}
	}

	// Scan 1: User logs into Alice; conversation_summaries.db lists uuidA.
	detectAntigravityAccountFn = func() string { return "alice@example.com" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("scan 1 (alice): %v", err)
	}
	idx1, err := loadFileIndex(stateDir)
	if err != nil {
		t.Fatalf("load index 1: %v", err)
	}
	accountByRel := map[string]string{}
	for _, f := range idx1.Files {
		accountByRel[f.RelativePath] = f.Account
	}
	for _, rel := range []string{
		"brain/" + uuidA + "/task.md",
		"conversations/" + uuidA + ".pb",
		"annotations/" + uuidA + ".pbtxt",
	} {
		if accountByRel[rel] != "alice@example.com" {
			t.Fatalf("scan 1: %s account = %q, want alice@example.com", rel, accountByRel[rel])
		}
	}
	if accountByRel["brain/"+uuidUnbound+"/task.md"] != "" {
		t.Fatalf("scan 1: unbound historical session should remain empty, got %q", accountByRel["brain/"+uuidUnbound+"/task.md"])
	}

	if _, _, err := SyncSQLiteFromFileIndex(context.Background(), cfg, stateDir); err != nil {
		t.Fatalf("sync sqlite 1: %v", err)
	}

	// Scan 2: User switches to Bob! conversation_summaries.db now ONLY has uuidB (uuidA vanished).
	time.Sleep(15 * time.Millisecond)
	writeAntigravitySessionFiles(t, agRoot, uuidB, "Bob deployment checklist")
	createTestSummaryDB(t, agRoot, map[string]string{
		uuidB: "Bob Deployment",
	})
	detectAntigravityAccountFn = func() string { return "bob@example.com" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("scan 2 (bob): %v", err)
	}

	idx2, err := loadFileIndex(stateDir)
	if err != nil {
		t.Fatalf("load index 2: %v", err)
	}
	accountByRel = map[string]string{}
	for _, f := range idx2.Files {
		accountByRel[f.RelativePath] = f.Account
	}
	// CRITICAL: Alice's sessions must NOT be cleared or overwritten by Bob.
	for _, rel := range []string{
		"brain/" + uuidA + "/task.md",
		"conversations/" + uuidA + ".pb",
		"annotations/" + uuidA + ".pbtxt",
	} {
		if accountByRel[rel] != "alice@example.com" {
			t.Fatalf("switch-account protection failed: %s account = %q, want alice@example.com", rel, accountByRel[rel])
		}
	}
	// Bob's newly discovered session must bind to Bob.
	for _, rel := range []string{
		"brain/" + uuidB + "/task.md",
		"conversations/" + uuidB + ".pb",
		"annotations/" + uuidB + ".pbtxt",
	} {
		if accountByRel[rel] != "bob@example.com" {
			t.Fatalf("scan 2: %s account = %q, want bob@example.com", rel, accountByRel[rel])
		}
	}
	if accountByRel["brain/"+uuidUnbound+"/task.md"] != "" {
		t.Fatalf("scan 2: unbound session unexpectedly bound to %q", accountByRel["brain/"+uuidUnbound+"/task.md"])
	}

	// Scan 3: User switches back to Alice and summary DB now contains uuidUnbound.
	time.Sleep(15 * time.Millisecond)
	createTestSummaryDB(t, agRoot, map[string]string{
		uuidA:       "Alice Architecture Review",
		uuidUnbound: "Recovered Historical Task",
	})
	detectAntigravityAccountFn = func() string { return "alice@example.com" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatalf("scan 3 (backfill): %v", err)
	}
	idx3, err := loadFileIndex(stateDir)
	if err != nil {
		t.Fatalf("load index 3: %v", err)
	}
	accountByRel = map[string]string{}
	for _, f := range idx3.Files {
		accountByRel[f.RelativePath] = f.Account
	}
	if accountByRel["brain/"+uuidUnbound+"/task.md"] != "alice@example.com" {
		t.Fatalf("switch-back backfill failed: got %q, want alice@example.com", accountByRel["brain/"+uuidUnbound+"/task.md"])
	}
	if accountByRel["brain/"+uuidB+"/task.md"] != "bob@example.com" {
		t.Fatalf("switch-back must preserve Bob's session: got %q", accountByRel["brain/"+uuidB+"/task.md"])
	}

	if _, _, err := SyncSQLiteFromFileIndex(context.Background(), cfg, stateDir); err != nil {
		t.Fatalf("sync sqlite 3: %v", err)
	}

	allRes, err := ListSessions(cfg, stateDir, protocol.SessionListRequest{IncludeAux: true})
	if err != nil {
		t.Fatalf("list all: %v", err)
	}
	if allRes.Facets == nil || len(allRes.Facets.Accounts) != 2 {
		t.Fatalf("expected 2 account facets, got %+v", allRes.Facets)
	}
	if allRes.Facets.Accounts[0].Name != "alice@example.com" || allRes.Facets.Accounts[1].Name != "bob@example.com" {
		t.Fatalf("unexpected account facets order: %+v", allRes.Facets.Accounts)
	}

	bobRes, err := ListSessions(cfg, stateDir, protocol.SessionListRequest{
		Account:    "bob@example.com",
		IncludeAux: true,
	})
	if err != nil {
		t.Fatalf("list bob: %v", err)
	}
	if bobRes.Total == 0 {
		t.Fatalf("expected Bob sessions, got 0")
	}
	for _, s := range bobRes.Sessions {
		if s.Account != "bob@example.com" {
			t.Fatalf("unexpected account in Bob filter: %+v", s)
		}
	}

	qRes, err := ListSessions(cfg, stateDir, protocol.SessionListRequest{
		Query:      "bob@example.com",
		SearchMode: "meta",
		IncludeAux: true,
	})
	if err != nil {
		t.Fatalf("query by account: %v", err)
	}
	if qRes.Total != bobRes.Total {
		t.Fatalf("query by account total = %d, want %d", qRes.Total, bobRes.Total)
	}

	condRes, err := ListSessions(cfg, stateDir, protocol.SessionListRequest{
		Conditions: []protocol.FilterCondition{{Field: "account", Op: "contains", Value: "alice"}},
		IncludeAux: true,
	})
	if err != nil {
		t.Fatalf("condition filter: %v", err)
	}
	if condRes.Total == 0 {
		t.Fatalf("expected matches for account contains alice")
	}
	for _, s := range condRes.Sessions {
		if s.Account != "alice@example.com" {
			t.Fatalf("unexpected account in condition filter: %+v", s)
		}
	}

	preview, err := PreviewSession(cfg, stateDir, protocol.SessionPreviewRequest{
		DeviceID:     "dev-local",
		SourceID:     "antigravity",
		RelativePath: "brain/" + uuidA + "/task.md",
	})
	if err != nil {
		t.Fatalf("preview session: %v", err)
	}
	if preview.Account != "alice@example.com" {
		t.Fatalf("preview.Account = %q, want alice@example.com", preview.Account)
	}
}

func TestAntigravityAccount_UnassignedFilterAndRemoteNotTaggedByLocal(t *testing.T) {
	tmp := t.TempDir()
	localAG := filepath.Join(tmp, "local-ag")
	remoteAG := filepath.Join(tmp, "remote-ag")
	stateDir := filepath.Join(tmp, "state")

	uuidRemote := "55555555-5555-5555-5555-555555555555"
	writeAntigravitySessionFiles(t, remoteAG, uuidRemote, "Remote machine session")
	createTestSummaryDB(t, remoteAG, map[string]string{uuidRemote: "Remote Title"})
	if err := os.MkdirAll(localAG, 0755); err != nil {
		t.Fatal(err)
	}

	origDetect := detectAntigravityAccountFn
	t.Cleanup(func() { detectAntigravityAccountFn = origDetect })
	detectAntigravityAccountFn = func() string { return "local@example.com" }

	cfg := protocol.Config{
		DeviceID:    "dev-local",
		DeviceLabel: "Local",
		ArchiveRoot: filepath.Join(tmp, "archive"),
		Sources:     []protocol.Source{{ID: "antigravity", Agent: "antigravity", Path: localAG}},
	}
	remoteSources := []protocol.IndexSource{{
		DeviceID:    "dev-remote",
		DeviceLabel: "Remote",
		SourceID:    "antigravity",
		Agent:       "antigravity",
		Path:        remoteAG,
		Local:       false,
	}}
	if _, err := RebuildMetadataIndex(cfg, stateDir, remoteSources); err != nil {
		t.Fatal(err)
	}
	idx, err := loadFileIndex(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range idx.Files {
		if !f.Local && f.Account != "" {
			t.Fatalf("remote session must not be tagged with local account, got %q", f.Account)
		}
	}

	// Verify unassigned filter & remote account passthrough in ListSessions.
	stateDir2 := t.TempDir()
	idx2 := fileMetadataIndex{
		SchemaVersion: fileIndexSchemaVersion,
		Files: []fileIndexEntry{
			{DeviceID: "dev-local", SourceID: "antigravity", Agent: "antigravity", Account: "alice@example.com", RelativePath: "brain/a/task.md", Title: "A", Local: true, Turns: 2},
			{DeviceID: "dev-remote", SourceID: "antigravity", Agent: "antigravity", Account: "remote@example.com", RelativePath: "brain/r/task.md", Title: "R", Local: false, Turns: 2},
			{DeviceID: "dev-local", SourceID: "codex", Agent: "codex", Account: "", RelativePath: "sessions/c.jsonl", Title: "C", Local: true, Turns: 2},
		},
	}
	raw, _ := json.Marshal(idx2)
	if err := os.WriteFile(filepath.Join(stateDir2, "file-index.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}

	unassigned, err := ListSessions(protocol.Config{}, stateDir2, protocol.SessionListRequest{Account: "__unassigned__"})
	if err != nil {
		t.Fatal(err)
	}
	if unassigned.Total != 1 || unassigned.Sessions[0].Agent != "codex" {
		t.Fatalf("expected 1 unassigned codex session, got %+v", unassigned.Sessions)
	}

	remoteRes, err := ListSessions(protocol.Config{}, stateDir2, protocol.SessionListRequest{Account: "remote@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if remoteRes.Total != 1 || remoteRes.Sessions[0].DeviceID != "dev-remote" {
		t.Fatalf("expected 1 remote session, got %+v", remoteRes.Sessions)
	}
}

func TestSQLiteSchemaMigration_AddsAccountColumnWithoutResettingFTS(t *testing.T) {
	stateDir := t.TempDir()
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)

	db, err := sql.Open("sqlite", sqliteIndexDSN(dbPath))
	if err != nil {
		t.Fatal(err)
	}
	preDDL := []string{
		`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
		fmt.Sprintf(`INSERT INTO meta(key, value) VALUES ('schema_version', '%d');`, sqliteIndexVersion),
		`INSERT INTO meta(key, value) VALUES ('fts_lookup_version', '1');`,
		`CREATE TABLE sessions (
			session_key TEXT PRIMARY KEY, device_id TEXT NOT NULL, device_label TEXT NOT NULL,
			source_id TEXT NOT NULL, agent TEXT NOT NULL, relative_path TEXT NOT NULL, path TEXT NOT NULL,
			size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, local INTEGER NOT NULL,
			recovered INTEGER NOT NULL, auxiliary INTEGER NOT NULL, title TEXT NOT NULL,
			project TEXT NOT NULL, model TEXT NOT NULL, cwd TEXT NOT NULL, turns INTEGER NOT NULL,
			has_tool_calls INTEGER NOT NULL, has_thinking INTEGER NOT NULL, file_format TEXT NOT NULL,
			created_ms INTEGER NOT NULL, last_activity_ms INTEGER NOT NULL, last_message_ms INTEGER NOT NULL,
			time_fallback INTEGER NOT NULL, activity_minutes_json TEXT NOT NULL, system_prompt TEXT NOT NULL,
			thinking_level TEXT NOT NULL, token_input INTEGER NOT NULL, token_output INTEGER NOT NULL,
			token_cache_read INTEGER NOT NULL, token_cache_write INTEGER NOT NULL, note TEXT NOT NULL,
			prompt_toc_json TEXT NOT NULL, files_touched_json TEXT NOT NULL, parse_version INTEGER NOT NULL
		);`,
		`CREATE TABLE messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT, session_key TEXT NOT NULL, turn_index INTEGER NOT NULL,
			role TEXT NOT NULL, time TEXT NOT NULL, text_content TEXT NOT NULL,
			thinking_content TEXT NOT NULL, tools_json TEXT NOT NULL
		);`,
		`CREATE VIRTUAL TABLE messages_fts USING fts5(
			session_key UNINDEXED, turn_index UNINDEXED, role UNINDEXED,
			raw_text, tokens_text, thinking_raw, thinking_tokens, tokenize='unicode61'
		);`,
		`CREATE TABLE fts_rows (fts_rowid INTEGER PRIMARY KEY, session_key TEXT NOT NULL);`,
		`CREATE TABLE session_files (
			session_key TEXT NOT NULL, file_path TEXT NOT NULL, normalized_path TEXT NOT NULL,
			file_name TEXT NOT NULL, reads INTEGER NOT NULL, edits INTEGER NOT NULL,
			writes INTEGER NOT NULL, first_turn INTEGER NOT NULL, last_turn INTEGER NOT NULL
		);`,
		fmt.Sprintf(`INSERT INTO sessions VALUES (
			'dev|ag|brain/u/task.md','dev','Dev','ag','antigravity','brain/u/task.md','/tmp/task.md',
			100, 12345, 1, 0, 0, 'Existing Title', '', '', '', 1, 0, 0, 'markdown',
			1000, 1000, 1000, 0, '[]', '', '', 0, 0, 0, 0, '', '[]', '[]', %d
		);`, sqliteIndexVersion),
		`INSERT INTO messages (session_key, turn_index, role, time, text_content, thinking_content, tools_json)
		 VALUES ('dev|ag|brain/u/task.md', 0, 'user', '', 'preserved transcript body', '', '[]');`,
		`INSERT INTO messages_fts (session_key, turn_index, role, raw_text, tokens_text, thinking_raw, thinking_tokens)
		 VALUES ('dev|ag|brain/u/task.md', 0, 'user', 'preserved transcript body', 'preserved transcript body', '', '');`,
	}
	for _, stmt := range preDDL {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatalf("setup database without account column: %v", err)
		}
	}
	_ = db.Close()

	migrated, err := openIndexDB(stateDir)
	if err != nil {
		t.Fatalf("openIndexDB migration failed: %v", err)
	}
	defer migrated.Close()

	var msgCount, ftsCount int
	if err := migrated.QueryRow(`SELECT COUNT(*) FROM messages`).Scan(&msgCount); err != nil {
		t.Fatal(err)
	}
	if err := migrated.QueryRow(`SELECT COUNT(*) FROM messages_fts`).Scan(&ftsCount); err != nil {
		t.Fatal(err)
	}
	if msgCount != 1 || ftsCount != 1 {
		t.Fatalf("migration must preserve existing messages/FTS: msgCount=%d ftsCount=%d", msgCount, ftsCount)
	}
	var acc string
	if err := migrated.QueryRow(`SELECT account FROM sessions WHERE session_key = 'dev|ag|brain/u/task.md'`).Scan(&acc); err != nil {
		t.Fatalf("query migrated account column: %v", err)
	}
	if acc != "" {
		t.Fatalf("expected default empty account after migration, got %q", acc)
	}
}

func TestWarmStartup_AccountBackfillUsesMetadataOnlySQLiteUpdate(t *testing.T) {
	tmp := t.TempDir()
	agRoot := filepath.Join(tmp, "antigravity")
	stateDir := filepath.Join(tmp, "state")
	uuid := "44444444-4444-4444-4444-444444444444"
	writeAntigravitySessionFiles(t, agRoot, uuid, "Warm startup test body")

	cfg := protocol.Config{
		DeviceID:    "dev-local",
		DeviceLabel: "Local Mac",
		ArchiveRoot: filepath.Join(tmp, "archive"),
		Sources:     []protocol.Source{{ID: "antigravity", Agent: "antigravity", Path: agRoot}},
	}

	origDetect := detectAntigravityAccountFn
	t.Cleanup(func() { detectAntigravityAccountFn = origDetect })

	detectAntigravityAccountFn = func() string { return "" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := SyncSQLiteFromFileIndex(context.Background(), cfg, stateDir); err != nil {
		t.Fatal(err)
	}

	db, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	var msgIDBefore int64
	key := "dev-local|antigravity|brain/" + uuid + "/task.md"
	if err := db.QueryRow(`SELECT id FROM messages WHERE session_key = ? LIMIT 1`, key).Scan(&msgIDBefore); err != nil {
		t.Fatalf("read message id before: %v", err)
	}
	_ = db.Close()

	// Warm scan after login with summary DB matching uuid (session file mtime+size unchanged).
	createTestSummaryDB(t, agRoot, map[string]string{uuid: "Warm Startup Title"})
	detectAntigravityAccountFn = func() string { return "warm@example.com" }
	if _, err := RebuildMetadataIndex(cfg, stateDir, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := SyncSQLiteFromFileIndex(context.Background(), cfg, stateDir); err != nil {
		t.Fatal(err)
	}

	db2, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()
	var msgIDAfter int64
	var accAfter string
	if err := db2.QueryRow(`SELECT id FROM messages WHERE session_key = ? LIMIT 1`, key).Scan(&msgIDAfter); err != nil {
		t.Fatalf("read message id after: %v", err)
	}
	if err := db2.QueryRow(`SELECT account FROM sessions WHERE session_key = ?`, key).Scan(&accAfter); err != nil {
		t.Fatalf("read account after: %v", err)
	}
	if msgIDAfter != msgIDBefore {
		t.Fatalf("messages row was rewritten on account backfill (before=%d after=%d)", msgIDBefore, msgIDAfter)
	}
	if accAfter != "warm@example.com" {
		t.Fatalf("SQLite account = %q, want warm@example.com", accAfter)
	}
}
