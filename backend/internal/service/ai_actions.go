package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/protocol"
)

func isAIAction(action string) bool {
	return strings.HasPrefix(action, "ai-")
}

// handleAIAction executes AI configuration, provider testing, context estimation,
// and LLM-backed actions outside d.mu so long network requests never block
// status polling or Syncthing reconciliation.
func (d *daemon) handleAIAction(action string, input json.RawMessage) (protocol.Result, error) {
	snapshot, _, _, _ := d.snapshotState()
	stateDir := d.stateDir

	switch action {
	case protocol.ActionAIConfigGet:
		cfg, err := ai.LoadConfig(stateDir)
		if err != nil {
			return protocol.Result{}, err
		}
		for i := range cfg.Providers {
			if strings.TrimSpace(cfg.Providers[i].APIKey) != "" {
				cfg.Providers[i].APIKey = "__KEEP__"
			}
		}
		r := d.result()
		r.AIConfig = &cfg
		return r, nil

	case protocol.ActionAIConfigSave:
		var in protocol.AIConfig
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := ai.SaveConfig(stateDir, in); err != nil {
			return protocol.Result{}, err
		}
		_ = ai.WriteSyncIgnore(snapshot.ArchiveRoot, in.SyncPolicy)
		logEvent(stateDir, "INFO", "AI 模型与策略配置已更新（密钥不落日志、不同步）")
		cfg, _ := ai.LoadConfig(stateDir)
		for i := range cfg.Providers {
			if strings.TrimSpace(cfg.Providers[i].APIKey) != "" {
				cfg.Providers[i].APIKey = "__KEEP__"
			}
		}
		r := d.result()
		r.AIConfig = &cfg
		return r, nil

	case protocol.ActionAIProviderTest:
		var in protocol.AIProviderTestRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if in.Provider.APIKey == "__KEEP__" {
			if stored, err := ai.LoadConfig(stateDir); err == nil {
				for _, sp := range stored.Providers {
					if sp.ID == in.Provider.ID {
						in.Provider.APIKey = sp.APIKey
						break
					}
				}
			}
		}
		timeout := 30 * time.Second
		if in.Mode == "detect_protocol" || in.Mode == "probe_models" {
			timeout = 60 * time.Second
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		client := ai.NewClient(int(timeout.Seconds()))
		testRes := client.TestProviderRequest(ctx, in)
		r := d.result()
		r.AIProviderTest = &testRes
		return r, nil

	case protocol.ActionAIEstimateContext:
		var in protocol.AIEstimateRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		aiCfg, err := ai.LoadConfig(stateDir)
		if err != nil {
			return protocol.Result{}, err
		}
		isLocal := false
		if prov, _, err := ai.ResolveRoute(aiCfg, in.Scenario); err == nil {
			isLocal = prov.IsLocal
		}
		built, err := ai.BuildSessionsContext(snapshot, stateDir, in.Keys, in.Compact, aiCfg.Redaction, isLocal)
		if err != nil {
			return protocol.Result{}, err
		}
		previewText := built.Text
		if len([]rune(previewText)) > 6000 {
			previewText = string([]rune(built.Text)[:6000]) + "\n…(预览仅展示前 6000 字符)"
		}
		est := protocol.AIEstimateResult{
			SessionCount:    built.SessionCount,
			TurnCount:       built.TurnCount,
			EstimatedChars:  built.Chars,
			EstimatedTokens: built.Tokens,
			Compact:         in.Compact,
			RedactedHits:    built.Hits,
			PreviewText:     previewText,
			Labels:          built.Labels,
		}
		r := d.result()
		r.AIEstimate = &est
		return r, nil

	case protocol.ActionAIGenerateTitle:
		var in protocol.AIGenerateTitleRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		titles, err := ai.GenerateTitles(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AITitles = titles
		return r, nil

	case protocol.ActionAISummarize:
		var in protocol.AISummarizeRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		summary, err := ai.Summarize(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AISummary = summary
		return r, nil

	case protocol.ActionAIGetSummary:
		var in protocol.AIGetSummaryRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		saved, err := ai.LoadSavedSummary(snapshot.ArchiveRoot, in.Key)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		if saved != nil {
			r.AISummary = &protocol.AISummaryResult{
				Keys:      []protocol.SessionKey{saved.Key},
				Template:  saved.Template,
				Content:   saved.Content,
				Brief:     saved.Brief,
				UpdatedAt: saved.UpdatedAt,
				Saved:     true,
			}
		}
		return r, nil

	case protocol.ActionAIGenerateHandoff:
		var in protocol.AIHandoffRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		handoff, err := ai.GenerateHandoff(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AIHandoff = handoff
		return r, nil

	case protocol.ActionAIChat:
		var in protocol.AIChatRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		chatRes, err := ai.Chat(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AIChat = chatRes
		return r, nil

	case protocol.ActionAICardsList:
		var in protocol.AICardsListRequest
		if len(input) > 0 {
			_ = json.Unmarshal(input, &in)
		}
		cards, err := ai.ListCards(snapshot.ArchiveRoot, in)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AICards = cards
		return r, nil

	case protocol.ActionAICardsExtract:
		var in protocol.AICardsExtractRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		cards, err := ai.ExtractCards(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AICards = cards
		return r, nil

	case protocol.ActionAICardsUpsert:
		var in protocol.AICardsUpsertRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if _, err := ai.UpsertCard(snapshot.ArchiveRoot, in.Card); err != nil {
			return protocol.Result{}, err
		}
		cards, _ := ai.ListCards(snapshot.ArchiveRoot, protocol.AICardsListRequest{Status: "all"})
		r := d.result()
		r.AICards = cards
		return r, nil

	case protocol.ActionAICardsMerge:
		var in protocol.AICardsMergeRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := ai.MergeCards(snapshot.ArchiveRoot, in); err != nil {
			return protocol.Result{}, err
		}
		cards, _ := ai.ListCards(snapshot.ArchiveRoot, protocol.AICardsListRequest{Status: "all"})
		r := d.result()
		r.AICards = cards
		return r, nil

	case protocol.ActionAICardsDelete:
		var in protocol.AICardsDeleteRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := ai.DeleteCard(snapshot.ArchiveRoot, in.ID); err != nil {
			return protocol.Result{}, err
		}
		cards, _ := ai.ListCards(snapshot.ArchiveRoot, protocol.AICardsListRequest{Status: "all"})
		r := d.result()
		r.AICards = cards
		return r, nil

	case protocol.ActionAICardsExportRules:
		var in protocol.CardsRuleExportRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		exp, err := ai.ExportCardsRuleTemplate(snapshot, stateDir, in)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.CardsRuleExport = exp
		return r, nil

	case protocol.ActionAIDigestsList:
		var in protocol.AIDigestsListRequest
		if len(input) > 0 {
			_ = json.Unmarshal(input, &in)
		}
		items, err := ai.ListDigests(snapshot.ArchiveRoot, in.Kind)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.AIDigests = items
		return r, nil

	case protocol.ActionAIDigestsGenerate:
		var in protocol.AIDigestsGenerateRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		item, err := ai.GenerateDigest(ctx, snapshot, stateDir, in, nil)
		if err != nil {
			return protocol.Result{}, err
		}
		items, _ := ai.ListDigests(snapshot.ArchiveRoot, "all")
		r := d.result()
		r.AIDigest = item
		r.AIDigests = items
		return r, nil

	case protocol.ActionAIDigestsDelete:
		var in protocol.AIDigestsDeleteRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := ai.DeleteDigest(snapshot.ArchiveRoot, in.ID); err != nil {
			return protocol.Result{}, err
		}
		items, _ := ai.ListDigests(snapshot.ArchiveRoot, "all")
		r := d.result()
		r.AIDigests = items
		return r, nil

	default:
		return protocol.Result{}, errors.New("该 AI 操作尚未启用")
	}
}
