package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

func digestsDir(archiveRoot string) string {
	return filepath.Join(MetaRoot(archiveRoot), DigestsSubdir)
}

func digestFilePath(archiveRoot, id string) string {
	return filepath.Join(digestsDir(archiveRoot), id+".json")
}

// ResolveDigestWindow calculates the [from, to) local time range, period key,
// and human-friendly title for a daily or weekly digest preset.
func ResolveDigestWindow(kind, preset string, now time.Time) (normKind, periodKey, title string, fromMS, toMS int64) {
	loc := now.Location()
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	normKind = strings.ToLower(strings.TrimSpace(kind))
	normPreset := strings.ToLower(strings.TrimSpace(preset))

	if normKind == "weekly" || normPreset == "this_week" || normPreset == "last_week" {
		normKind = "weekly"
		// Monday as week start.
		wd := int(todayStart.Weekday())
		if wd == 0 {
			wd = 7
		}
		weekStart := todayStart.AddDate(0, 0, -(wd - 1))
		if normPreset == "last_week" {
			weekStart = weekStart.AddDate(0, 0, -7)
		}
		weekEnd := weekStart.AddDate(0, 0, 7)
		year, week := weekStart.ISOWeek()
		periodKey = fmt.Sprintf("%04d-W%02d", year, week)
		title = fmt.Sprintf("周报 · %s（%s ~ %s）", periodKey, weekStart.Format("01-02"), weekEnd.AddDate(0, 0, -1).Format("01-02"))
		return normKind, periodKey, title, weekStart.UnixMilli(), weekEnd.UnixMilli()
	}

	normKind = "daily"
	dayStart := todayStart
	if normPreset == "yesterday" {
		dayStart = todayStart.AddDate(0, 0, -1)
	}
	dayEnd := dayStart.AddDate(0, 0, 1)
	periodKey = dayStart.Format("2006-01-02")
	title = fmt.Sprintf("日报 · %s", periodKey)
	return normKind, periodKey, title, dayStart.UnixMilli(), dayEnd.UnixMilli()
}

// ListDigests reads all saved daily/weekly digests from ai-meta/digests/.
func ListDigests(archiveRoot, kind string) ([]protocol.DigestItem, error) {
	out := []protocol.DigestItem{}
	if strings.TrimSpace(archiveRoot) == "" {
		return out, nil
	}
	dir := digestsDir(archiveRoot)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, err
	}
	filterKind := strings.ToLower(strings.TrimSpace(kind))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			continue
		}
		var item protocol.DigestItem
		if json.Unmarshal(b, &item) != nil || item.ID == "" {
			continue
		}
		if filterKind != "" && filterKind != "all" && item.Kind != filterKind {
			continue
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].PeriodKey != out[j].PeriodKey {
			return out[i].PeriodKey > out[j].PeriodKey
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out, nil
}

// HasDigest reports whether a digest with id "<kind>-<periodKey>" already exists.
func HasDigest(archiveRoot, kind, periodKey string) bool {
	if strings.TrimSpace(archiveRoot) == "" {
		return false
	}
	id := strings.ToLower(kind) + "-" + periodKey
	_, err := os.Stat(digestFilePath(archiveRoot, id))
	return err == nil
}

func saveDigest(archiveRoot string, item protocol.DigestItem) error {
	dir := digestsDir(archiveRoot)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(digestFilePath(archiveRoot, item.ID), append(b, '\n'), 0644)
}

// DeleteDigest deletes one saved digest JSON file from ai-meta/digests/.
func DeleteDigest(archiveRoot, id string) error {
	id = strings.TrimSpace(id)
	if id == "" || strings.ContainsAny(id, "/\\..") {
		return errors.New("无效的复盘 ID")
	}
	path := digestFilePath(archiveRoot, id)
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// GenerateDigest collects qualifying sessions in the requested daily/weekly
// window, filters short noise sessions, groups by project, calls the configured
// LLM (with pre-send redaction), and saves the digest into ai-meta/digests/.
func GenerateDigest(ctx context.Context, cfg protocol.Config, stateDir string, req protocol.AIDigestsGenerateRequest, client *Client) (*protocol.DigestItem, error) {
	return GenerateDigestAt(ctx, cfg, stateDir, req, time.Now(), client)
}

func GenerateDigestAt(ctx context.Context, cfg protocol.Config, stateDir string, req protocol.AIDigestsGenerateRequest, now time.Time, client *Client) (*protocol.DigestItem, error) {
	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	prov, route, err := ResolveRoute(aiCfg, "summary")
	if err != nil {
		return nil, err
	}
	kind, periodKey, title, fromMS, toMS := ResolveDigestWindow(req.Kind, req.Preset, now)
	if strings.TrimSpace(req.PeriodKey) != "" {
		periodKey = strings.TrimSpace(req.PeriodKey)
	}

	minTurns := req.MinTurns
	if minTurns <= 0 {
		minTurns = aiCfg.DigestPolicy.MinTurns
	}
	if minTurns <= 0 {
		minTurns = 2
	}
	compact := aiCfg.DigestPolicy.Compact
	if req.Compact != nil {
		compact = *req.Compact
	}

	listRes, err := indexer.ListSessions(cfg, stateDir, protocol.SessionListRequest{
		TimeField:  "activity",
		TimeFromMS: &fromMS,
		TimeToMS:   &toMS,
		HideEmpty:  true,
		IncludeAux: false,
		Sort:       "recent",
		Limit:      200,
	})
	if err != nil {
		return nil, err
	}

	keys := []protocol.SessionKey{}
	projSet := map[string]bool{}
	projects := []string{}
	for _, s := range listRes.Sessions {
		if s.Auxiliary || s.Turns < minTurns {
			continue
		}
		keys = append(keys, protocol.SessionKey{
			DeviceID:     s.DeviceID,
			SourceID:     s.SourceID,
			RelativePath: s.RelativePath,
		})
		if p := strings.TrimSpace(s.Project); p != "" && !projSet[p] {
			projSet[p] = true
			projects = append(projects, p)
		}
		if len(keys) >= 40 {
			break
		}
	}
	if len(keys) == 0 {
		return nil, fmt.Errorf("时间范围（%s）内没有达到 %d 轮的有效会话，无法生成复盘", periodKey, minTurns)
	}

	built, err := BuildSessionsContext(cfg, stateDir, keys, compact, aiCfg.Redaction, prov.IsLocal)
	if err != nil {
		return nil, err
	}

	if client == nil {
		client = NewClient(prov.TimeoutSec)
	}

	var sysPrompt string
	if kind == "weekly" {
		sysPrompt = "你是资深研发复盘助手。请将本周多条跨项目 AI 编程会话整理为一份高质量《技术周报》。" +
			"按项目分组输出：\n1. 本周核心交付与里程碑\n2. 关键技术决策与架构演进\n3. 解决的典型疑难问题与踩坑记录\n4. 下周待办与风险提示\n" +
			"要求：客观精炼、使用 Markdown、引用关键文件或模块名，绝不编造对话中未出现的内容。"
	} else {
		sysPrompt = "你是资深研发复盘助手。请将当天多条 AI 编程会话整理为一份清晰紧凑的《每日工作日报》。" +
			"按项目分组输出：\n1. 今日完成事项（含主要改动模块）\n2. 排查与解决的问题\n3. 遗留事项与明日接力重点\n" +
			"要求：精炼直接、适合复盘与汇报、使用 Markdown，绝不编造对话中未出现的内容。"
	}

	userMsg := fmt.Sprintf("复盘周期：%s\n涉及项目：%s\n会话数量：%d\n\n以下是经脱敏的会话内容：\n\n%s",
		title, strings.Join(projects, "、"), len(keys), built.Text)

	content, err := client.Complete(ctx, prov, route.Model, sysPrompt, []ChatMessage{
		{Role: "user", Content: userMsg},
	}, route.Temperature)
	if err != nil {
		return nil, err
	}

	ts := time.Now().UTC().Format(time.RFC3339)
	id := kind + "-" + periodKey
	item := protocol.DigestItem{
		ID:           id,
		Kind:         kind,
		PeriodKey:    periodKey,
		Title:        title,
		Content:      strings.TrimSpace(content),
		SessionCount: len(keys),
		Projects:     projects,
		SessionKeys:  keys,
		CreatedAt:    ts,
		UpdatedAt:    ts,
	}
	if err := saveDigest(cfg.ArchiveRoot, item); err != nil {
		return nil, err
	}
	return &item, nil
}
