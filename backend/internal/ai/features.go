package ai

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

var uuidLikeRe = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// IsPoorTitle detects low-signal original titles (bare UUIDs, filenames,
// generic greetings, or overly long truncated first messages).
func IsPoorTitle(title string) bool {
	s := strings.TrimSpace(title)
	if s == "" || len([]rune(s)) < 4 || len([]rune(s)) > 60 {
		return true
	}
	if uuidLikeRe.MatchString(s) {
		return true
	}
	lower := strings.ToLower(s)
	if strings.HasSuffix(lower, ".jsonl") || strings.HasSuffix(lower, ".json") || strings.HasSuffix(lower, ".md") {
		return true
	}
	poorPrefixes := []string{"hi", "hello", "hey", "你好", "您好", "帮我看看", "请问", "测试", "test"}
	for _, p := range poorPrefixes {
		if lower == p || strings.HasPrefix(lower, p+" ") || strings.HasPrefix(lower, p+"，") || strings.HasPrefix(lower, p+",") {
			return true
		}
	}
	return false
}

// GenerateTitles generates or saves AI short titles for 1..N sessions.
func GenerateTitles(
	ctx context.Context,
	cfg protocol.Config,
	stateDir string,
	req protocol.AIGenerateTitleRequest,
	client *Client,
) ([]protocol.AITitleResult, error) {
	if len(req.Keys) == 0 {
		return nil, errors.New("请至少选择一条会话")
	}
	now := time.Now().UTC().Format(time.RFC3339)

	// Manual custom title override (single session, no LLM call).
	if strings.TrimSpace(req.CustomTitle) != "" && len(req.Keys) == 1 {
		key := req.Keys[0]
		title := strings.TrimSpace(req.CustomTitle)
		item := SavedTitle{Key: key, Title: title, TurnsAtGen: 0, UpdatedAt: now}
		if err := SaveTitle(cfg.ArchiveRoot, item); err != nil {
			return nil, err
		}
		return []protocol.AITitleResult{{
			Key:       key,
			Title:     title,
			UpdatedAt: now,
		}}, nil
	}

	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	provider, route, err := ResolveRoute(aiCfg, "title")
	if err != nil {
		return nil, err
	}
	if client == nil {
		client = NewClient(provider.TimeoutSec)
	}

	sysPrompt := strings.TrimSpace(route.PromptTemplate)
	if sysPrompt == "" {
		sysPrompt = "你是一个技术对话归档助手。请根据对话内容提炼一个精准、简明、一眼看懂核心主题的短标题（中文 8-22 字或英文 4-10 词）。只输出标题本身，不要加引号、序号或任何解释。"
	}

	results := make([]protocol.AITitleResult, 0, len(req.Keys))
	for _, key := range req.Keys {
		preview, perr := indexer.PreviewSession(cfg, stateDir, protocol.SessionPreviewRequest{
			DeviceID:     key.DeviceID,
			SourceID:     key.SourceID,
			RelativePath: key.RelativePath,
			OffsetTurn:   0,
			Limit:        40,
		})
		if perr != nil {
			results = append(results, protocol.AITitleResult{Key: key, Skipped: true, SkipReason: perr.Error()})
			continue
		}
		turns := preview.TotalTurns
		if turns == 0 {
			turns = len(preview.Turns)
		}
		if !req.Force {
			if turns < aiCfg.TitlePolicy.MinTurns {
				results = append(results, protocol.AITitleResult{
					Key:        key,
					Skipped:    true,
					SkipReason: fmt.Sprintf("轮次不足 %d 轮（当前 %d 轮）", aiCfg.TitlePolicy.MinTurns, turns),
				})
				continue
			}
			if existing, _ := LoadSavedTitle(cfg.ArchiveRoot, key); existing != nil && existing.Title != "" {
				canRerun := aiCfg.TitlePolicy.AutoRerunEnabled && (turns-existing.TurnsAtGen >= aiCfg.TitlePolicy.RerunTurnDelta)
				if !canRerun {
					results = append(results, protocol.AITitleResult{
						Key:        key,
						Title:      existing.Title,
						TurnsAtGen: existing.TurnsAtGen,
						Skipped:    true,
						SkipReason: "已有 AI 短标题（未达到重跑阈值）",
						UpdatedAt:  existing.UpdatedAt,
					})
					continue
				}
			}
		}

		built, berr := BuildSessionsContext(cfg, stateDir, []protocol.SessionKey{key}, true, aiCfg.Redaction, provider.IsLocal)
		if berr != nil {
			results = append(results, protocol.AITitleResult{Key: key, Skipped: true, SkipReason: berr.Error()})
			continue
		}
		if !req.Force && aiCfg.TitlePolicy.MinChars > 0 && built.Chars < aiCfg.TitlePolicy.MinChars {
			results = append(results, protocol.AITitleResult{
				Key:        key,
				Skipped:    true,
				SkipReason: fmt.Sprintf("正文字符数不足 %d 字", aiCfg.TitlePolicy.MinChars),
			})
			continue
		}
		snippet := built.Text
		if len([]rune(snippet)) > 8000 {
			snippet = string([]rune(snippet)[:8000])
		}
		reply, cerr := client.Complete(ctx, provider, route.Model, sysPrompt, []ChatMessage{{
			Role:    "user",
			Content: "请为以下对话生成一个精准短标题：\n\n" + snippet,
		}}, route.Temperature)
		if cerr != nil {
			return nil, cerr
		}
		cleanTitle := strings.TrimSpace(strings.Trim(reply, "\"'「」《》`"))
		if nl := strings.IndexByte(cleanTitle, '\n'); nl > 0 {
			cleanTitle = strings.TrimSpace(cleanTitle[:nl])
		}
		saved := SavedTitle{
			Key:        key,
			Title:      cleanTitle,
			TurnsAtGen: turns,
			UpdatedAt:  now,
		}
		if err := SaveTitle(cfg.ArchiveRoot, saved); err != nil {
			return nil, err
		}
		results = append(results, protocol.AITitleResult{
			Key:        key,
			Title:      cleanTitle,
			TurnsAtGen: turns,
			UpdatedAt:  now,
		})
	}
	return results, nil
}

func summaryPromptForTemplate(template string, batch bool, custom string) string {
	if strings.TrimSpace(custom) != "" {
		return custom
	}
	if batch {
		switch template {
		case "topic":
			return "你是技术架构与研发复盘专家。请梳理以下多条跨天/同专题对话的完整演进脉络，输出清晰 Markdown：\n1. **专题背景与演进路径**（按时间或阶段梳理需求变化）\n2. **关键技术决策与最终落地方案**\n3. **涉及核心文件与模块**\n4. **遗留风险与后续待办**"
		case "compare":
			return "你是技术评审专家。请对比以下多条对话中解决问题的不同思路、方案或不同 Agent 的表现，输出结构化 Markdown：\n1. **各会话核心方案概览**\n2. **方案对比（优势 / 局限 / 适用场景）**\n3. **推荐结论与最佳实践**"
		default: // daily
			return "你是研发效率助手。请将以下多条对话合并去重，生成可直接用于日报/周报/阶段复盘的 Markdown 总结：\n1. **核心进展与产出汇总**（按项目/模块归类）\n2. **解决的关键问题与踩坑记录**\n3. **涉及改动与验证情况**\n4. **下一步计划与遗留 TODO**"
		}
	}
	switch template {
	case "quick3":
		return "请用 3 句话极简速览这段对话的核心目标、最终结果与最关键结论（Markdown 无序列表，每句不超过 40 字）。"
	case "debug":
		return "你是资深排错专家。请从排错复盘视角总结以下对话（Markdown）：\n1. **故障现象与复现条件**\n2. **排查路径与排除的错误假设**\n3. **根本原因（Root Cause）**\n4. **修复方案与防复发建议**"
	default: // structured
		return "你是资深研发复盘助手。请为以下对话输出结构化 Markdown 总结，必须包含以下四个一级小节：\n## 原始目标\n简述想解决的核心问题。\n## 关键决策与踩坑\n尝试了什么、排除了什么、核心原因或取舍是什么。\n## 最终结果与改动\n产出了什么、涉及哪些关键文件/命令/配置。\n## 遗留待办（TODO）\n尚未完成或后续需注意的事项（如无则写「无」）。"
	}
}

func extractBriefLine(markdown string) string {
	for _, raw := range strings.Split(markdown, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "---") {
			continue
		}
		line = strings.TrimLeft(line, "-*•1234567890. ")
		line = strings.ReplaceAll(line, "**", "")
		line = strings.TrimSpace(line)
		if line != "" {
			runes := []rune(line)
			if len(runes) > 90 {
				return string(runes[:90]) + "…"
			}
			return line
		}
	}
	return ""
}

// Summarize produces a single-session or batch summary; single-session results
// are persisted under <ArchiveRoot>/ai-meta/summaries/.
func Summarize(
	ctx context.Context,
	cfg protocol.Config,
	stateDir string,
	req protocol.AISummarizeRequest,
	client *Client,
) (*protocol.AISummaryResult, error) {
	if len(req.Keys) == 0 {
		return nil, errors.New("请至少选择一条会话")
	}
	now := time.Now().UTC().Format(time.RFC3339)
	tpl := strings.TrimSpace(req.Template)
	if tpl == "" {
		if len(req.Keys) > 1 {
			tpl = "daily"
		} else {
			tpl = "structured"
		}
	}

	// Manual edit persistence for single-session summary.
	if strings.TrimSpace(req.ManualOverride) != "" && len(req.Keys) == 1 {
		content := strings.TrimSpace(req.ManualOverride)
		brief := extractBriefLine(content)
		if err := SaveSummary(cfg.ArchiveRoot, SavedSummary{
			Key:       req.Keys[0],
			Template:  tpl,
			Content:   content,
			Brief:     brief,
			UpdatedAt: now,
		}); err != nil {
			return nil, err
		}
		return &protocol.AISummaryResult{
			Keys:      req.Keys,
			Template:  tpl,
			Content:   content,
			Brief:     brief,
			UpdatedAt: now,
			Saved:     true,
		}, nil
	}

	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	provider, route, err := ResolveRoute(aiCfg, "summary")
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
	custom := req.CustomPrompt
	if custom == "" {
		custom = route.PromptTemplate
	}
	sysPrompt := summaryPromptForTemplate(tpl, len(req.Keys) > 1, custom)
	reply, err := client.Complete(ctx, provider, route.Model, sysPrompt, []ChatMessage{{
		Role:    "user",
		Content: built.Text,
	}}, route.Temperature)
	if err != nil {
		return nil, err
	}

	brief := extractBriefLine(reply)
	saved := false
	if len(req.Keys) == 1 {
		if err := SaveSummary(cfg.ArchiveRoot, SavedSummary{
			Key:       req.Keys[0],
			Template:  tpl,
			Content:   reply,
			Brief:     brief,
			UpdatedAt: now,
		}); err == nil {
			saved = true
		}
	}
	return &protocol.AISummaryResult{
		Keys:      req.Keys,
		Template:  tpl,
		Content:   reply,
		Brief:     brief,
		UpdatedAt: now,
		Saved:     saved,
	}, nil
}

// GenerateHandoff generates a high-density cross-device handoff prompt that can
// be pasted directly into a fresh AI Agent session on another machine.
func GenerateHandoff(
	ctx context.Context,
	cfg protocol.Config,
	stateDir string,
	req protocol.AIHandoffRequest,
	client *Client,
) (*protocol.AIHandoffResult, error) {
	if len(req.Keys) == 0 {
		return nil, errors.New("请至少选择一条会话")
	}
	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	provider, route, err := ResolveRoute(aiCfg, "handoff")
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

	sysPrompt := strings.TrimSpace(req.CustomPrompt)
	if sysPrompt == "" {
		sysPrompt = strings.TrimSpace(route.PromptTemplate)
	}
	if sysPrompt == "" {
		sysPrompt = "你是客观的会话交接记录整理助手。请将以下历史对话整理成一份高密度的「接力上下文」（Markdown 格式），仅客观陈述之前已经发生的情况与当前状态，严格包含以下 4 个部分：\n1. **历史背景与原始目标**（对话要处理的问题与已知上下文）\n2. **已执行的操作与改动记录**（按事实列明涉及的文件路径、代码/配置改动、执行过的命令与结果）\n3. **已确认的事实与现象**（已验证的约束、复现出的报错、排查过程中确认的客观现象）\n4. **截至对话结束时的当前状态**（已完成部分、未完成部分以及停留在何处）\n严格要求：\n- 只陈述客观事实，忠实还原历史对话中实际发生的情况。\n- 严禁提出任何建议、改进措施、解决方案、排查思路或下一步行动计划。\n- 严禁主观推测或编造对话中未出现的信息。"
	}

	reply, err := client.Complete(ctx, provider, route.Model, sysPrompt, []ChatMessage{{
		Role:    "user",
		Content: built.Text,
	}}, route.Temperature)
	if err != nil {
		return nil, err
	}
	return &protocol.AIHandoffResult{
		Content:   reply,
		UpdatedAt: time.Now().UTC().Format(time.RFC3339),
	}, nil
}

// Chat executes a stateless, temporary multi-session Q&A turn with mandatory
// traceable citation anchors like [会话 A · 第 12 轮]. Nothing is persisted.
func Chat(
	ctx context.Context,
	cfg protocol.Config,
	stateDir string,
	req protocol.AIChatRequest,
	client *Client,
) (*protocol.AIChatResult, error) {
	if len(req.Keys) == 0 {
		return nil, errors.New("请至少挂载一条会话作为上下文")
	}
	if len(req.Messages) == 0 {
		return nil, errors.New("请输入提问内容")
	}
	aiCfg, err := LoadConfig(stateDir)
	if err != nil {
		return nil, err
	}
	provider, route, err := ResolveRoute(aiCfg, "chat")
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
		sysPrompt = "你是多会话技术问答助手。请严格基于下方提供的历史对话内容回答用户问题。\n【强制引用规范】每当你引用某个结论、改动、命令、报错或决策时，必须在句末使用精确的来源锚点格式标注，例如 `[会话 A · 第 12 轮]`（会话字母与轮次号必须与上下文标记完全一致）。若上下文中没有相关信息，请明确说明，绝不编造。"
	}
	fullSystem := sysPrompt + "\n\n=== 已挂载会话上下文 ===\n" + built.Text

	msgs := make([]ChatMessage, 0, len(req.Messages))
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "assistant" {
			role = "assistant"
		}
		msgs = append(msgs, ChatMessage{Role: role, Content: m.Content})
	}

	reply, err := client.Complete(ctx, provider, route.Model, fullSystem, msgs, route.Temperature)
	if err != nil {
		return nil, err
	}
	return &protocol.AIChatResult{
		Reply:  reply,
		Labels: built.Labels,
	}, nil
}
