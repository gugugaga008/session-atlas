package indexer

import (
	"database/sql"
	"os"
	"path"
	"path/filepath"
	"strings"

	"sessionatlas/internal/protocol"
)

func normalizeFilePathForIndex(raw string) (normalized, fileName string) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", ""
	}
	norm := strings.ToLower(strings.ReplaceAll(p, "\\", "/"))
	norm = strings.TrimRight(norm, "/")
	base := path.Base(norm)
	if base == "." || base == "/" {
		base = norm
	}
	return norm, base
}

// FindSessionsByFile queries the SQLite session_files table in strict read-only
// mode and returns sessions that read, edited, or wrote matching file paths.
func FindSessionsByFile(cfg protocol.Config, stateDir string, req protocol.FileSearchRequest) (*protocol.FileSearchResult, error) {
	q := strings.TrimSpace(req.Query)
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		action = "all"
	}
	limit := req.Limit
	if limit <= 0 {
		limit = 100
	}
	if limit > 300 {
		limit = 300
	}

	out := &protocol.FileSearchResult{
		Query:   q,
		Action:  action,
		Matches: []protocol.FileSearchMatch{},
	}
	dbPath := filepath.Join(stateDir, sqliteIndexFileName)
	if _, err := os.Stat(dbPath); err != nil {
		return out, nil
	}

	db, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	// Ensure table exists (graceful if DB hasn't been upgraded yet).
	var tbl string
	if err := db.QueryRow(`SELECT name FROM sqlite_master WHERE type='table' AND name='session_files'`).Scan(&tbl); err != nil {
		if err == sql.ErrNoRows {
			return out, nil
		}
		return nil, err
	}

	deviceLabels := map[string]string{
		cfg.DeviceID: cfg.DeviceLabel,
	}
	if cfg.Index != nil {
		for _, src := range cfg.Index.Sources {
			if src.DeviceID != "" && src.DeviceLabel != "" {
				deviceLabels[src.DeviceID] = src.DeviceLabel
			}
		}
	}

	var where []string
	var args []any
	where = append(where, "s.auxiliary = 0")

	if q != "" {
		normQ := strings.ToLower(strings.ReplaceAll(q, "\\", "/"))
		likePattern := "%" + normQ + "%"
		where = append(where, "(sf.file_name LIKE ? OR sf.normalized_path LIKE ?)")
		args = append(args, likePattern, likePattern)
	}
	switch action {
	case "modified":
		where = append(where, "(sf.edits > 0 OR sf.writes > 0)")
	case "edit":
		where = append(where, "sf.edits > 0")
	case "write":
		where = append(where, "sf.writes > 0")
	case "read":
		where = append(where, "sf.reads > 0")
	}
	if agent := strings.TrimSpace(req.Agent); agent != "" {
		where = append(where, "LOWER(s.agent) = LOWER(?)")
		args = append(args, agent)
	}
	if proj := strings.TrimSpace(req.Project); proj != "" {
		where = append(where, "LOWER(s.project) = LOWER(?)")
		args = append(args, proj)
	}

	whereClause := strings.Join(where, " AND ")
	countSQL := `SELECT COUNT(*) FROM session_files sf JOIN sessions s ON sf.session_key = s.session_key WHERE ` + whereClause
	if err := db.QueryRow(countSQL, args...).Scan(&out.Total); err != nil {
		return nil, err
	}

	querySQL := `
		SELECT s.device_id, s.device_label, s.source_id, s.agent, s.relative_path,
		       s.title, s.project, s.local, s.recovered, s.turns,
		       s.last_activity_ms, s.mtime_ns,
		       sf.file_path, sf.reads, sf.edits, sf.writes, sf.first_turn, sf.last_turn
		FROM session_files sf
		JOIN sessions s ON sf.session_key = s.session_key
		WHERE ` + whereClause + `
		ORDER BY (sf.edits + sf.writes) DESC, s.last_activity_ms DESC, s.mtime_ns DESC
		LIMIT ?
	`
	queryArgs := append(append([]any{}, args...), limit)
	rows, err := db.Query(querySQL, queryArgs...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var m protocol.FileSearchMatch
		var localInt, recInt int
		if err := rows.Scan(
			&m.DeviceID, &m.DeviceLabel, &m.SourceID, &m.Agent, &m.RelativePath,
			&m.Title, &m.Project, &localInt, &recInt, &m.Turns,
			&m.LastActivityMS, &m.MtimeNS,
			&m.FilePath, &m.Reads, &m.Edits, &m.Writes, &m.FirstTurn, &m.LastTurn,
		); err != nil {
			return nil, err
		}
		m.Local = localInt != 0
		m.Recovered = recInt != 0
		if lbl := strings.TrimSpace(deviceLabels[m.DeviceID]); lbl != "" {
			m.DeviceLabel = lbl
		}
		if m.DeviceLabel == "" {
			m.DeviceLabel = m.DeviceID
		}
		out.Matches = append(out.Matches, m)
	}
	return out, rows.Err()
}
