package indexer

import (
	"os"
	"path/filepath"
	"strings"
)

// titleInput persists the small derived title & summary-ID signal, never a
// transcript body. Stat-based invalidation avoids reading every brain companion
// or opening conversation_summaries.db on warm startup while letting a changed
// title store rename or bind an otherwise unchanged conversation.
type titleInput struct {
	Path            string            `json:"path"`
	Size            int64             `json:"size"`
	MtimeNS         int64             `json:"mtime_ns"`
	Title           string            `json:"title,omitempty"`
	Titles          map[string]string `json:"titles,omitempty"`
	ConversationIDs []string          `json:"conversation_ids,omitempty"`
}

func cachedSessionTitles(roots []string, previous []titleInput) (*sessionTitleIndex, []titleInput) {
	return cachedSessionTitlesWithLocal(roots, roots, previous)
}

func cachedSessionTitlesWithLocal(roots []string, localRoots []string, previous []titleInput) (*sessionTitleIndex, []titleInput) {
	titles := newSessionTitleIndex()
	var inputs []titleInput
	prior := map[string]titleInput{}
	for _, p := range previous {
		prior[p.Path] = p
	}
	localDBPaths := map[string]bool{}
	for _, root := range localRoots {
		clean := filepath.Clean(root)
		for _, candidate := range []string{clean, filepath.Dir(clean), filepath.Dir(filepath.Dir(clean))} {
			localDBPaths[strings.ToLower(filepath.Join(candidate, antigravityTitleDBName))] = true
		}
	}

	seen := map[string]bool{}
	load := func(p string, database bool) (titleInput, bool) {
		st, err := os.Lstat(p)
		if err != nil || !st.Mode().IsRegular() {
			return titleInput{}, false
		}
		input, ok := prior[p]
		needsReload := !ok || input.Size != st.Size() || input.MtimeNS != st.ModTime().UnixNano()
		// Backfill ConversationIDs once if upgrading from a cache written before
		// ConversationIDs was persisted.
		if !needsReload && database && len(input.ConversationIDs) == 0 && len(input.Titles) > 0 {
			needsReload = true
		}
		if needsReload {
			input = titleInput{Path: p, Size: st.Size(), MtimeNS: st.ModTime().UnixNano()}
			if database {
				input.Titles, input.ConversationIDs = readAntigravitySummaryDB(p)
			} else {
				input.Title = brainHeading(readPrefix(p, 8*1024))
			}
		}
		inputs = append(inputs, input)
		return input, true
	}
	// As in loadSessionTitles, database titles take precedence over companions.
	for _, root := range roots {
		clean := filepath.Clean(root)
		for _, candidate := range []string{clean, filepath.Dir(clean), filepath.Dir(filepath.Dir(clean))} {
			p := filepath.Join(candidate, antigravityTitleDBName)
			if seen[p] {
				continue
			}
			seen[p] = true
			if input, ok := load(p, true); ok {
				for uuid, title := range input.Titles {
					titles.add(uuid, title)
				}
				if localDBPaths[strings.ToLower(p)] {
					titles.hasLocalSummaryDB = true
					for _, id := range input.ConversationIDs {
						titles.addLocalSummaryUUID(id)
					}
					for uuid := range input.Titles {
						titles.addLocalSummaryUUID(uuid)
					}
				}
			}
		}
	}
	for _, root := range roots {
		if !strings.EqualFold(filepath.Base(root), "brain") {
			continue
		}
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 || !isUUIDStem(entry.Name()) {
				continue
			}
			for _, name := range []string{"task.md", "implementation_plan.md", "walkthrough.md"} {
				if input, ok := load(filepath.Join(root, entry.Name(), name), false); ok && input.Title != "" {
					titles.add(entry.Name(), input.Title)
					break
				}
			}
		}
	}
	return titles, inputs
}

func brainHeading(data []byte) string {
	fallback := ""
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			return sanitizeShortText(strings.TrimLeft(line, "# "), maxTitleRunes)
		}
		if fallback == "" {
			fallback = sanitizeShortText(line, maxTitleRunes)
		}
	}
	return fallback
}
