package ai

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

// RenderCardsRuleTemplate renders active experience cards into a ready-to-use
// Agent rule file (CLAUDE.md, AGENTS.md, or .cursor/rules/session-atlas.mdc).
func RenderCardsRuleTemplate(cards []protocol.ExperienceCard, format string) (filename, content string) {
	normFmt := strings.ToLower(strings.TrimSpace(format))
	switch normFmt {
	case "agents_md":
		filename = "AGENTS.md"
	case "cursor_mdc":
		filename = "session-atlas.mdc"
	default:
		normFmt = "claude_md"
		filename = "CLAUDE.md"
	}

	// Stable ordering: pinned first, then category, then updated_at desc.
	ordered := append([]protocol.ExperienceCard{}, cards...)
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].Pinned != ordered[j].Pinned {
			return ordered[i].Pinned
		}
		if ordered[i].Category != ordered[j].Category {
			return ordered[i].Category < ordered[j].Category
		}
		return ordered[i].UpdatedAt > ordered[j].UpdatedAt
	})

	catOrder := []string{"coding", "workflow", "pitfall", "style", "other"}
	catTitle := map[string]string{
		"coding":   "编码与工程规范 (Coding Standards)",
		"workflow": "协作与工作流偏好 (Workflow)",
		"pitfall":  "已知坑点与避坑清单 (Pitfalls & Guardrails)",
		"style":    "沟通与输出风格 (Communication Style)",
		"other":    "其他长期约定 (Other)",
	}
	grouped := map[string][]protocol.ExperienceCard{}
	for _, c := range ordered {
		cat := strings.ToLower(strings.TrimSpace(c.Category))
		if _, ok := catTitle[cat]; !ok {
			cat = "other"
		}
		grouped[cat] = append(grouped[cat], c)
	}

	var b strings.Builder
	now := time.Now().Format("2006-01-02")

	switch normFmt {
	case "cursor_mdc":
		b.WriteString("---\n")
		b.WriteString("description: Personal engineering preferences, coding standards, and pitfall guardrails exported from SessionAtlas\n")
		b.WriteString("globs:\n")
		b.WriteString("alwaysApply: true\n")
		b.WriteString("---\n\n")
		b.WriteString("# Personal Engineering Rules (SessionAtlas)\n\n")
		b.WriteString(fmt.Sprintf("> Generated from %d curated experience cards on %s.\n\n", len(ordered), now))
	case "agents_md":
		b.WriteString("# AGENTS.md\n\n")
		b.WriteString(fmt.Sprintf("> Exported from SessionAtlas (%d curated experience cards, %s).\n", len(ordered), now))
		b.WriteString("> Follow these personal engineering rules and guardrails across all tasks in this repository.\n\n")
	default:
		b.WriteString("# CLAUDE.md\n\n")
		b.WriteString(fmt.Sprintf("> Exported from SessionAtlas (%d curated experience cards, %s).\n", len(ordered), now))
		b.WriteString("> Persistent user preferences, coding standards, and known pitfalls.\n\n")
	}

	if len(ordered) == 0 {
		b.WriteString("_(暂无符合条件的已采纳经验卡片)_\n")
		return filename, b.String()
	}

	for _, cat := range catOrder {
		items := grouped[cat]
		if len(items) == 0 {
			continue
		}
		b.WriteString("## " + catTitle[cat] + "\n\n")
		for _, item := range items {
			prefix := "- "
			if item.Pinned {
				prefix = "- **[置顶]** "
			}
			b.WriteString(prefix + "**" + strings.TrimSpace(item.Title) + "**\n")
			for _, line := range strings.Split(strings.TrimSpace(item.Content), "\n") {
				line = strings.TrimSpace(line)
				if line != "" {
					b.WriteString("  " + line + "\n")
				}
			}
			b.WriteString("\n")
		}
	}
	return filename, strings.TrimRight(b.String(), "\n") + "\n"
}

// ExportCardsRuleTemplate renders (and optionally writes to a user-selected safe
// directory) an Agent rule file from active experience cards. It NEVER modifies
// managed Agent source directories, .sync, or archive_root.
func ExportCardsRuleTemplate(cfg protocol.Config, stateDir string, req protocol.CardsRuleExportRequest) (*protocol.CardsRuleExportResult, error) {
	allCards, err := ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{
		Status:   "active",
		Category: req.Category,
	})
	if err != nil {
		return nil, err
	}
	selected := allCards
	if len(req.CardIDs) > 0 {
		allow := map[string]bool{}
		for _, id := range req.CardIDs {
			allow[strings.TrimSpace(id)] = true
		}
		selected = make([]protocol.ExperienceCard, 0, len(req.CardIDs))
		for _, c := range allCards {
			if allow[c.ID] {
				selected = append(selected, c)
			}
		}
	}

	format := strings.ToLower(strings.TrimSpace(req.Format))
	if format != "agents_md" && format != "cursor_mdc" {
		format = "claude_md"
	}
	filename, content := RenderCardsRuleTemplate(selected, format)
	res := &protocol.CardsRuleExportResult{
		Format:    format,
		Filename:  filename,
		Content:   content,
		CardCount: len(selected),
	}

	outDir := strings.TrimSpace(req.OutDir)
	if outDir == "" {
		return res, nil
	}

	// Safety boundary: never write into managed source dirs, .sync, or archive_root.
	realOut, err := config.ResolveCanonical(outDir)
	if err != nil {
		return nil, err
	}
	if realState, err := config.ResolveCanonical(stateDir); err == nil && (config.Within(realState, realOut) || config.Within(realOut, realState)) {
		return nil, errors.New("导出目录不能位于 .sync 内部目录中")
	}
	if strings.TrimSpace(cfg.ArchiveRoot) != "" {
		if realArchive, err := config.ResolveCanonical(cfg.ArchiveRoot); err == nil && (config.Within(realArchive, realOut) || config.Within(realOut, realArchive)) {
			return nil, errors.New("导出目录不能位于归档备份目录内")
		}
	}
	for _, s := range cfg.Sources {
		if strings.TrimSpace(s.Path) == "" {
			continue
		}
		if realSrc, err := config.ResolveCanonical(s.Path); err == nil && (config.Within(realSrc, realOut) || config.Within(realOut, realSrc)) {
			return nil, errors.New("导出目录不能位于 Agent 原始记录目录内")
		}
	}

	if err := os.MkdirAll(realOut, 0755); err != nil {
		return nil, err
	}
	targetPath := filepath.Join(realOut, filename)
	// Avoid silently overwriting an existing file by appending a numeric suffix.
	if _, err := os.Stat(targetPath); err == nil {
		ext := filepath.Ext(filename)
		base := strings.TrimSuffix(filename, ext)
		for i := 1; i <= 99; i++ {
			cand := filepath.Join(realOut, fmt.Sprintf("%s-%d%s", base, i, ext))
			if _, statErr := os.Stat(cand); os.IsNotExist(statErr) {
				targetPath = cand
				break
			}
		}
	}
	if err := config.WriteFileAtomic(targetPath, []byte(content), 0644); err != nil {
		return nil, err
	}
	res.WrittenPath = targetPath
	return res, nil
}
