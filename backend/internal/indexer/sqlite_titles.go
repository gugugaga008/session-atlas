package indexer

// Read-only Antigravity title store access. conversation_summaries.db is owned
// by Antigravity; it is opened with SQLite's `mode=ro` + `immutable=1` URI so
// the app takes no write lock and never sees uncommitted WAL pages. Failures
// degrade to "no title signal", they never abort the index build.

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const (
	antigravityTitleDBName = "conversation_summaries.db"
	antigravityTitleQuery  = "SELECT conversation_id, title FROM conversation_summaries"
	maxAntigravityTitles   = 20000
)

// readAntigravityTitles returns conversation_id -> title from a read-only
// snapshot of the summary database.
func readAntigravityTitles(dbPath string) map[string]string {
	titles, _ := readAntigravitySummaryDB(dbPath)
	return titles
}

// readAntigravitySummaryDB returns both conversation_id -> title and the full
// set of conversation_ids present in conversation_summaries.db (including rows
// with empty titles, so active-account binding still matches them).
func readAntigravitySummaryDB(dbPath string) (map[string]string, []string) {
	titles := map[string]string{}
	ids := []string{}
	seenIDs := map[string]bool{}
	dsn := sqliteReadOnlyDSN(dbPath)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return titles, ids
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	rows, err := db.QueryContext(ctx, antigravityTitleQuery)
	if err != nil {
		return titles, ids
	}
	defer rows.Close()
	defer func() {
		// Always release the read transaction promptly; the file is hot.
		_ = rows.Close()
	}()
	for rows.Next() && len(seenIDs) < maxAntigravityTitles {
		var id string
		var title sql.NullString
		if err := rows.Scan(&id, &title); err != nil {
			continue
		}
		id = strings.ToLower(strings.TrimSpace(id))
		if id == "" {
			continue
		}
		if !seenIDs[id] {
			seenIDs[id] = true
			ids = append(ids, id)
		}
		cleanTitle := sanitizeShortText(title.String, maxTitleRunes)
		if cleanTitle != "" {
			titles[id] = cleanTitle
		}
	}
	return titles, ids
}

func sqliteReadOnlyDSN(p string) string {
	slashed := filepath.ToSlash(strings.TrimSpace(p))
	replacer := strings.NewReplacer(
		"%", "%25",
		"?", "%3F",
		"#", "%23",
		" ", "%20",
	)
	return "file:" + replacer.Replace(slashed) + "?immutable=1&mode=ro"
}
