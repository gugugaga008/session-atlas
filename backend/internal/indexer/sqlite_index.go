package indexer

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	_ "modernc.org/sqlite"

	"sessionatlas/internal/protocol"
)

const (
	sqliteIndexFileName = "sessions-index.db"
	// v9 rebuilds previews and FTS after separating injected user context.
	sqliteIndexVersion    = 9
	sqliteSyncBatchSize   = 25
	sqliteSyncBatchBytes  = 8 << 20
	defaultPreviewPageMax = 200
	snippetOpenSentinel   = "\x01"
	snippetCloseSentinel  = "\x02"
)

type ftsMatchInfo struct {
	FirstTurn int
	Snippets  []protocol.SearchSnippet
}

type sqliteSessionPreviewData struct {
	Model         string
	Cwd           string
	ThinkingLevel string
	SystemPrompt  string
	TokenSummary  *protocol.TokenSummary
	Note          string
	TotalTurns    int
	OffsetTurn    int
	HasMore       bool
	Turns         []protocol.PreviewTurn
	PromptTOC     []protocol.PromptTOCItem
	FilesTouched  []protocol.FileTouchedItem
}

func sqliteIndexDSN(dbPath string) string {
	slashed := filepath.ToSlash(strings.TrimSpace(dbPath))
	replacer := strings.NewReplacer(
		"%", "%25",
		"?", "%3F",
		"#", "%23",
		" ", "%20",
	)
	return "file:" + replacer.Replace(slashed) + "?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=temp_store(MEMORY)"
}

func openIndexDB(stateDir string) (*sql.DB, error) {
	if err := os.MkdirAll(stateDir, 0700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)
	db, err := sql.Open("sqlite", sqliteIndexDSN(dbPath))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := ensureIndexSchema(db); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

// OpenReadOnlyIndexDB opens .sync/sessions-index.db in strict SQLite read-only
// mode (mode=ro & query_only=1) for MCP and LAN read-only web queries.
func OpenReadOnlyIndexDB(stateDir string) (*sql.DB, error) {
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)
	if _, err := os.Stat(dbPath); err != nil {
		return nil, err
	}
	slashed := filepath.ToSlash(strings.TrimSpace(dbPath))
	replacer := strings.NewReplacer("%", "%25", "?", "%3F", "#", "%23", " ", "%20")
	dsn := "file:" + replacer.Replace(slashed) + "?mode=ro&_pragma=busy_timeout(5000)&_pragma=query_only(1)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	return db, nil
}

func ensureIndexSchema(db *sql.DB) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS meta (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS sessions (
			session_key TEXT PRIMARY KEY,
			device_id TEXT NOT NULL,
			device_label TEXT NOT NULL,
			source_id TEXT NOT NULL,
			agent TEXT NOT NULL,
			account TEXT NOT NULL DEFAULT '',
			relative_path TEXT NOT NULL,
			path TEXT NOT NULL,
			size INTEGER NOT NULL,
			mtime_ns INTEGER NOT NULL,
			local INTEGER NOT NULL,
			recovered INTEGER NOT NULL,
			auxiliary INTEGER NOT NULL,
			title TEXT NOT NULL,
			project TEXT NOT NULL,
			model TEXT NOT NULL,
			cwd TEXT NOT NULL,
			turns INTEGER NOT NULL,
			has_tool_calls INTEGER NOT NULL,
			has_thinking INTEGER NOT NULL,
			file_format TEXT NOT NULL,
			created_ms INTEGER NOT NULL,
			last_activity_ms INTEGER NOT NULL,
			last_message_ms INTEGER NOT NULL,
			time_fallback INTEGER NOT NULL,
			activity_minutes_json TEXT NOT NULL,
			system_prompt TEXT NOT NULL,
			thinking_level TEXT NOT NULL,
			token_input INTEGER NOT NULL,
			token_output INTEGER NOT NULL,
			token_cache_read INTEGER NOT NULL,
			token_cache_write INTEGER NOT NULL,
			note TEXT NOT NULL,
			prompt_toc_json TEXT NOT NULL,
			files_touched_json TEXT NOT NULL,
			parse_version INTEGER NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			session_key TEXT NOT NULL,
			turn_index INTEGER NOT NULL,
			role TEXT NOT NULL,
			time TEXT NOT NULL,
			text_content TEXT NOT NULL,
			thinking_content TEXT NOT NULL,
			tools_json TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_messages_session_turn ON messages(session_key, turn_index);`,
		`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
			session_key UNINDEXED,
			turn_index UNINDEXED,
			role UNINDEXED,
			raw_text,
			tokens_text,
			thinking_raw,
			thinking_tokens,
			tokenize='unicode61'
		);`,
		`CREATE TABLE IF NOT EXISTS fts_rows (
			fts_rowid INTEGER PRIMARY KEY,
			session_key TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_fts_rows_session ON fts_rows(session_key);`,
		`CREATE TABLE IF NOT EXISTS session_files (
			session_key TEXT NOT NULL,
			file_path TEXT NOT NULL,
			normalized_path TEXT NOT NULL,
			file_name TEXT NOT NULL,
			reads INTEGER NOT NULL,
			edits INTEGER NOT NULL,
			writes INTEGER NOT NULL,
			first_turn INTEGER NOT NULL,
			last_turn INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_session_files_session ON session_files(session_key);`,
		`CREATE INDEX IF NOT EXISTS idx_session_files_name ON session_files(file_name);`,
		`CREATE INDEX IF NOT EXISTS idx_session_files_norm ON session_files(normalized_path);`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			return fmt.Errorf("init sqlite schema: %w", err)
		}
	}
	var ver string
	_ = db.QueryRow(`SELECT value FROM meta WHERE key = 'schema_version'`).Scan(&ver)
	if ver != strconv.Itoa(sqliteIndexVersion) {
		// Schema upgrade: reset index tables cleanly; source files remain untouched.
		reset := []string{
			`DELETE FROM messages_fts;`,
			`DELETE FROM fts_rows;`,
			`DELETE FROM meta WHERE key = 'fts_lookup_version';`,
			`DELETE FROM messages;`,
			`DELETE FROM session_files;`,
			`DELETE FROM sessions;`,
			`INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '` + strconv.Itoa(sqliteIndexVersion) + `');`,
		}
		// Reset and version marker must commit together: interruption must
		// never leave a partially reset index claiming to be current.
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		for _, stmt := range reset {
			if _, err := tx.Exec(stmt); err != nil {
				return fmt.Errorf("reset sqlite schema: %w", err)
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	if err := ensureSessionsAccountColumn(db); err != nil {
		return err
	}
	return ensureFTSLookup(db)
}

// ensureSessionsAccountColumn adds a missing account column in place
// without discarding parsed messages or rebuilding FTS5.
func ensureSessionsAccountColumn(db *sql.DB) error {
	rows, err := db.Query(`PRAGMA table_info(sessions)`)
	if err != nil {
		return err
	}
	hasAccount := false
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dflt sql.NullString
		if scanErr := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); scanErr != nil {
			_ = rows.Close()
			return scanErr
		}
		if strings.EqualFold(name, "account") {
			hasAccount = true
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	_ = rows.Close()
	if !hasAccount {
		if _, err := db.Exec(`ALTER TABLE sessions ADD COLUMN account TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("add account column: %w", err)
		}
	}
	if _, err := db.Exec(`CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account)`); err != nil {
		return fmt.Errorf("create account index: %w", err)
	}
	return nil
}

// Older indexes need one scan of FTS row IDs, without reparsing transcripts or
// rebuilding FTS. Subsequent updates/deletes use indexed row IDs, since the
// FTS session_key column is UNINDEXED and deleting by it scans the whole table.
func ensureFTSLookup(db *sql.DB) error {
	var version string
	if err := db.QueryRow(`SELECT value FROM meta WHERE key = 'fts_lookup_version'`).Scan(&version); err == nil && version == "1" {
		return nil
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, stmt := range []string{
		`DELETE FROM fts_rows`,
		`INSERT INTO fts_rows(fts_rowid, session_key) SELECT rowid, session_key FROM messages_fts`,
		`INSERT OR REPLACE INTO meta(key, value) VALUES ('fts_lookup_version', '1')`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func isCJKRune(r rune) bool {
	return unicode.Is(unicode.Han, r) ||
		unicode.Is(unicode.Hiragana, r) ||
		unicode.Is(unicode.Katakana, r) ||
		unicode.Is(unicode.Hangul, r)
}

// tokenizeForFTS emits space-separated CJK unigrams + bigrams and splits
// code identifiers (snake_case, camelCase, dotted/slashed paths) so FTS5
// unicode61 matches Chinese phrases, single chars, and code symbols alike.
func tokenizeForFTS(s string) string {
	if strings.TrimSpace(s) == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(s) + len(s)/2)

	var cjkRun []rune
	flushCJK := func() {
		if len(cjkRun) == 0 {
			return
		}
		b.WriteByte(' ')
		for i, r := range cjkRun {
			if i > 0 {
				b.WriteByte(' ')
			}
			b.WriteRune(r)
			if i+1 < len(cjkRun) {
				b.WriteByte(' ')
				b.WriteRune(r)
				b.WriteRune(cjkRun[i+1])
			}
		}
		b.WriteByte(' ')
		cjkRun = cjkRun[:0]
	}

	var ident strings.Builder
	flushIdent := func() {
		if ident.Len() == 0 {
			return
		}
		word := ident.String()
		ident.Reset()
		b.WriteByte(' ')
		b.WriteString(word)
		// Split camelCase / snake_case / path-like sub-tokens.
		var sub strings.Builder
		var prev rune
		for i, r := range word {
			isSep := r == '_' || r == '-' || r == '.' || r == '/' || r == '\\' || r == ':'
			isCamel := i > 0 && unicode.IsUpper(r) && (unicode.IsLower(prev) || unicode.IsDigit(prev))
			if isSep || isCamel {
				if sub.Len() > 0 {
					b.WriteByte(' ')
					b.WriteString(sub.String())
					sub.Reset()
				}
				if !isSep {
					sub.WriteRune(r)
				}
			} else {
				sub.WriteRune(r)
			}
			prev = r
		}
		if sub.Len() > 0 && sub.String() != word {
			b.WriteByte(' ')
			b.WriteString(sub.String())
		}
		b.WriteByte(' ')
	}

	for _, r := range s {
		switch {
		case isCJKRune(r):
			flushIdent()
			cjkRun = append(cjkRun, r)
		case unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-' || r == '.' || r == '/' || r == '\\' || r == ':':
			flushCJK()
			ident.WriteRune(r)
		default:
			flushCJK()
			flushIdent()
		}
	}
	flushCJK()
	flushIdent()
	return strings.TrimSpace(b.String())
}

func quoteFTSTerm(term string) string {
	escaped := strings.ReplaceAll(term, `"`, `""`)
	return `"` + escaped + `"`
}

// buildFTSMatchExpr converts a user query into a safe FTS5 MATCH expression.
func buildFTSMatchExpr(query string, includeThinking bool) string {
	fields := strings.Fields(strings.TrimSpace(query))
	if len(fields) == 0 {
		return ""
	}
	var clauses []string
	for _, field := range fields {
		var cjkRun []rune
		var asciiBuf strings.Builder
		flushCJK := func() {
			if len(cjkRun) == 0 {
				return
			}
			if len(cjkRun) == 1 {
				clauses = append(clauses, quoteFTSTerm(string(cjkRun[0])))
			} else {
				for i := 0; i+1 < len(cjkRun); i++ {
					clauses = append(clauses, quoteFTSTerm(string(cjkRun[i:i+2])))
				}
			}
			cjkRun = cjkRun[:0]
		}
		flushASCII := func() {
			if asciiBuf.Len() == 0 {
				return
			}
			tok := strings.TrimSpace(asciiBuf.String())
			asciiBuf.Reset()
			if tok == "" {
				return
			}
			// Split on punctuation so `foo.bar` or `err:12` matches cleanly.
			parts := strings.FieldsFunc(tok, func(r rune) bool {
				return !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_')
			})
			for _, p := range parts {
				if p == "" {
					continue
				}
				if len(p) >= 2 {
					clauses = append(clauses, quoteFTSTerm(p)+"*")
				} else {
					clauses = append(clauses, quoteFTSTerm(p))
				}
			}
		}
		for _, r := range field {
			if isCJKRune(r) {
				flushASCII()
				cjkRun = append(cjkRun, r)
			} else {
				flushCJK()
				asciiBuf.WriteRune(r)
			}
		}
		flushCJK()
		flushASCII()
	}
	if len(clauses) == 0 {
		return ""
	}
	expr := strings.Join(clauses, " AND ")
	if includeThinking {
		return "{tokens_text thinking_tokens} : (" + expr + ")"
	}
	return "tokens_text : (" + expr + ")"
}

func parseSnippetParts(raw string) (plain string, parts []protocol.SnippetPart) {
	if raw == "" {
		return "", nil
	}
	var plainBuf strings.Builder
	remaining := raw
	for len(remaining) > 0 {
		start := strings.Index(remaining, snippetOpenSentinel)
		if start < 0 {
			plainBuf.WriteString(remaining)
			parts = append(parts, protocol.SnippetPart{Text: remaining})
			break
		}
		if start > 0 {
			prefix := remaining[:start]
			plainBuf.WriteString(prefix)
			parts = append(parts, protocol.SnippetPart{Text: prefix})
		}
		afterStart := remaining[start+len(snippetOpenSentinel):]
		end := strings.Index(afterStart, snippetCloseSentinel)
		if end < 0 {
			plainBuf.WriteString(afterStart)
			parts = append(parts, protocol.SnippetPart{Text: afterStart, Match: true})
			break
		}
		hit := afterStart[:end]
		plainBuf.WriteString(hit)
		if hit != "" {
			parts = append(parts, protocol.SnippetPart{Text: hit, Match: true})
		}
		remaining = afterStart[end+len(snippetCloseSentinel):]
	}
	return strings.TrimSpace(plainBuf.String()), parts
}

func fallbackSnippet(text, query string) (string, []protocol.SnippetPart) {
	clean := sanitizeShortText(text, 220)
	if clean == "" {
		return "", nil
	}
	lowerClean := strings.ToLower(clean)
	lowerQ := strings.ToLower(strings.TrimSpace(query))
	if lowerQ == "" {
		return clean, []protocol.SnippetPart{{Text: clean}}
	}
	idx := strings.Index(lowerClean, lowerQ)
	if idx < 0 {
		return clean, []protocol.SnippetPart{{Text: clean}}
	}
	var parts []protocol.SnippetPart
	if idx > 0 {
		parts = append(parts, protocol.SnippetPart{Text: clean[:idx]})
	}
	parts = append(parts, protocol.SnippetPart{Text: clean[idx : idx+len(lowerQ)], Match: true})
	if idx+len(lowerQ) < len(clean) {
		parts = append(parts, protocol.SnippetPart{Text: clean[idx+len(lowerQ):]})
	}
	return clean, parts
}

// ExtractPromptTOC builds the ordered list of user prompts for navigation.
func ExtractPromptTOC(turns []protocol.PreviewTurn) []protocol.PromptTOCItem {
	toc := make([]protocol.PromptTOCItem, 0)
	for i, turn := range turns {
		if turn.Role != "user" {
			continue
		}
		txt := sanitizeShortText(turn.Text, 80)
		if txt == "" {
			continue
		}
		idx := turn.TurnIndex
		if idx == 0 && i > 0 {
			idx = i
		}
		toc = append(toc, protocol.PromptTOCItem{
			TurnIndex: idx,
			Text:      txt,
			Time:      turn.Time,
		})
	}
	return toc
}

// ExtractFilesTouched aggregates file read/edit/write activity across turns.
func ExtractFilesTouched(turns []protocol.PreviewTurn) []protocol.FileTouchedItem {
	byPath := map[string]*protocol.FileTouchedItem{}
	for i, turn := range turns {
		idx := turn.TurnIndex
		if idx == 0 && i > 0 {
			idx = i
		}
		var tools []protocol.PreviewTool
		if len(turn.Tools) > 0 {
			tools = turn.Tools
		} else if turn.ToolName != "" {
			tools = []protocol.PreviewTool{{Name: turn.ToolName, Category: turn.Category, Input: turn.ToolInput}}
		}
		for _, tool := range tools {
			cat := tool.Category
			if cat == "" {
				cat = NormalizeToolCategory(tool.Name)
			}
			if cat != "read" && cat != "edit" && cat != "write" {
				continue
			}
			p := extractToolFilePath(tool.Input)
			if p == "" {
				continue
			}
			item, ok := byPath[p]
			if !ok {
				item = &protocol.FileTouchedItem{Path: p, FirstTurn: idx, LastTurn: idx}
				byPath[p] = item
			}
			if idx < item.FirstTurn {
				item.FirstTurn = idx
			}
			if idx > item.LastTurn {
				item.LastTurn = idx
			}
			switch cat {
			case "read":
				item.Reads++
			case "edit":
				item.Edits++
			case "write":
				item.Writes++
			}
		}
	}
	out := make([]protocol.FileTouchedItem, 0, len(byPath))
	for _, item := range byPath {
		out = append(out, *item)
	}
	sort.Slice(out, func(i, j int) bool {
		wi := out[i].Edits + out[i].Writes
		wj := out[j].Edits + out[j].Writes
		if wi != wj {
			return wi > wj
		}
		if out[i].FirstTurn != out[j].FirstTurn {
			return out[i].FirstTurn < out[j].FirstTurn
		}
		return out[i].Path < out[j].Path
	})
	return out
}

func extractToolFilePath(input string) string {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "{") {
		var obj map[string]json.RawMessage
		if json.Unmarshal([]byte(trimmed), &obj) == nil && obj != nil {
			for _, key := range []string{"file_path", "filePath", "path", "TargetFile", "AbsolutePath", "file", "filename", "target_file"} {
				if raw, ok := obj[key]; ok {
					var s string
					if json.Unmarshal(raw, &s) == nil && strings.TrimSpace(s) != "" {
						return strings.TrimSpace(s)
					}
				}
			}
		}
	}
	return ""
}

// Only conversation turns enter FTS. The complete captured prompt belongs
// exclusively to sessions.system_prompt, including for thinking searches.
func turnSearchText(turn protocol.PreviewTurn) (raw, thinking string) {
	switch turn.Role {
	case "user", "assistant", "tool":
	default:
		return "", ""
	}
	var parts []string
	if strings.TrimSpace(turn.Text) != "" {
		parts = append(parts, turn.Text)
	}
	tools := turn.Tools
	if len(tools) == 0 && turn.ToolName != "" {
		tools = []protocol.PreviewTool{{
			Name:   turn.ToolName,
			Input:  turn.ToolInput,
			Output: turn.ToolOutput,
		}}
	}
	for _, tl := range tools {
		if tl.Name != "" {
			parts = append(parts, tl.Name)
		}
		if tl.Input != "" {
			parts = append(parts, clipRunes(tl.Input, 4096))
		}
		if tl.Output != "" {
			parts = append(parts, clipRunes(tl.Output, 8192))
		}
	}
	return strings.Join(parts, "\n"), turn.Thinking
}

// SyncSQLiteFromFileIndex incrementally updates .sync/sessions-index.db from
// the already-built file-index.json so background indexing never blocks metadata
// discovery or IPC responses.
func SyncSQLiteFromFileIndex(ctx context.Context, c protocol.Config, stateDir string) (int64, []protocol.SessionKey, error) {
	index, err := loadFileIndex(stateDir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, nil, nil
		}
		return 0, nil, err
	}
	labels := map[string]string{}
	if c.DeviceID != "" && c.DeviceLabel != "" {
		labels[strings.ToLower(c.DeviceID)] = c.DeviceLabel
	}
	for _, s := range index.Sources {
		if s.DeviceID != "" && s.DeviceLabel != "" {
			labels[strings.ToLower(s.DeviceID)] = s.DeviceLabel
		}
	}
	return syncSQLiteIndexWithContext(ctx, stateDir, index.Files, nil, labels)
}

// syncSQLiteIndex incrementally updates .sync/sessions-index.db using Size +
// MtimeNS change detection and returns the updated index revision and changed keys.
func syncSQLiteIndex(stateDir string, entries []fileIndexEntry, parsedMap map[string]*ParsedSession) (int64, []protocol.SessionKey, error) {
	return syncSQLiteIndexWithContext(context.Background(), stateDir, entries, parsedMap, nil)
}

func syncSQLiteIndexWithContext(
	ctx context.Context,
	stateDir string,
	entries []fileIndexEntry,
	parsedMap map[string]*ParsedSession,
	labels map[string]string,
) (int64, []protocol.SessionKey, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return 0, nil, err
	}
	db, err := openIndexDB(stateDir)
	if err != nil {
		return 0, nil, err
	}
	defer db.Close()

	type existingState struct {
		size         int64
		mtimeNS      int64
		parseVersion int
		path         string
		agent        string
		account      string
		title        string
		label        string
		local        bool
		recovered    bool
		auxiliary    bool
	}
	existing := make(map[string]existingState, len(entries))
	rows, err := db.Query(`SELECT session_key, size, mtime_ns, parse_version, path, agent, COALESCE(account, ''), title, device_label, local, recovered, auxiliary FROM sessions`)
	if err != nil {
		return 0, nil, err
	}
	for rows.Next() {
		var k string
		var st existingState
		if scanErr := rows.Scan(&k, &st.size, &st.mtimeNS, &st.parseVersion, &st.path, &st.agent, &st.account, &st.title, &st.label, &st.local, &st.recovered, &st.auxiliary); scanErr != nil {
			_ = rows.Close()
			return 0, nil, scanErr
		}
		existing[k] = st
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return 0, nil, err
	}
	_ = rows.Close()

	var currentRev int64
	var revStr string
	if db.QueryRow(`SELECT value FROM meta WHERE key = 'revision'`).Scan(&revStr) == nil {
		currentRev, _ = strconv.ParseInt(revStr, 10, 64)
	}

	seen := make(map[string]bool, len(entries))
	toUpsert := make([]fileIndexEntry, 0)
	var metadataOnly []fileIndexEntry
	for _, e := range entries {
		k := enrichmentKey(e)
		seen[k] = true
		prev, ok := existing[k]
		if ok && prev.size == e.Size && prev.mtimeNS == e.MtimeNS && prev.parseVersion == sqliteIndexVersion && prev.path == e.Path && prev.agent == e.Agent {
			labelChanged := labels != nil && sessionDeviceLabel(e, labels) != prev.label
			if prev.title != e.Title || prev.account != e.Account || labelChanged || prev.local != e.Local || prev.recovered != e.Recovered || prev.auxiliary != e.Auxiliary {
				metadataOnly = append(metadataOnly, e)
			}
			continue
		}
		toUpsert = append(toUpsert, e)
	}
	toDelete := make([]string, 0)
	for oldKey := range existing {
		if !seen[oldKey] {
			toDelete = append(toDelete, oldKey)
		}
	}

	if len(toUpsert) == 0 && len(toDelete) == 0 && len(metadataOnly) == 0 {
		return currentRev, nil, nil
	}

	type preparedSession struct {
		entry        fileIndexEntry
		key          string
		label        string
		turns        []protocol.PreviewTurn
		filesTouched []protocol.FileTouchedItem
		sysPrompt    string
		thinkLevel   string
		note         string
		tokIn        int64
		tokOut       int64
		tokCR        int64
		tokCW        int64
		actJSON      string
		tocJSON      string
		filesJSON    string
	}

	changedKeys := []protocol.SessionKey{}
	if len(metadataOnly) > 0 {
		// Renames/title-store changes must not delete/reinsert messages or FTS.
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return currentRev, nil, err
		}
		err = func() error {
			defer tx.Rollback()
			stmt, err := tx.Prepare(`UPDATE sessions SET title = ?, account = ?, device_label = ?, local = ?, recovered = ?, auxiliary = ? WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmt.Close()
			for _, e := range metadataOnly {
				label := existing[enrichmentKey(e)].label
				if labels != nil {
					label = sessionDeviceLabel(e, labels)
				}
				if _, err := stmt.ExecContext(ctx, e.Title, e.Account, label, boolToInt(e.Local), boolToInt(e.Recovered), boolToInt(e.Auxiliary), enrichmentKey(e)); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO meta(key, value) VALUES ('revision', ?)`, strconv.FormatInt(currentRev+1, 10)); err != nil {
				return err
			}
			return tx.Commit()
		}()
		if err != nil {
			return currentRev, nil, err
		}
		currentRev++
		for _, e := range metadataOnly {
			changedKeys = append(changedKeys, sessionKeyOf(e))
		}
	}
	batchCount := 0

	for start := 0; start < len(toUpsert); {
		if ctx.Err() != nil {
			return currentRev, changedKeys, ctx.Err()
		}
		end := start
		var batchBytes int64
		for end < len(toUpsert) && end-start < sqliteSyncBatchSize {
			if end > start && batchBytes+toUpsert[end].Size > sqliteSyncBatchBytes {
				break
			}
			batchBytes += toUpsert[end].Size
			end++
		}
		batchEntries := toUpsert[start:end]
		start = end
		prepared := make([]preparedSession, 0, len(batchEntries))

		// Parse transcripts outside the SQLite write transaction so concurrent
		// readers never hit SQLITE_BUSY while files are read and decoded.
		for _, e := range batchEntries {
			if ctx != nil && ctx.Err() != nil {
				return currentRev, changedKeys, ctx.Err()
			}
			k := enrichmentKey(e)
			if !entryStillCurrent(e) {
				// A writer/sync changed the file after the metadata snapshot.
				// Leave the old index intact and retry on the next scan.
				continue
			}
			parsed := parsedMap[k]
			if parsed == nil && !e.Auxiliary && FormatOf(e.RelativePath) != "binary" {
				var parseErr error
				parsed, parseErr = parseSessionFileFullWithContext(ctx, e.Path, e.RelativePath, e.Agent)
				if parseErr != nil {
					return currentRev, changedKeys, parseErr
				}
			}
			if !entryStillCurrent(e) {
				continue
			}
			var turns []protocol.PreviewTurn
			var sysPrompt, thinkLevel, note string
			var tokIn, tokOut, tokCR, tokCW int64
			if parsed != nil {
				turns = toProtocolTurns(parsed.Turns)
				for i := range turns {
					turns[i].TurnIndex = i
				}
				sysPrompt = parsed.SystemPrompt
				thinkLevel = parsed.ThinkingLevel
				note = parsed.Note
				if parsed.Tokens != nil {
					tokIn = parsed.Tokens.Input
					tokOut = parsed.Tokens.Output
					tokCR = parsed.Tokens.CacheRead
					tokCW = parsed.Tokens.CacheWrite
				}
			}
			label := sessionDeviceLabel(e, labels)
			actJSON, _ := json.Marshal(e.ActivityMinutes)
			tocJSON, _ := json.Marshal(ExtractPromptTOC(turns))
			filesTouched := ExtractFilesTouched(turns)
			filesJSON, _ := json.Marshal(filesTouched)
			prepared = append(prepared, preparedSession{
				entry: e, key: k, label: label,
				turns: turns, filesTouched: filesTouched, sysPrompt: sysPrompt, thinkLevel: thinkLevel, note: note,
				tokIn: tokIn, tokOut: tokOut, tokCR: tokCR, tokCW: tokCW,
				actJSON: string(actJSON), tocJSON: string(tocJSON), filesJSON: string(filesJSON),
			})
		}

		if len(prepared) == 0 {
			continue
		}
		tx, err := db.Begin()
		if err != nil {
			return currentRev, changedKeys, err
		}
		commitErr := func() error {
			defer func() { _ = tx.Rollback() }()

			stmtUpsertSession, err := tx.Prepare(`INSERT OR REPLACE INTO sessions (
				session_key, device_id, device_label, source_id, agent, account, relative_path, path,
				size, mtime_ns, local, recovered, auxiliary, title, project, model, cwd,
				turns, has_tool_calls, has_thinking, file_format, created_ms, last_activity_ms,
				last_message_ms, time_fallback, activity_minutes_json, system_prompt,
				thinking_level, token_input, token_output, token_cache_read, token_cache_write,
				note, prompt_toc_json, files_touched_json, parse_version
			) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
			if err != nil {
				return err
			}
			defer stmtUpsertSession.Close()

			stmtDelMsgs, err := tx.Prepare(`DELETE FROM messages WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelMsgs.Close()

			stmtDelFTS, err := tx.Prepare(`DELETE FROM messages_fts WHERE rowid IN (SELECT fts_rowid FROM fts_rows WHERE session_key = ?)`)
			if err != nil {
				return err
			}
			defer stmtDelFTS.Close()
			stmtDelFTSRows, err := tx.Prepare(`DELETE FROM fts_rows WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelFTSRows.Close()
			stmtInsFTSRow, err := tx.Prepare(`INSERT INTO fts_rows(fts_rowid, session_key) VALUES (?, ?)`)
			if err != nil {
				return err
			}
			defer stmtInsFTSRow.Close()

			stmtDelFiles, err := tx.Prepare(`DELETE FROM session_files WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelFiles.Close()

			stmtInsMsg, err := tx.Prepare(`INSERT INTO messages (session_key, turn_index, role, time, text_content, thinking_content, tools_json) VALUES (?,?,?,?,?,?,?)`)
			if err != nil {
				return err
			}
			defer stmtInsMsg.Close()

			stmtInsFTS, err := tx.Prepare(`INSERT INTO messages_fts (session_key, turn_index, role, raw_text, tokens_text, thinking_raw, thinking_tokens) VALUES (?,?,?,?,?,?,?)`)
			if err != nil {
				return err
			}
			defer stmtInsFTS.Close()

			stmtInsFile, err := tx.Prepare(`INSERT INTO session_files (session_key, file_path, normalized_path, file_name, reads, edits, writes, first_turn, last_turn) VALUES (?,?,?,?,?,?,?,?,?)`)
			if err != nil {
				return err
			}
			defer stmtInsFile.Close()

			for _, item := range prepared {
				e := item.entry
				if _, err := stmtUpsertSession.Exec(
					item.key, e.DeviceID, item.label, e.SourceID, e.Agent, e.Account, e.RelativePath, e.Path,
					e.Size, e.MtimeNS, boolToInt(e.Local), boolToInt(e.Recovered), boolToInt(e.Auxiliary),
					e.Title, e.Project, e.Model, e.Cwd, e.Turns,
					boolToInt(e.HasToolCalls), boolToInt(e.HasThinking), e.Format,
					e.CreatedMS, e.LastActivityMS, e.LastMessageMS, boolToInt(e.TimeFallback),
					item.actJSON, item.sysPrompt, item.thinkLevel, item.tokIn, item.tokOut, item.tokCR, item.tokCW,
					item.note, item.tocJSON, item.filesJSON, sqliteIndexVersion,
				); err != nil {
					return err
				}
				if _, err := stmtDelMsgs.Exec(item.key); err != nil {
					return err
				}
				if _, err := stmtDelFTS.Exec(item.key); err != nil {
					return err
				}
				if _, err := stmtDelFTSRows.Exec(item.key); err != nil {
					return err
				}
				if _, err := stmtDelFiles.Exec(item.key); err != nil {
					return err
				}
				for _, ft := range item.filesTouched {
					normPath, fileName := normalizeFilePathForIndex(ft.Path)
					if normPath == "" {
						continue
					}
					if _, err := stmtInsFile.Exec(item.key, ft.Path, normPath, fileName, ft.Reads, ft.Edits, ft.Writes, ft.FirstTurn, ft.LastTurn); err != nil {
						return err
					}
				}
				for idx, turn := range item.turns {
					toolsJSON := "[]"
					if len(turn.Tools) > 0 {
						if b, mErr := json.Marshal(turn.Tools); mErr == nil {
							toolsJSON = string(b)
						}
					}
					if _, err := stmtInsMsg.Exec(item.key, idx, turn.Role, turn.Time, turn.Text, turn.Thinking, toolsJSON); err != nil {
						return err
					}
					rawText, thinkRaw := turnSearchText(turn)
					tokText := tokenizeForFTS(rawText)
					thinkTok := tokenizeForFTS(thinkRaw)
					if rawText != "" || thinkRaw != "" {
						result, err := stmtInsFTS.Exec(item.key, idx, turn.Role, rawText, tokText, thinkRaw, thinkTok)
						if err != nil {
							return err
						}
						rowID, err := result.LastInsertId()
						if err != nil {
							return err
						}
						if _, err := stmtInsFTSRow.Exec(rowID, item.key); err != nil {
							return err
						}
					}
					if err := paceIndexWrites(ctx, len(turn.Text)+len(turn.Thinking)+len(toolsJSON)+len(rawText)+len(tokText)+len(thinkRaw)+len(thinkTok)); err != nil {
						return err
					}
				}
			}
			nextRev := currentRev + 1
			if _, err := tx.Exec(`INSERT OR REPLACE INTO meta(key, value) VALUES ('revision', ?)`, strconv.FormatInt(nextRev, 10)); err != nil {
				return err
			}
			if err := tx.Commit(); err != nil {
				return err
			}
			currentRev = nextRev
			return nil
		}()
		if commitErr != nil {
			return currentRev, changedKeys, commitErr
		}
		for _, item := range prepared {
			changedKeys = append(changedKeys, protocol.SessionKey{
				DeviceID: item.entry.DeviceID, SourceID: item.entry.SourceID, RelativePath: item.entry.RelativePath,
			})
		}
		batchCount++
		if _, background := ctx.Value(indexBudgetKey{}).(*indexReadBudget); background {
			timer := time.NewTimer(25 * time.Millisecond)
			select {
			case <-ctx.Done():
				timer.Stop()
				return currentRev, changedKeys, ctx.Err()
			case <-timer.C:
			}
		}
		if batchCount%4 == 0 {
			_, _ = db.Exec(`PRAGMA wal_checkpoint(PASSIVE);`)
		}
	}

	if len(toDelete) > 0 {
		if ctx != nil && ctx.Err() != nil {
			return currentRev, changedKeys, ctx.Err()
		}
		tx, err := db.Begin()
		if err != nil {
			return currentRev, changedKeys, err
		}
		delErr := func() error {
			defer func() { _ = tx.Rollback() }()
			stmtDelMsgs, err := tx.Prepare(`DELETE FROM messages WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelMsgs.Close()
			stmtDelFTS, err := tx.Prepare(`DELETE FROM messages_fts WHERE rowid IN (SELECT fts_rowid FROM fts_rows WHERE session_key = ?)`)
			if err != nil {
				return err
			}
			defer stmtDelFTS.Close()
			stmtDelFTSRows, err := tx.Prepare(`DELETE FROM fts_rows WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelFTSRows.Close()
			stmtDelFiles, err := tx.Prepare(`DELETE FROM session_files WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelFiles.Close()
			stmtDelSess, err := tx.Prepare(`DELETE FROM sessions WHERE session_key = ?`)
			if err != nil {
				return err
			}
			defer stmtDelSess.Close()
			for _, oldKey := range toDelete {
				if _, err := stmtDelMsgs.Exec(oldKey); err != nil {
					return err
				}
				if _, err := stmtDelFTS.Exec(oldKey); err != nil {
					return err
				}
				if _, err := stmtDelFTSRows.Exec(oldKey); err != nil {
					return err
				}
				if _, err := stmtDelFiles.Exec(oldKey); err != nil {
					return err
				}
				if _, err := stmtDelSess.Exec(oldKey); err != nil {
					return err
				}
			}
			nextRev := currentRev + 1
			if _, err := tx.Exec(`INSERT OR REPLACE INTO meta(key, value) VALUES ('revision', ?)`, strconv.FormatInt(nextRev, 10)); err != nil {
				return err
			}
			if err := tx.Commit(); err != nil {
				return err
			}
			currentRev = nextRev
			return nil
		}()
		if delErr != nil {
			return currentRev, changedKeys, delErr
		}
	}

	_, _ = db.Exec(`PRAGMA wal_checkpoint(PASSIVE);`)
	return currentRev, changedKeys, nil
}

func sessionDeviceLabel(e fileIndexEntry, labels map[string]string) string {
	if label := labels[strings.ToLower(e.DeviceID)]; label != "" {
		return label
	}
	return e.DeviceID
}

func entryStillCurrent(e fileIndexEntry) bool {
	st, err := os.Lstat(e.Path)
	return err == nil && st.Mode().IsRegular() && st.Size() == e.Size && st.ModTime().UnixNano() == e.MtimeNS
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// searchSQLiteFTS searches messages_fts and returns matched session keys with
// highlighted snippets and the first matched turn index.
func searchSQLiteFTS(stateDir, query string, includeThinking bool) (map[string]ftsMatchInfo, error) {
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)
	if _, err := os.Stat(dbPath); err != nil {
		return nil, err
	}
	db, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	matchExpr := buildFTSMatchExpr(query, includeThinking)
	if matchExpr == "" {
		return nil, nil
	}

	// Column 3 = raw_text, Column 5 = thinking_raw
	sqlQuery := `
		SELECT session_key, turn_index, role,
		       snippet(messages_fts, 3, '` + snippetOpenSentinel + `', '` + snippetCloseSentinel + `', '…', 20) AS snip,
		       snippet(messages_fts, 5, '` + snippetOpenSentinel + `', '` + snippetCloseSentinel + `', '…', 20) AS think_snip,
		       raw_text
		FROM messages_fts
		WHERE messages_fts MATCH ?
		ORDER BY turn_index ASC
		LIMIT 2000
	`
	rows, err := db.Query(sqlQuery, matchExpr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	results := map[string]ftsMatchInfo{}
	for rows.Next() {
		var sk, role, snip, thinkSnip, rawText string
		var turnIdx int
		if err := rows.Scan(&sk, &turnIdx, &role, &snip, &thinkSnip, &rawText); err != nil {
			continue
		}
		info, exists := results[sk]
		if !exists {
			info = ftsMatchInfo{FirstTurn: turnIdx}
		} else if turnIdx < info.FirstTurn {
			info.FirstTurn = turnIdx
		}
		if len(info.Snippets) < 3 {
			chosen := snip
			if !strings.Contains(chosen, snippetOpenSentinel) && strings.Contains(thinkSnip, snippetOpenSentinel) {
				chosen = thinkSnip
			}
			plain, parts := parseSnippetParts(chosen)
			if plain == "" {
				plain, parts = fallbackSnippet(rawText, query)
			}
			if plain != "" {
				info.Snippets = append(info.Snippets, protocol.SearchSnippet{
					TurnIndex: turnIdx,
					Role:      role,
					Text:      plain,
					Parts:     parts,
				})
			}
		}
		results[sk] = info
	}
	return results, nil
}

// loadSQLitePreviewTurns loads paginated turns and session metadata from SQLite.
func loadSQLitePreviewTurns(stateDir, sessionKey string, offsetTurn, limit int) (*sqliteSessionPreviewData, error) {
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)
	if _, err := os.Stat(dbPath); err != nil {
		return nil, err
	}
	db, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	var out sqliteSessionPreviewData
	var tokIn, tokOut, tokCR, tokCW int64
	var tocJSON, filesJSON string
	err = db.QueryRow(`
		SELECT model, cwd, thinking_level, system_prompt,
		       token_input, token_output, token_cache_read, token_cache_write,
		       note, prompt_toc_json, files_touched_json
		FROM sessions WHERE session_key = ?
	`, sessionKey).Scan(
		&out.Model, &out.Cwd, &out.ThinkingLevel, &out.SystemPrompt,
		&tokIn, &tokOut, &tokCR, &tokCW,
		&out.Note, &tocJSON, &filesJSON,
	)
	if err != nil {
		return nil, err
	}
	if tokIn > 0 || tokOut > 0 || tokCR > 0 || tokCW > 0 {
		out.TokenSummary = &protocol.TokenSummary{
			Input: tokIn, Output: tokOut, CacheRead: tokCR, CacheWrite: tokCW,
		}
	}
	_ = json.Unmarshal([]byte(tocJSON), &out.PromptTOC)
	_ = json.Unmarshal([]byte(filesJSON), &out.FilesTouched)

	if err := db.QueryRow(`SELECT COUNT(*) FROM messages WHERE session_key = ?`, sessionKey).Scan(&out.TotalTurns); err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = defaultPreviewPageMax
	}
	if offsetTurn < 0 {
		offsetTurn = out.TotalTurns - limit
		if offsetTurn < 0 {
			offsetTurn = 0
		}
	}
	if offsetTurn > out.TotalTurns {
		offsetTurn = out.TotalTurns
	}
	out.OffsetTurn = offsetTurn
	out.HasMore = offsetTurn+limit < out.TotalTurns

	rows, err := db.Query(`
		SELECT turn_index, role, time, text_content, thinking_content, tools_json
		FROM messages
		WHERE session_key = ? AND turn_index >= ? AND turn_index < ?
		ORDER BY turn_index ASC
	`, sessionKey, offsetTurn, offsetTurn+limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out.Turns = []protocol.PreviewTurn{}
	for rows.Next() {
		var turn protocol.PreviewTurn
		var toolsJSON string
		if scanErr := rows.Scan(&turn.TurnIndex, &turn.Role, &turn.Time, &turn.Text, &turn.Thinking, &toolsJSON); scanErr != nil {
			continue
		}
		if toolsJSON != "" && toolsJSON != "[]" {
			var tools []protocol.PreviewTool
			if json.Unmarshal([]byte(toolsJSON), &tools) == nil && len(tools) > 0 {
				turn.Tools = tools
				turn.ToolName = tools[0].Name
				turn.ToolInput = tools[0].Input
				turn.ToolOutput = tools[0].Output
				turn.ToolID = tools[0].ID
				turn.Category = tools[0].Category
				turn.IsError = tools[0].IsError
			}
		}
		out.Turns = append(out.Turns, turn)
	}
	return &out, nil
}
