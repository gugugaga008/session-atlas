package ai

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const (
	MetaDirName     = "ai-meta"
	TitlesSubdir    = "titles"
	SummariesSubdir = "summaries"
	CardsSubdir     = "cards"
	TemplatesSubdir = "templates"
	DigestsSubdir   = "digests"
)

// SessionHash returns a stable, filesystem-safe 24-hex-char key for a session.
func SessionHash(key protocol.SessionKey) string {
	norm := strings.ToLower(strings.TrimSpace(key.DeviceID)) + "|" +
		strings.ToLower(strings.TrimSpace(key.SourceID)) + "|" +
		filepath.ToSlash(strings.TrimSpace(key.RelativePath))
	sum := sha256.Sum256([]byte(norm))
	return hex.EncodeToString(sum[:12])
}

// MetaRoot returns <ArchiveRoot>/ai-meta.
func MetaRoot(archiveRoot string) string {
	return filepath.Join(archiveRoot, MetaDirName)
}

// SavedTitle is stored as <ArchiveRoot>/ai-meta/titles/<session_hash>.json.
type SavedTitle struct {
	Key        protocol.SessionKey `json:"key"`
	Title      string              `json:"title"`
	TurnsAtGen int                 `json:"turns_at_gen"`
	UpdatedAt  string              `json:"updated_at"`
}

// SavedSummary is stored as <ArchiveRoot>/ai-meta/summaries/<session_hash>.json.
type SavedSummary struct {
	Key       protocol.SessionKey `json:"key"`
	Template  string              `json:"template"`
	Content   string              `json:"content"`
	Brief     string              `json:"brief"`
	UpdatedAt string              `json:"updated_at"`
}

func titleFilePath(archiveRoot string, key protocol.SessionKey) string {
	return filepath.Join(MetaRoot(archiveRoot), TitlesSubdir, SessionHash(key)+".json")
}

func summaryFilePath(archiveRoot string, key protocol.SessionKey) string {
	return filepath.Join(MetaRoot(archiveRoot), SummariesSubdir, SessionHash(key)+".json")
}

func LoadSavedTitle(archiveRoot string, key protocol.SessionKey) (*SavedTitle, error) {
	b, err := os.ReadFile(titleFilePath(archiveRoot, key))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out SavedTitle
	if err := json.Unmarshal(b, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func SaveTitle(archiveRoot string, item SavedTitle) error {
	dir := filepath.Join(MetaRoot(archiveRoot), TitlesSubdir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(titleFilePath(archiveRoot, item.Key), append(b, '\n'), 0644)
}

func LoadSavedSummary(archiveRoot string, key protocol.SessionKey) (*SavedSummary, error) {
	b, err := os.ReadFile(summaryFilePath(archiveRoot, key))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var out SavedSummary
	if err := json.Unmarshal(b, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func SaveSummary(archiveRoot string, item SavedSummary) error {
	dir := filepath.Join(MetaRoot(archiveRoot), SummariesSubdir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(summaryFilePath(archiveRoot, item.Key), append(b, '\n'), 0644)
}

// EnrichSessionList overlays synced ai-meta titles and summary briefs onto a
// SessionListResult without touching any original Agent files.
func EnrichSessionList(archiveRoot string, list *protocol.SessionListResult) {
	if list == nil || archiveRoot == "" {
		return
	}
	for i := range list.Sessions {
		s := &list.Sessions[i]
		key := protocol.SessionKey{
			DeviceID:     s.DeviceID,
			SourceID:     s.SourceID,
			RelativePath: s.RelativePath,
		}
		if st, err := LoadSavedTitle(archiveRoot, key); err == nil && st != nil && strings.TrimSpace(st.Title) != "" {
			s.AITitle = strings.TrimSpace(st.Title)
		}
		if sm, err := LoadSavedSummary(archiveRoot, key); err == nil && sm != nil && strings.TrimSpace(sm.Brief) != "" {
			s.AISummaryBrief = strings.TrimSpace(sm.Brief)
		}
	}
}

// EnrichPreview overlays synced ai-meta title onto a SessionPreview.
func EnrichPreview(archiveRoot string, preview *protocol.SessionPreview) {
	if preview == nil || archiveRoot == "" {
		return
	}
	key := protocol.SessionKey{
		DeviceID:     preview.DeviceID,
		SourceID:     preview.SourceID,
		RelativePath: preview.RelativePath,
	}
	if st, err := LoadSavedTitle(archiveRoot, key); err == nil && st != nil && strings.TrimSpace(st.Title) != "" {
		preview.AITitle = strings.TrimSpace(st.Title)
	}
}

// EnrichFileSearchResult overlays synced ai-meta titles onto file search matches.
func EnrichFileSearchResult(archiveRoot string, res *protocol.FileSearchResult) {
	if res == nil || archiveRoot == "" {
		return
	}
	for i := range res.Matches {
		m := &res.Matches[i]
		key := protocol.SessionKey{
			DeviceID:     m.DeviceID,
			SourceID:     m.SourceID,
			RelativePath: m.RelativePath,
		}
		if st, err := LoadSavedTitle(archiveRoot, key); err == nil && st != nil && strings.TrimSpace(st.Title) != "" {
			m.AITitle = strings.TrimSpace(st.Title)
		}
	}
}
