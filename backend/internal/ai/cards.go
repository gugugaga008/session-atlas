package ai

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

func cardsDir(archiveRoot string) string {
	return filepath.Join(MetaRoot(archiveRoot), CardsSubdir)
}

func cardFilePath(archiveRoot, id string) string {
	safe := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, strings.TrimSpace(id))
	return filepath.Join(cardsDir(archiveRoot), safe+".json")
}

func loadAllCardsRaw(archiveRoot string) ([]protocol.ExperienceCard, error) {
	dir := cardsDir(archiveRoot)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []protocol.ExperienceCard{}, nil
		}
		return nil, err
	}
	cards := make([]protocol.ExperienceCard, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			continue
		}
		var card protocol.ExperienceCard
		if json.Unmarshal(b, &card) != nil || card.ID == "" {
			continue
		}
		cards = append(cards, card)
	}
	return cards, nil
}

func saveCard(archiveRoot string, card protocol.ExperienceCard) error {
	if err := os.MkdirAll(cardsDir(archiveRoot), 0755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(card, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(cardFilePath(archiveRoot, card.ID), append(b, '\n'), 0644)
}

// ListCards lists non-deleted experience cards with optional status/category/query filters.
func ListCards(archiveRoot string, req protocol.AICardsListRequest) ([]protocol.ExperienceCard, error) {
	all, err := loadAllCardsRaw(archiveRoot)
	if err != nil {
		return nil, err
	}
	status := strings.TrimSpace(req.Status)
	category := strings.TrimSpace(req.Category)
	needle := strings.ToLower(strings.TrimSpace(req.Query))

	out := make([]protocol.ExperienceCard, 0, len(all))
	for _, c := range all {
		if c.Status == "deleted" {
			continue
		}
		if status != "" && status != "all" && c.Status != status {
			continue
		}
		if category != "" && category != "all" && c.Category != category {
			continue
		}
		if needle != "" {
			hay := strings.ToLower(c.Title + " " + c.Content + " " + strings.Join(c.Tags, " "))
			if !strings.Contains(hay, needle) {
				continue
			}
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Pinned != out[j].Pinned {
			return out[i].Pinned
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out, nil
}

// UpsertCard creates or updates a single experience card in ai-meta/cards/.
func UpsertCard(archiveRoot string, card protocol.ExperienceCard) (protocol.ExperienceCard, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	if strings.TrimSpace(card.ID) == "" {
		card.ID = "card-" + config.RandomHex(8)
	}
	if strings.TrimSpace(card.Title) == "" && strings.TrimSpace(card.Content) == "" {
		return card, errors.New("卡片标题和内容不能同时为空")
	}
	switch card.Category {
	case "style", "coding", "workflow", "pitfall", "other":
	default:
		card.Category = "other"
	}
	switch card.Status {
	case "draft", "active", "archived", "deleted":
	default:
		card.Status = "active"
	}
	if card.CreatedAt == "" {
		card.CreatedAt = now
	}
	card.UpdatedAt = now
	if err := saveCard(archiveRoot, card); err != nil {
		return card, err
	}
	return card, nil
}

// DeleteCard performs a soft delete (status="deleted") so Syncthing syncs the
// deletion across paired devices without resurrection.
func DeleteCard(archiveRoot, id string) error {
	if strings.TrimSpace(id) == "" {
		return errors.New("缺少卡片 ID")
	}
	path := cardFilePath(archiveRoot, id)
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var card protocol.ExperienceCard
	if err := json.Unmarshal(b, &card); err != nil {
		return err
	}
	card.Status = "deleted"
	card.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return saveCard(archiveRoot, card)
}

// MergeCards merges source card into target card and soft-deletes the source.
func MergeCards(archiveRoot string, req protocol.AICardsMergeRequest) error {
	if req.TargetID == "" || req.SourceID == "" || req.TargetID == req.SourceID {
		return errors.New("合并参数无效")
	}
	all, err := loadAllCardsRaw(archiveRoot)
	if err != nil {
		return err
	}
	var target, source *protocol.ExperienceCard
	for i := range all {
		if all[i].ID == req.TargetID {
			target = &all[i]
		}
		if all[i].ID == req.SourceID {
			source = &all[i]
		}
	}
	if target == nil || source == nil {
		return errors.New("未找到要合并的卡片")
	}
	if strings.TrimSpace(req.Title) != "" {
		target.Title = strings.TrimSpace(req.Title)
	}
	if strings.TrimSpace(req.Content) != "" {
		target.Content = strings.TrimSpace(req.Content)
	} else if !strings.Contains(target.Content, source.Content) && strings.TrimSpace(source.Content) != "" {
		target.Content = strings.TrimSpace(target.Content) + "\n" + strings.TrimSpace(source.Content)
	}
	// Merge source_keys deduplicated
	seen := map[string]bool{}
	for _, k := range target.SourceKeys {
		seen[SessionHash(k)] = true
	}
	for _, k := range source.SourceKeys {
		h := SessionHash(k)
		if !seen[h] {
			seen[h] = true
			target.SourceKeys = append(target.SourceKeys, k)
		}
	}
	target.Status = "active"
	target.DuplicateOf = ""
	target.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	if err := saveCard(archiveRoot, *target); err != nil {
		return err
	}
	return DeleteCard(archiveRoot, source.ID)
}

func cardBigrams(s string) map[string]struct{} {
	runes := []rune(strings.ToLower(strings.TrimSpace(s)))
	out := map[string]struct{}{}
	for i := 0; i+1 < len(runes); i++ {
		if runes[i] == ' ' || runes[i+1] == ' ' {
			continue
		}
		out[string(runes[i:i+2])] = struct{}{}
	}
	return out
}

func findLikelyDuplicate(title, content string, active []protocol.ExperienceCard) string {
	a := cardBigrams(title + " " + content)
	if len(a) == 0 {
		return ""
	}
	bestID := ""
	bestScore := 0.0
	for _, c := range active {
		b := cardBigrams(c.Title + " " + c.Content)
		if len(b) == 0 {
			continue
		}
		inter := 0
		for k := range a {
			if _, ok := b[k]; ok {
				inter++
			}
		}
		union := len(a) + len(b) - inter
		if union == 0 {
			continue
		}
		score := float64(inter) / float64(union)
		if score > bestScore && score >= 0.35 {
			bestScore = score
			bestID = c.ID
		}
	}
	return bestID
}

// ExtractCards distills user preferences, coding conventions, workflow habits,
// and pitfalls from 1..N sessions into draft cards in ai-meta/cards/.
// It NEVER modifies any external project files.
func ExtractCards(
	ctx context.Context,
	cfg protocol.Config,
	stateDir string,
	req protocol.AICardsExtractRequest,
	client *Client,
) ([]protocol.ExperienceCard, error) {
	if len(req.Keys) == 0 {
		return nil, errors.New("请至少选择一条会话用于提取经验卡片")
	}
	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	provider, route, err := ResolveRoute(aiCfg, "cards")
	if err != nil {
		return nil, err
	}
	if client == nil {
		client = NewClient(provider.TimeoutSec)
	}
	built, err := BuildSessionsContext(cfg, stateDir, req.Keys, req.Compact, aiCfg.Redaction, provider.IsLocal)
	if err != nil {
		return nil, err
	}

	sysPrompt := strings.TrimSpace(route.PromptTemplate)
	if sysPrompt == "" {
		sysPrompt = `你是个人工程经验与偏好沉淀专家。请从以下历史对话中提炼可长期复用的个人偏好、编码规范、工作流习惯与技术避坑经验（不要写一次性具体任务日志）。
严格输出 JSON 数组（不要输出任何 Markdown 代码块以外的解释），每项结构如下：
[{"title":"简短标题(<=24字)","content":"可直接复用的清晰规范或避坑要点","category":"style|coding|workflow|pitfall|other","tags":["标签1"]}]
最多提炼 6 条高价值条目；若无值得沉淀的长期经验，返回空数组 []。`
	}

	reply, err := client.Complete(ctx, provider, route.Model, sysPrompt, []ChatMessage{{
		Role:    "user",
		Content: built.Text,
	}}, route.Temperature)
	if err != nil {
		return nil, err
	}

	parsed := parseExtractedCardsJSON(reply)
	active, _ := ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{Status: "active"})
	now := time.Now().UTC().Format(time.RFC3339)

	created := make([]protocol.ExperienceCard, 0, len(parsed))
	for _, item := range parsed {
		if strings.TrimSpace(item.Title) == "" && strings.TrimSpace(item.Content) == "" {
			continue
		}
		dupID := findLikelyDuplicate(item.Title, item.Content, active)
		card := protocol.ExperienceCard{
			ID:          "card-" + config.RandomHex(8),
			Title:       strings.TrimSpace(item.Title),
			Content:     strings.TrimSpace(item.Content),
			Category:    item.Category,
			Tags:        item.Tags,
			Status:      "draft",
			SourceKeys:  req.Keys,
			DuplicateOf: dupID,
			CreatedAt:   now,
			UpdatedAt:   now,
		}
		saved, uerr := UpsertCard(cfg.ArchiveRoot, card)
		if uerr == nil {
			created = append(created, saved)
		}
	}
	return created, nil
}

type rawExtractedCard struct {
	Title    string   `json:"title"`
	Content  string   `json:"content"`
	Category string   `json:"category"`
	Tags     []string `json:"tags"`
}

func parseExtractedCardsJSON(raw string) []rawExtractedCard {
	s := strings.TrimSpace(raw)
	if start := strings.IndexByte(s, '['); start >= 0 {
		if end := strings.LastIndexByte(s, ']'); end > start {
			s = s[start : end+1]
		}
	}
	var out []rawExtractedCard
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		return nil
	}
	return out
}
