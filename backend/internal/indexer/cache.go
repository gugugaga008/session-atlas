package indexer

import "encoding/json"

// Recover display metadata from the current SQLite cache without touching
// session bodies. A stale parse version is deliberately excluded.
func loadSQLiteEnrichment(stateDir string) map[string]fileIndexEntry {
	db, err := OpenReadOnlyIndexDB(stateDir)
	if err != nil {
		return nil
	}
	defer db.Close()
	rows, err := db.Query(`SELECT device_id, agent, COALESCE(account, ''), source_id, relative_path, path,
 size, mtime_ns, local, recovered, auxiliary, title, project, model, cwd, turns,
 has_tool_calls, has_thinking, file_format, created_ms, last_activity_ms,
 last_message_ms, time_fallback, activity_minutes_json FROM sessions WHERE parse_version = ?`, sqliteIndexVersion)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := map[string]fileIndexEntry{}
	for rows.Next() {
		var e fileIndexEntry
		var activity string
		if err := rows.Scan(&e.DeviceID, &e.Agent, &e.Account, &e.SourceID, &e.RelativePath, &e.Path,
			&e.Size, &e.MtimeNS, &e.Local, &e.Recovered, &e.Auxiliary, &e.Title, &e.Project,
			&e.Model, &e.Cwd, &e.Turns, &e.HasToolCalls, &e.HasThinking, &e.Format,
			&e.CreatedMS, &e.LastActivityMS, &e.LastMessageMS, &e.TimeFallback, &activity); err != nil {
			return nil
		}
		if err := json.Unmarshal([]byte(activity), &e.ActivityMinutes); err != nil {
			return nil
		}
		out[enrichmentKey(e)] = e
	}
	if rows.Err() != nil {
		return nil
	}
	return out
}

func parsedSessionBytes(s *ParsedSession) int {
	n := len(s.SystemPrompt) + len(s.Title) + len(s.FirstUserText) + len(s.Turns)*256
	if s.timestamps != nil {
		n += len(s.timestamps.minutes) * 32
	}
	for _, t := range s.Turns {
		n += len(t.Text) + len(t.Thinking)
		if t.Tool != nil {
			n += len(t.Tool.Input) + len(t.Tool.Output) + 256
		}
	}
	return n
}
