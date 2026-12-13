package service

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/mcp"
	"sessionatlas/internal/protocol"
)

func isExtensionAction(action string) bool {
	switch action {
	case protocol.ActionFindSessionsByFile,
		protocol.ActionMetaVersionsList,
		protocol.ActionMetaVersionsRestore,
		protocol.ActionMetaVersionsClean,
		protocol.ActionLANWebStatus,
		protocol.ActionLANWebRotatePin,
		protocol.ActionLANWebCreateQRToken,
		protocol.ActionMCPInfo:
		return true
	default:
		return false
	}
}

// handleExtensionAction runs read-only queries, ai-meta version management,
// LAN read-only web controls, and MCP setup info outside d.mu where possible.
func (d *daemon) handleExtensionAction(action string, input json.RawMessage) (protocol.Result, error) {
	snapshot, _, _, _ := d.snapshotState()
	stateDir, configPath := d.stateDir, d.configPath

	switch action {
	case protocol.ActionFindSessionsByFile:
		var in protocol.FileSearchRequest
		if len(input) > 0 {
			if err := json.Unmarshal(input, &in); err != nil {
				return protocol.Result{}, err
			}
		}
		res, err := indexer.FindSessionsByFile(snapshot, stateDir, in)
		if err != nil {
			return protocol.Result{}, err
		}
		ai.EnrichFileSearchResult(snapshot.ArchiveRoot, res)
		r := d.result()
		r.FileSearch = res
		return r, nil

	case protocol.ActionMetaVersionsList:
		vers, err := ai.ListMetaVersions(snapshot.ArchiveRoot, snapshot.Preferences)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.MetaVersions = vers
		return r, nil

	case protocol.ActionMetaVersionsRestore:
		var in protocol.MetaVersionRestoreRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := ai.RestoreMetaVersion(snapshot.ArchiveRoot, in.VersionRelPath); err != nil {
			return protocol.Result{}, err
		}
		logEvent(stateDir, "INFO", "已从 ai-meta 历史版本还原：%s", in.VersionRelPath)
		vers, _ := ai.ListMetaVersions(snapshot.ArchiveRoot, snapshot.Preferences)
		r := d.result()
		r.MetaVersions = vers
		return r, nil

	case protocol.ActionMetaVersionsClean:
		vers, err := ai.CleanMetaVersions(snapshot.ArchiveRoot, snapshot.Preferences)
		if err != nil {
			return protocol.Result{}, err
		}
		logEvent(stateDir, "INFO", "已清理 ai-meta 历史版本 %d 个文件（释放 %d 字节）", vers.CleanedFiles, vers.FreedBytes)
		r := d.result()
		r.MetaVersions = vers
		return r, nil

	case protocol.ActionLANWebStatus:
		return d.result(), nil

	case protocol.ActionLANWebRotatePin:
		if d.lanWeb == nil {
			return protocol.Result{}, errors.New("局域网只读 Web 组件未初始化")
		}
		st := d.lanWeb.RotatePin()
		logEvent(stateDir, "INFO", "已刷新局域网只读 Web 访问码并注销旧会话")
		r := d.result()
		r.LANWeb = &st
		return r, nil

	case protocol.ActionLANWebCreateQRToken:
		if d.lanWeb == nil {
			return protocol.Result{}, errors.New("局域网只读 Web 组件未初始化")
		}
		st := d.lanWeb.CreateQRToken()
		r := d.result()
		r.LANWeb = &st
		return r, nil

	case protocol.ActionMCPInfo:
		exe, _ := os.Executable()
		if realExe, err := filepath.EvalSymlinks(exe); err == nil {
			exe = realExe
		}
		r := d.result()
		r.MCPInfo = &protocol.MCPInfoResult{
			ExecutablePath: exe,
			ConfigPath:     configPath,
			RedactOutput:   snapshot.Preferences.MCPRedactOutput,
			ReadOnly:       true,
			Tools:          mcp.ToolNames(),
		}
		return r, nil

	default:
		return protocol.Result{}, errors.New("未知操作")
	}
}

func parseHHMM(s string) (int, int, bool) {
	parts := strings.Split(strings.TrimSpace(s), ":")
	if len(parts) != 2 {
		return 0, 0, false
	}
	h, err1 := strconv.Atoi(parts[0])
	m, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

// maybeRunScheduledDigests checks whether daily or weekly auto-digest is due
// and runs it asynchronously at most once per period.
func (d *daemon) maybeRunScheduledDigests() {
	if !d.digestBusy.CompareAndSwap(false, true) {
		return
	}
	now := time.Now()
	// Check at most once every 3 minutes to keep daemon loop overhead near zero.
	if now.Sub(d.lastDigestCheck) < 3*time.Minute {
		d.digestBusy.Store(false)
		return
	}
	d.lastDigestCheck = now

	snapshot, _, _, _ := d.snapshotState()
	stateDir := d.stateDir

	aiCfg, err := ai.LoadConfig(stateDir)
	if err != nil {
		d.digestBusy.Store(false)
		return
	}
	policy := aiCfg.DigestPolicy
	if !policy.AutoDailyEnabled && !policy.AutoWeeklyEnabled {
		d.digestBusy.Store(false)
		return
	}

	var dueReq *protocol.AIDigestsGenerateRequest
	if policy.AutoDailyEnabled {
		if h, m, ok := parseHHMM(policy.DailyTime); ok {
			triggerAt := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
			_, periodKey, _, _, _ := ai.ResolveDigestWindow("daily", "today", now)
			if !now.Before(triggerAt) && !ai.HasDigest(snapshot.ArchiveRoot, "daily", periodKey) && d.lastDigestAttempt["daily-"+periodKey] == "" {
				d.lastDigestAttempt["daily-"+periodKey] = now.Format(time.RFC3339)
				dueReq = &protocol.AIDigestsGenerateRequest{Kind: "daily", Preset: "today"}
			}
		}
	}
	if dueReq == nil && policy.AutoWeeklyEnabled && int(now.Weekday()) == policy.WeeklyDay {
		if h, m, ok := parseHHMM(policy.WeeklyTime); ok {
			triggerAt := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
			_, periodKey, _, _, _ := ai.ResolveDigestWindow("weekly", "this_week", now)
			if !now.Before(triggerAt) && !ai.HasDigest(snapshot.ArchiveRoot, "weekly", periodKey) && d.lastDigestAttempt["weekly-"+periodKey] == "" {
				d.lastDigestAttempt["weekly-"+periodKey] = now.Format(time.RFC3339)
				dueReq = &protocol.AIDigestsGenerateRequest{Kind: "weekly", Preset: "this_week"}
			}
		}
	}

	if dueReq == nil {
		d.digestBusy.Store(false)
		return
	}

	go func(req protocol.AIDigestsGenerateRequest) {
		defer d.digestBusy.Store(false)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		if item, err := ai.GenerateDigest(ctx, snapshot, stateDir, req, nil); err == nil && item != nil {
			logEvent(stateDir, "INFO", "已自动生成%s（%s，涵盖 %d 条会话）", item.Title, item.PeriodKey, item.SessionCount)
		} else if err != nil {
			logEvent(stateDir, "WARN", "定时生成复盘跳过或失败：%v", err)
		}
	}(*dueReq)
}
