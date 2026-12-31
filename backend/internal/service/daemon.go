// Package service runs the long-lived backend daemon, local HTTP control IPC,
// and standalone CLI action execution.
package service

import (
	"bytes"
	"context"
	"crypto/subtle"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gofrs/flock"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/lanweb"
	"sessionatlas/internal/pairing"
	"sessionatlas/internal/platform"
	"sessionatlas/internal/protocol"
	"sessionatlas/internal/syncthing"
)

const (
	updateCheckURL  = "https://api.github.com/repos/gugugaga008/session-atlas/releases/latest"
	updateRepoURL   = "https://github.com/gugugaga008/session-atlas"
	updateTokenFile = "github-token"
	logTailLines    = 200
	logTailBytes    = 256 * 1024
)

// versionLess compares dotted numeric versions (leading "v" tolerated).
func versionLess(a, b string) bool {
	parse := func(s string) []int {
		s = strings.TrimPrefix(strings.TrimSpace(s), "v")
		parts := strings.Split(s, ".")
		out := make([]int, 0, len(parts))
		for _, p := range parts {
			n, err := strconv.Atoi(strings.SplitN(p, "-", 2)[0])
			if err != nil {
				n = 0
			}
			out = append(out, n)
		}
		return out
	}
	aa, bb := parse(a), parse(b)
	for i := 0; i < len(aa) || i < len(bb); i++ {
		av, bv := 0, 0
		if i < len(aa) {
			av = aa[i]
		}
		if i < len(bb) {
			bv = bb[i]
		}
		if av != bv {
			return av < bv
		}
	}
	return false
}

// readEngineLogTail returns the last lines of .sync/engine.log (read-only).
func readEngineLogTail(stateDir string, maxLines int) []string {
	f, err := os.Open(filepath.Join(stateDir, "engine.log"))
	if err != nil {
		return nil
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil
	}
	if st.Size() > logTailBytes {
		if _, err := f.Seek(-logTailBytes, io.SeekEnd); err != nil {
			return nil
		}
	}
	data, err := io.ReadAll(io.LimitReader(f, logTailBytes))
	if err != nil {
		return nil
	}
	if st.Size() > logTailBytes {
		if idx := bytes.IndexByte(data, '\n'); idx >= 0 {
			data = data[idx+1:]
		}
	}
	lines := strings.Split(strings.TrimRight(string(data), "\n"), "\n")
	if len(lines) > maxLines {
		lines = lines[len(lines)-maxLines:]
	}
	return lines
}

// logEvent appends a key application lifecycle event (start/pairing/join/
// directory change) to .sync/engine.log so the settings log viewer shows a
// meaningful runtime summary even when Syncthing itself stays quiet at WARN.
func logEvent(stateDir, level, format string, args ...any) {
	f, err := os.OpenFile(filepath.Join(stateDir, "engine.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s [%s] SessionAtlas: %s\n", time.Now().UTC().Format(time.RFC3339), level, fmt.Sprintf(format, args...))
}

func logLevelOf(line string) string {
	switch {
	case hasLogLevelToken(line, "ERROR", "ERR"):
		return "ERROR"
	case hasLogLevelToken(line, "WARN", "WRN"):
		return "WARN"
	case hasLogLevelToken(line, "INFO", "INF"):
		return "INFO"
	default:
		return "UNKNOWN"
	}
}

func hasLogLevelToken(line string, tokens ...string) bool {
	for _, field := range strings.Fields(strings.ToUpper(line)) {
		name := strings.Trim(field, "[](){},:;")
		for _, token := range tokens {
			if name == token {
				return true
			}
		}
	}
	return false
}

// updateToken returns the configured read-only GitHub token: the locally
// saved token file wins, then GH_TOKEN / GITHUB_TOKEN. The token itself is
// never persisted to config.json and never included in diagnostics reports.
func updateToken(stateDir string) string {
	if b, err := os.ReadFile(filepath.Join(stateDir, updateTokenFile)); err == nil {
		if token := strings.TrimSpace(string(b)); token != "" {
			return token
		}
	}
	for _, name := range []string{"GH_TOKEN", "GITHUB_TOKEN"} {
		if token := strings.TrimSpace(os.Getenv(name)); token != "" {
			return token
		}
	}
	return ""
}

// saveUpdateToken atomically stores or clears the read-only GitHub token with
// owner-only permissions. An empty token removes the file entirely.
func saveUpdateToken(stateDir, token string) error {
	path := filepath.Join(stateDir, updateTokenFile)
	if token == "" {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	f, err := os.CreateTemp(stateDir, ".token-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	_, err = f.WriteString(token)
	if err == nil {
		err = f.Chmod(0600)
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return config.RenameWithRetry(tmp, path)
}

// sanitizeUpdateToken keeps the first whitespace-free line and rejects
// control characters or oversized input.
func sanitizeUpdateToken(raw string) (string, error) {
	token := strings.TrimSpace(raw)
	if idx := strings.IndexAny(token, "\r\n"); idx >= 0 {
		token = strings.TrimSpace(token[:idx])
	}
	if token == "" {
		return "", nil
	}
	if len(token) > 4096 {
		return "", errors.New("GitHub Token 过长")
	}
	for _, r := range token {
		if r < 0x20 || r == 0x7f || r == ' ' || r == '\t' {
			return "", errors.New("GitHub Token 含有无效字符")
		}
	}
	return token, nil
}

// latestTagViaGit falls back to the local git credential store: `git
// ls-remote --tags` is strictly read-only and uses the user's existing GitHub
// credentials (credential manager / SSH keychain) without any extra setup.
func latestTagViaGit() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "ls-remote", "--tags", updateRepoURL+".git")
	platform.HideProcess(cmd)
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("git ls-remote 不可用：%v", err)
	}
	best := ""
	for _, line := range strings.Split(string(out), "\n") {
		parts := strings.Fields(line)
		if len(parts) != 2 {
			continue
		}
		ref := strings.TrimPrefix(parts[1], "refs/tags/")
		ref = strings.TrimSuffix(ref, "^{}")
		ref = strings.TrimPrefix(ref, "v")
		if ref == "" {
			continue
		}
		if best == "" || versionLess(best, ref) {
			best = ref
		}
	}
	if best == "" {
		return "", errors.New("未从 git 远端读取到任何版本标签")
	}
	return best, nil
}

// checkUpdateInfo fetches GitHub Release metadata (read-only). It respects
// the system proxy, attaches a read-only token when available, and falls
// back to a public tag lookup. Network failures
// degrade gracefully into UpdateInfo.Error with actionable guidance.
func checkUpdateInfo(stateDir string) protocol.UpdateInfo {
	info := protocol.UpdateInfo{Current: protocol.AppVersion, ReleaseURL: updateRepoURL + "/releases"}
	token := updateToken(stateDir)
	info.TokenConfigured = token != ""
	transport := &http.Transport{Proxy: http.ProxyFromEnvironment}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
	req, err := http.NewRequest(http.MethodGet, updateCheckURL, nil)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	req.Header.Set("User-Agent", "SessionAtlas/"+protocol.AppVersion)
	req.Header.Set("Accept", "application/vnd.github+json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := client.Do(req)
	if err != nil {
		info.Error = "无法访问 GitHub（仅获取 Release 元数据，不影响本机同步）"
		return info
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		switch res.StatusCode {
		case http.StatusNotFound:
			info.Error = "尚未找到公开 Release"
			if latest, gitErr := latestTagViaGit(); gitErr == nil {
				info.Latest = latest
				info.HasUpdate = versionLess(protocol.AppVersion, latest)
				info.Error = ""
				info.Notes = "已通过 Git 读取最新标签。"
			}
		case http.StatusUnauthorized, http.StatusForbidden:
			info.AuthRequired = true
			info.Error = "GitHub 请求受限，请稍后重试或检查已配置的 Token"
		default:
			info.Error = fmt.Sprintf("GitHub 返回状态 %d", res.StatusCode)
		}
		return info
	}
	var release struct {
		TagName     string `json:"tag_name"`
		HTMLURL     string `json:"html_url"`
		Body        string `json:"body"`
		PublishedAt string `json:"published_at"`
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&release); err != nil {
		info.Error = "Release 元数据解析失败"
		return info
	}
	info.Latest = strings.TrimPrefix(strings.TrimSpace(release.TagName), "v")
	if release.HTMLURL != "" {
		info.ReleaseURL = release.HTMLURL
	}
	info.PublishedAt = release.PublishedAt
	if len(release.Body) > 4000 {
		info.Notes = release.Body[:4000] + "…"
	} else {
		info.Notes = release.Body
	}
	info.HasUpdate = versionLess(protocol.AppVersion, info.Latest)
	return info
}

type daemon struct {
	mu                sync.RWMutex // protects in-memory state fields below; never held across I/O
	opMu              sync.Mutex   // serializes mutating config/engine operations
	indexMu           sync.Mutex
	saveMu            sync.Mutex // serializes config.json persistence
	c                 protocol.Config
	configPath        string
	stateDir          string
	control           protocol.ControlInfo
	engine            *syncthing.Engine
	cachedLAN         atomic.Pointer[protocol.LANStatus]
	lanWeb            *lanweb.Manager
	lastError         string
	invite            pairing.InvitePayload
	inviteUser        string
	pairPort          int
	pairPin           string
	indexRevision     int64
	updatedSessions   []protocol.SessionKey
	sqliteTrigger     chan struct{}
	pendingIndex      *indexer.MetadataSnapshot
	indexContext      context.Context
	archiveHintRoot   string
	archiveSuggestion string
	digestBusy        atomic.Bool
	lastDigestCheck   time.Time
	lastDigestAttempt map[string]string
	cancel            context.CancelFunc
}

func (d *daemon) snapshotState() (protocol.Config, string, int64, []protocol.SessionKey) {
	d.mu.RLock()
	defer d.mu.RUnlock()
	cfg := d.c
	cfg.Sources = append([]protocol.Source(nil), d.c.Sources...)
	var updated []protocol.SessionKey
	if len(d.updatedSessions) > 0 {
		updated = append([]protocol.SessionKey(nil), d.updatedSessions...)
	}
	return cfg, d.lastError, d.indexRevision, updated
}

func (d *daemon) setLastError(msg string) {
	d.mu.Lock()
	d.lastError = msg
	d.mu.Unlock()
}

func (d *daemon) saveConfig() error {
	cfg, _, _, _ := d.snapshotState()
	return d.persist(cfg)
}

func (d *daemon) persist(cfg protocol.Config) error {
	d.saveMu.Lock()
	defer d.saveMu.Unlock()
	return config.Save(d.configPath, cfg)
}

func (d *daemon) triggerSQLiteSync() {
	if d.sqliteTrigger == nil {
		return
	}
	select {
	case d.sqliteTrigger <- struct{}{}:
	default:
	}
}

func (d *daemon) sqliteWorker(ctx context.Context) {
	// Let the initial window become interactive before any FTS backfill.
	timer := time.NewTimer(3 * time.Second)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return
	case <-timer.C:
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-d.sqliteTrigger:
		}
		if ctx.Err() != nil {
			return
		}
		cfg, _, _, _ := d.snapshotState()
		d.mu.Lock()
		snapshot := d.pendingIndex
		d.pendingIndex = nil
		d.mu.Unlock()
		var rev int64
		var changed []protocol.SessionKey
		var err error
		if snapshot != nil {
			rev, changed, err = snapshot.SyncSQLite(ctx, cfg, d.stateDir)
		} else {
			rev, changed, err = indexer.SyncSQLiteFromFileIndex(ctx, cfg, d.stateDir)
		}
		if err != nil {
			if !errors.Is(err, context.Canceled) {
				logEvent(d.stateDir, "WARN", "全文索引后台同步失败：%v", err)
			}
			continue
		}
		if rev > 0 || len(changed) > 0 {
			d.mu.Lock()
			if rev > d.indexRevision {
				d.indexRevision = rev
			}
			if len(changed) > 0 {
				if len(changed) > 50 {
					changed = changed[:50]
				}
				d.updatedSessions = changed
			}
			d.mu.Unlock()
		}
	}
}

func (d *daemon) result() protocol.Result {
	return d.statusResult(false)
}

func (d *daemon) statusResult(cached bool) protocol.Result {
	cfg, lastErr, rev, updated := d.snapshotState()
	r := config.InspectCached(cfg)
	if cfg.ArchiveRoot == d.archiveHintRoot && d.archiveSuggestion != "" {
		r.ArchiveNeedsSubdir = true
		r.ArchiveSuggestedRoot = d.archiveSuggestion
	}
	if cached {
		r.LAN = d.cachedLAN.Load()
	} else {
		r.LAN = d.engine.LANStatus(cfg, lastErr)
		d.cachedLAN.Store(r.LAN)
	}
	if d.lanWeb != nil {
		st := d.lanWeb.Status()
		r.LANWeb = &st
	}
	r.IndexRevision = rev
	if len(updated) > 0 {
		r.UpdatedSessions = updated
	}
	return r
}

func (d *daemon) refreshFileIndex() error {
	d.indexMu.Lock()
	defer d.indexMu.Unlock()
	return d.rebuildIndex()
}

func (d *daemon) rebuildIndex() error {
	cfg, _, _, _ := d.snapshotState()
	remote := []protocol.IndexSource{}
	if d.engine.IsRunning() {
		var err error
		remote, err = d.engine.RemoteIndexSources(cfg)
		if err != nil {
			return err
		}
	} else if cfg.Index != nil {
		// An engine restart/outage must not turn a local-only scan into a
		// deletion of every remote FTS row and a full backfill on reconnect.
		for _, source := range cfg.Index.Sources {
			if source.Local || source.DeviceID == cfg.DeviceID || !config.ValidID(source.DeviceID) || !config.ValidID(source.SourceID) {
				continue
			}
			expected := filepath.Join(cfg.ArchiveRoot, "latest", source.DeviceID, source.SourceID)
			// Index sources are canonicalized when scanned. Resolve the archive
			// path too, including Windows 8.3 aliases used by temporary roots.
			if canonical, err := config.ResolveCanonical(expected); err == nil {
				expected = canonical
			}
			if strings.EqualFold(filepath.Clean(source.Path), filepath.Clean(expected)) {
				remote = append(remote, source)
			}
		}
	}
	indexConfig := cfg
	indexConfig.Sources = indexer.ManagedLocalSources(cfg)
	ctx := d.indexContext
	if ctx == nil {
		ctx = context.Background()
	}
	info, snapshot, err := indexer.RebuildMetadataSnapshot(ctx, indexConfig, d.stateDir, remote)
	if err != nil {
		return err
	}
	d.opMu.Lock()
	defer d.opMu.Unlock()
	d.mu.Lock()
	previousIndex := d.c.Index
	d.c.Index = info
	d.pendingIndex = snapshot
	d.c.LastRun = &protocol.Run{
		FinishedAt: time.Now().Format(time.RFC3339),
		Indexed:    info.LocalFiles + info.RemoteFiles,
		Errors:     info.Errors,
	}
	d.mu.Unlock()
	if !reflect.DeepEqual(previousIndex, info) {
		if err := d.saveConfig(); err != nil {
			return err
		}
	}
	d.triggerSQLiteSync()
	return nil
}

func (d *daemon) makeInvite() (protocol.Result, error) {
	if d.engine.ID() == "" || !d.engine.IsRunning() {
		return protocol.Result{}, errors.New("同步组件尚未就绪")
	}
	payload, inv := pairing.CreateInvite(d.pairPort, d.pairPin)
	d.mu.Lock()
	d.invite = payload
	d.inviteUser = ""
	d.mu.Unlock()
	logEvent(d.stateDir, "INFO", "已生成配对链接（10 分钟内有效，仅在本机生成）")
	r := d.result()
	r.Invite = &inv
	return r, nil
}

func (d *daemon) acceptPair(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "method not allowed", 405)
		return
	}
	d.opMu.Lock()
	defer d.opMu.Unlock()
	d.mu.RLock()
	invite := d.invite
	inviteUser := d.inviteUser
	cfg := d.c
	cfg.Sources = append([]protocol.Source(nil), d.c.Sources...)
	d.mu.RUnlock()

	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if time.Now().Unix() > invite.Expires || invite.Token == "" || subtle.ConstantTimeCompare([]byte(token), []byte(invite.Token)) != 1 {
		http.Error(w, "配对链接已失效，请重新生成", 403)
		return
	}
	var peer pairing.PeerRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16384)).Decode(&peer); err != nil {
		http.Error(w, "无效的设备信息", 400)
		return
	}
	if inviteUser != "" && inviteUser != peer.DeviceID {
		http.Error(w, "配对链接已使用", 403)
		return
	}
	if err := d.engine.AddPeer(peer.DeviceID, peer.Name, peer.Addresses, false, cfg); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	d.mu.Lock()
	d.inviteUser = peer.DeviceID
	d.mu.Unlock()
	logEvent(d.stateDir, "INFO", "设备 %s（%s）已通过配对链接接入", peer.Name, peer.DeviceID)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(pairing.OwnPeer(d.engine.ID(), cfg.DeviceLabel, d.engine.ListenPort()))
}

// NormalizeArchiveDirectory keeps backup files from scattering: a generic
// pick like E:\tmp becomes E:\tmp\SessionAtlasArchive unless the chosen
// directory is already named SessionAtlasArchive or already contains a
// latest/ or recovered/ structure. Pure path logic; never touches the disk
// other than read-only existence checks.
func NormalizeArchiveDirectory(dir string) string {
	clean := filepath.Clean(dir)
	base := filepath.Base(clean)
	if strings.EqualFold(base, "SessionAtlasArchive") {
		return clean
	}
	for _, name := range []string{"latest", "recovered"} {
		if st, err := os.Stat(filepath.Join(clean, name)); err == nil && st.IsDir() {
			return clean
		}
	}
	return filepath.Join(clean, "SessionAtlasArchive")
}

func (d *daemon) changeDirectory(directory string) error {
	if strings.TrimSpace(directory) == "" {
		return errors.New("请选择存储目录")
	}
	cfg, _, _, _ := d.snapshotState()
	// Auto-nest into a dedicated subdirectory so peer backups never scatter
	// loose files across the user's chosen folder.
	directory = NormalizeArchiveDirectory(directory)
	dest, err := config.ResolveCanonical(directory)
	if err != nil {
		return err
	}
	if dest == cfg.ArchiveRoot {
		return nil
	}
	previousRoot := filepath.Clean(cfg.ArchiveRoot)
	// The one allowed nesting is the guided flatten-to-subfolder migration:
	// E:\tmp -> E:\tmp\SessionAtlasArchive (source data copied first).
	nestedMigration := strings.EqualFold(filepath.Base(dest), "SessionAtlasArchive") &&
		strings.EqualFold(filepath.Clean(filepath.Dir(dest)), previousRoot)
	if (config.Within(dest, previousRoot) || config.Within(previousRoot, dest)) && !nestedMigration {
		return errors.New("新旧归档目录不能互相嵌套")
	}
	for _, source := range cfg.Sources {
		if config.Within(dest, source.Path) || config.Within(source.Path, dest) {
			return errors.New("存储目录不能与 Agent 原始记录目录重叠")
		}
	}
	if err = os.MkdirAll(dest, 0755); err != nil {
		return err
	}
	d.engine.Stop()
	defer func() {
		if !d.engine.IsRunning() {
			latest, _, _, _ := d.snapshotState()
			if err := d.engine.Start(latest); err != nil {
				d.setLastError(err.Error())
			}
		}
	}()
	for _, name := range []string{"latest", "recovered"} {
		if _, err = os.Stat(filepath.Join(cfg.ArchiveRoot, name)); err == nil {
			if err := indexer.CopyArchiveTree(cfg.ArchiveRoot, dest, name); err != nil {
				return err
			}
		}
	}
	d.mu.Lock()
	previous := d.c.ArchiveRoot
	d.c.ArchiveRoot = dest
	d.mu.Unlock()
	if err = d.saveConfig(); err != nil {
		d.mu.Lock()
		d.c.ArchiveRoot = previous
		d.mu.Unlock()
		return err
	}
	logEvent(d.stateDir, "INFO", "备份目录已切换为 %s（旧目录数据已安全迁移）", dest)
	if nestedMigration {
		d.cleanupMigratedFlatTree(previous, dest)
	}
	return nil
}

// cleanupMigratedFlatTree removes the old top-level latest/ and recovered/
// copies left inside the parent folder after a guided <dir> -> <dir>/
// SessionAtlasArchive migration. It only deletes a directory whose recursive
// file count and byte size exactly match the verified destination tree.
func (d *daemon) cleanupMigratedFlatTree(oldRoot, newRoot string) {
	for _, name := range []string{"latest", "recovered"} {
		oldPath := filepath.Join(oldRoot, name)
		if _, err := os.Lstat(oldPath); err != nil {
			continue
		}
		oldFiles, oldBytes, oldOK := archiveTreeStats(oldPath)
		newFiles, newBytes, newOK := archiveTreeStats(filepath.Join(newRoot, name))
		if !oldOK || !newOK || oldFiles != newFiles || oldBytes != newBytes {
			logEvent(d.stateDir, "WARN", "旧平铺目录 %s 与迁移结果不一致，已保留原目录未删除", oldPath)
			continue
		}
		if err := os.RemoveAll(oldPath); err != nil {
			logEvent(d.stateDir, "WARN", "清理旧平铺目录 %s 失败：%v", oldPath, err)
			continue
		}
		logEvent(d.stateDir, "INFO", "已清理旧平铺目录冗余 %s（新目录 %s 已校验）", oldPath, newRoot)
	}
}

func archiveTreeStats(root string) (files int, bytes int64, ok bool) {
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return 0, 0, false
	}
	err = filepath.WalkDir(root, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return errors.New("archive contains a link")
		}
		if entry.Type().IsRegular() {
			fi, statErr := entry.Info()
			if statErr != nil {
				return statErr
			}
			files++
			bytes += fi.Size()
		}
		return nil
	})
	return files, bytes, err == nil
}

func (d *daemon) setSourceEnabled(in protocol.SetSourceEnabledRequest) error {
	if in.ID == "" && in.Agent == "" {
		return errors.New("缺少来源 ID 或 Agent 名称")
	}
	cfg, _, _, _ := d.snapshotState()
	sources := cfg.Sources
	matched := 0
	for i := range sources {
		s := &sources[i]
		if (in.ID != "" && s.ID == in.ID) || (in.Agent != "" && strings.EqualFold(s.Agent, in.Agent)) {
			enabled := in.Enabled
			s.Enabled = &enabled
			matched++
		}
	}
	if matched == 0 {
		return errors.New("未找到匹配的本机来源")
	}
	if err := d.persist(cfg); err != nil {
		return err
	}
	d.mu.Lock()
	d.c.Sources = sources
	d.mu.Unlock()
	return nil
}

// buildDiagnostics assembles a sanitized diagnostics report. It never includes
// pairing keys, control tokens, the Syncthing API key, invite tokens, or any
// session contents.
func (d *daemon) buildDiagnostics() string {
	cfg, lastErr, _, _ := d.snapshotState()
	var b strings.Builder
	b.WriteString("SessionAtlas 脱敏诊断报告\n")
	b.WriteString("生成时间: " + time.Now().Format(time.RFC3339) + "\n")
	b.WriteString("应用版本: v" + protocol.AppVersion + "\n")
	b.WriteString("设备 ID: " + cfg.DeviceID + "\n")
	b.WriteString("设备名称: " + cfg.DeviceLabel + "\n")
	b.WriteString("备份目录: " + cfg.ArchiveRoot + "\n")
	b.WriteString("\n== 偏好设置 ==\n")
	prefs, _ := json.MarshalIndent(cfg.Preferences, "", "  ")
	b.Write(prefs)
	b.WriteString("\n\n== 本机来源 ==\n")
	for _, s := range cfg.Sources {
		fmt.Fprintf(&b, "- %s [%s] path=%s enabled=%v\n", s.ID, s.Agent, s.Path, s.IsEnabled())
	}
	if cfg.Index != nil {
		fmt.Fprintf(&b, "\n== 索引摘要 ==\n本地文件 %d · 远端文件 %d · 总体积 %d 字节 · 错误 %d 条\n",
			cfg.Index.LocalFiles, cfg.Index.RemoteFiles, cfg.Index.Bytes, len(cfg.Index.Errors))
		for _, e := range cfg.Index.Errors {
			fmt.Fprintf(&b, "- %s\n", e)
		}
	}
	if lan := d.engine.LANStatus(cfg, lastErr); lan != nil {
		fmt.Fprintf(&b, "\n== 局域网状态 ==\n运行: %v · 状态: %s · 总体完成度: %.1f%%\n", lan.Running, lan.State, lan.Completion)
		for _, p := range lan.Peers {
			fmt.Fprintf(&b, "- %s (%s) 在线=%v 完成度=%.1f%% 已接收=%d 字节\n", p.Name, p.ID, p.Connected, p.Completion, p.InBytes)
		}
	}
	b.WriteString("\n== engine.log 尾部（最多 100 行） ==\n")
	for _, line := range readEngineLogTail(d.stateDir, 100) {
		b.WriteString(line)
		b.WriteString("\n")
	}
	return b.String()
}

func (d *daemon) action(action string, input json.RawMessage) (protocol.Result, error) {
	// Update checks hit the network; never block status polling on them.
	// Saving a token also re-runs the check so the user gets immediate feedback.
	if action == protocol.ActionCheckUpdate || action == protocol.ActionSetUpdateToken {
		if action == protocol.ActionSetUpdateToken {
			var in protocol.SetUpdateTokenRequest
			if err := json.Unmarshal(input, &in); err != nil {
				return protocol.Result{}, err
			}
			token, err := sanitizeUpdateToken(in.Token)
			if err != nil {
				return protocol.Result{}, err
			}
			if err = saveUpdateToken(d.stateDir, token); err != nil {
				return protocol.Result{}, err
			}
			logEvent(d.stateDir, "INFO", "更新检查 Token 已更新（内容不落日志）")
		}
		info := checkUpdateInfo(d.stateDir)
		r := d.result()
		r.Update = &info
		return r, nil
	}
	// Export work streams whole transcripts; run it on a read-only config
	// snapshot OUTSIDE the write lock so the 5s status poll and Syncthing
	// reconcile keep running while a large batch is written.
	if action == protocol.ActionDefaultExportDir || action == protocol.ActionExportSessions {
		if action == protocol.ActionDefaultExportDir {
			dir, err := indexer.DefaultExportDir()
			if err != nil {
				return protocol.Result{}, err
			}
			r := d.result()
			r.DefaultExportDir = dir
			return r, nil
		}
		var in protocol.ExportSessionsRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		snapshot, _, _, _ := d.snapshotState()
		export, err := indexer.ExportSessions(snapshot, d.stateDir, in)
		if err != nil {
			return protocol.Result{}, err
		}
		r := d.result()
		r.ExportResult = export
		return r, nil
	}
	if isAIAction(action) {
		return d.handleAIAction(action, input)
	}
	if isExtensionAction(action) {
		return d.handleExtensionAction(action, input)
	}

	// Read-only queries run concurrently on a state snapshot and never block on
	// background indexing or mutating operations.
	switch action {
	case protocol.ActionStatus:
		return d.result(), nil
	case protocol.ActionListSessions, protocol.ActionSearchSessions:
		var in protocol.SessionListRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		cfg, _, _, _ := d.snapshotState()
		list, err := indexer.ListSessions(cfg, d.stateDir, in)
		if err != nil {
			return protocol.Result{}, err
		}
		ai.EnrichSessionList(cfg.ArchiveRoot, list)
		r := d.result()
		r.Sessions = list
		return r, nil
	case protocol.ActionPreviewSession, protocol.ActionPreviewTurns:
		var in protocol.SessionPreviewRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		cfg, _, _, _ := d.snapshotState()
		preview, err := indexer.PreviewSession(cfg, d.stateDir, in)
		if err != nil {
			return protocol.Result{}, err
		}
		ai.EnrichPreview(cfg.ArchiveRoot, preview)
		r := d.result()
		r.Preview = preview
		return r, nil
	case protocol.ActionReadLogs:
		var in protocol.ReadLogsRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		lines := []protocol.LogLine{}
		for _, line := range readEngineLogTail(d.stateDir, logTailLines) {
			level := logLevelOf(line)
			if in.Level == "warn" && level != "WARN" && level != "ERROR" {
				continue
			}
			lines = append(lines, protocol.LogLine{Level: level, Text: line})
		}
		r := d.result()
		r.Logs = &protocol.LogResult{Lines: lines}
		return r, nil
	case protocol.ActionGetTemplates:
		content, err := os.ReadFile(filepath.Join(d.stateDir, "agentsview-sources.toml"))
		if err != nil && !os.IsNotExist(err) {
			return protocol.Result{}, err
		}
		r := d.result()
		r.Template = &protocol.TemplateResult{Content: string(content)}
		return r, nil
	case protocol.ActionExportDiag:
		r := d.result()
		r.Diagnostics = d.buildDiagnostics()
		return r, nil
	case protocol.ActionShutdown:
		d.cancel()
		return protocol.Result{}, nil
	}

	switch action {
	case protocol.ActionCollect, protocol.ActionSetDirectory, protocol.ActionJoin, protocol.ActionRemovePeer:
		d.indexMu.Lock()
		defer d.indexMu.Unlock()
		if _, err := d.mutate(action, input); err != nil {
			return protocol.Result{}, err
		}
		if err := d.rebuildIndex(); err != nil {
			return protocol.Result{}, err
		}
		if action == protocol.ActionCollect {
			err := d.engine.TriggerScan()
			if err != nil {
				return protocol.Result{}, err
			}
		}
		return d.result(), nil
	default:
		return d.mutate(action, input)
	}
}

func (d *daemon) mutate(action string, input json.RawMessage) (protocol.Result, error) {
	d.opMu.Lock()
	defer d.opMu.Unlock()
	switch action {
	case protocol.ActionDiscover:
		cfg, _, _, _ := d.snapshotState()
		count := len(cfg.Sources)
		config.DiscoverSources(&cfg)
		if len(cfg.Sources) != count {
			if err := d.persist(cfg); err != nil {
				return protocol.Result{}, err
			}
			d.mu.Lock()
			d.c.Sources = cfg.Sources
			d.mu.Unlock()
		}
	case protocol.ActionCollect:
		cfg, _, _, _ := d.snapshotState()
		return protocol.Result{}, d.engine.Reconcile(cfg)
	case protocol.ActionInvite:
		return d.makeInvite()
	case protocol.ActionSetDirectory, protocol.ActionJoin:
		var in protocol.JoinRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if action == protocol.ActionJoin {
			if _, err := pairing.ParseInvite(in.Link); err != nil {
				return protocol.Result{}, err
			}
		}
		if err := d.changeDirectory(in.Directory); err != nil {
			return protocol.Result{}, err
		}
		if action == protocol.ActionJoin {
			cfg, _, _, _ := d.snapshotState()
			own := pairing.OwnPeer(d.engine.ID(), cfg.DeviceLabel, d.engine.ListenPort())
			peer, err := pairing.Join(in.Link, own)
			if err != nil {
				return protocol.Result{}, err
			}
			if err := d.engine.AddPeer(peer.DeviceID, peer.Name, peer.Addresses, true, cfg); err != nil {
				return protocol.Result{}, err
			}
			logEvent(d.stateDir, "INFO", "已加入设备 %s（%s）的局域网互备", peer.Name, peer.DeviceID)
		}
		return protocol.Result{}, nil
	case protocol.ActionSetSourceEnabled:
		var in protocol.SetSourceEnabledRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if err := d.setSourceEnabled(in); err != nil {
			return protocol.Result{}, err
		}
		if d.engine.IsRunning() {
			cfg, _, _, _ := d.snapshotState()
			if err := d.engine.Reconcile(cfg); err != nil {
				return protocol.Result{}, err
			}
		}
	case protocol.ActionRenameDevice:
		var in protocol.RenameDeviceRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		label, err := config.SanitizeDeviceLabel(in.Label)
		if err != nil {
			return protocol.Result{}, err
		}
		d.mu.Lock()
		d.c.DeviceLabel = label
		d.mu.Unlock()
		if err := d.saveConfig(); err != nil {
			return protocol.Result{}, err
		}
		if d.engine.IsRunning() {
			cfg, _, _, _ := d.snapshotState()
			if err := d.engine.Reconcile(cfg); err != nil {
				return protocol.Result{}, err
			}
		}
	case protocol.ActionRemovePeer:
		var in protocol.RemovePeerRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		cfg, _, _, _ := d.snapshotState()
		if strings.EqualFold(in.DeviceID, cfg.DeviceID) {
			return protocol.Result{}, errors.New("不能移除本机设备")
		}
		if d.engine.IsRunning() {
			if err := d.engine.RemovePeer(in.DeviceID, cfg); err != nil {
				return protocol.Result{}, err
			}
		}
		return protocol.Result{}, nil
	case protocol.ActionUpdateSettings:
		var in protocol.UpdateSettingsRequest
		if err := json.Unmarshal(input, &in); err != nil {
			return protocol.Result{}, err
		}
		if in.Contrast != nil && !protocol.ValidContrast(*in.Contrast) {
			return protocol.Result{}, errors.New("对比度必须为 default 或 high")
		}
		d.mu.Lock()
		previous := d.c.Preferences
		if in.Theme != nil {
			d.c.Preferences.Theme = *in.Theme
		}
		if in.Contrast != nil {
			d.c.Preferences.Contrast = *in.Contrast
		}
		if in.Density != nil {
			d.c.Preferences.Density = *in.Density
		}
		if in.Language != nil {
			d.c.Preferences.Language = *in.Language
		}
		if in.ScanIntervalSec != nil {
			d.c.Preferences.ScanIntervalSec = *in.ScanIntervalSec
		}
		if in.MinimizeToTray != nil {
			d.c.Preferences.MinimizeToTray = *in.MinimizeToTray
		}
		if in.NotifyEvents != nil {
			d.c.Preferences.NotifyEvents = *in.NotifyEvents
		}
		if in.AutoCheckUpdates != nil {
			d.c.Preferences.AutoCheckUpdates = *in.AutoCheckUpdates
		}
		if in.SearchIncludeThinking != nil {
			d.c.Preferences.SearchIncludeThinking = *in.SearchIncludeThinking
		}
		if in.AutoFollowPreview != nil {
			d.c.Preferences.AutoFollowPreview = *in.AutoFollowPreview
		}
		if in.DefaultPreviewMode != nil {
			d.c.Preferences.DefaultPreviewMode = *in.DefaultPreviewMode
		}
		if in.DrawerBackdropClose != nil {
			d.c.Preferences.DrawerBackdropClose = *in.DrawerBackdropClose
		}
		if in.PreviewExpandSystemPrompt != nil {
			d.c.Preferences.PreviewExpandSystemPrompt = *in.PreviewExpandSystemPrompt
		}
		if in.PreviewExpandThinking != nil {
			d.c.Preferences.PreviewExpandThinking = *in.PreviewExpandThinking
		}
		if in.PreviewExpandTools != nil {
			d.c.Preferences.PreviewExpandTools = *in.PreviewExpandTools
		}
		if in.PreferOriginalTitle != nil {
			d.c.Preferences.PreferOriginalTitle = *in.PreferOriginalTitle
		}
		versioningChanged := false
		if in.AIMetaVersioningEnabled != nil {
			d.c.Preferences.AIMetaVersioningEnabled = *in.AIMetaVersioningEnabled
			versioningChanged = true
		}
		if in.AIMetaVersioningKeep != nil {
			d.c.Preferences.AIMetaVersioningKeep = *in.AIMetaVersioningKeep
			versioningChanged = true
		}
		if in.AIMetaVersioningMaxAgeDays != nil {
			d.c.Preferences.AIMetaVersioningMaxAgeDays = *in.AIMetaVersioningMaxAgeDays
			versioningChanged = true
		}
		lanWebChanged := false
		if in.LANWebEnabled != nil {
			d.c.Preferences.LANWebEnabled = *in.LANWebEnabled
			lanWebChanged = true
		}
		if in.LANWebPort != nil {
			d.c.Preferences.LANWebPort = *in.LANWebPort
			lanWebChanged = true
		}
		if in.LANWebLANOnly != nil {
			d.c.Preferences.LANWebLANOnly = *in.LANWebLANOnly
			lanWebChanged = true
		}
		if in.MCPRedactOutput != nil {
			d.c.Preferences.MCPRedactOutput = *in.MCPRedactOutput
		}
		d.c.Preferences = protocol.SanitizePreferences(d.c.Preferences)
		d.mu.Unlock()
		if err := d.saveConfig(); err != nil {
			d.mu.Lock()
			d.c.Preferences = previous
			d.mu.Unlock()
			return protocol.Result{}, err
		}
		cfg, _, _, _ := d.snapshotState()
		if versioningChanged && d.engine.IsRunning() {
			_ = d.engine.Reconcile(cfg)
		}
		if lanWebChanged && d.lanWeb != nil {
			if err := d.lanWeb.ApplyConfig(cfg.Preferences); err != nil {
				logEvent(d.stateDir, "WARN", "局域网只读 Web 配置应用失败：%v", err)
			} else if cfg.Preferences.LANWebEnabled {
				logEvent(d.stateDir, "INFO", "局域网只读 Web 视图已启动（端口 %d）", cfg.Preferences.LANWebPort)
			} else {
				logEvent(d.stateDir, "INFO", "局域网只读 Web 视图已关闭")
			}
		}
	default:
		return protocol.Result{}, errors.New("未知操作")
	}
	return d.statusResult(action == protocol.ActionDiscover || action == protocol.ActionUpdateSettings || action == protocol.ActionSetSourceEnabled), nil
}

// Run starts the long-lived daemon process, control IPC server, LAN pairing HTTPS server,
// Syncthing child process, and periodic 15-second reconcile/index loop.
func Run(configPath string) error {
	if ok, _ := ForwardAction(configPath, protocol.ActionStatus, nil, io.Discard); ok {
		return nil
	}
	if err := config.Ensure(configPath); err != nil {
		return err
	}
	cfg, err := config.Load(configPath)
	if err != nil {
		return err
	}
	// Historic flat archive_root (E:\tmp) with no real backups yet: nest into
	// <dir>\SessionAtlasArchive and persist before anything starts using it.
	if changed, nerr := config.NormalizeArchiveRootNesting(&cfg); nerr != nil {
		return nerr
	} else if changed {
		if err = config.Save(configPath, cfg); err != nil {
			return err
		}
	}
	dir := config.StateDirectory(configPath)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	platform.HideStateDirectory(dir)
	instance := flock.New(filepath.Join(dir, protocol.ServiceLockName))
	locked, err := instance.TryLock()
	if err != nil {
		return err
	}
	if !locked {
		return nil
	}
	defer func() { _ = instance.Unlock() }()

	ctx, cancel := context.WithCancel(context.Background())
	ctx = indexer.BackgroundIndexContext(ctx)
	defer cancel()
	suggestedRoot, _ := config.ArchiveNeedsSubdir(cfg.ArchiveRoot)
	d := &daemon{
		archiveHintRoot:   cfg.ArchiveRoot,
		archiveSuggestion: suggestedRoot,
		c:                 cfg,
		configPath:        configPath,
		stateDir:          dir,
		engine:            syncthing.NewEngine(dir),
		indexContext:      ctx,
		sqliteTrigger:     make(chan struct{}, 1),
		lastDigestAttempt: map[string]string{},
		cancel:            cancel,
	}
	go d.sqliteWorker(ctx)
	d.lanWeb = lanweb.NewManager(dir, func() protocol.Config {
		snap, _, _, _ := d.snapshotState()
		return snap
	})
	if err := d.lanWeb.ApplyConfig(cfg.Preferences); err != nil {
		logEvent(dir, "WARN", "局域网只读 Web 启动失败：%v", err)
	}
	defer d.lanWeb.Stop()

	controlListener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	d.control = protocol.ControlInfo{
		URL:   "http://" + controlListener.Addr().String(),
		Token: config.RandomHex(12) + config.RandomHex(12),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/command", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+d.control.Token)) != 1 {
			http.Error(w, "forbidden", 403)
			return
		}
		var req protocol.CommandRequest
		// 2MB: batch export selections can carry up to 5000 long session keys.
		if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&req); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		result, err := d.action(req.Action, req.Input)
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(result)
	})
	controlServer := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = controlServer.Serve(controlListener) }()
	defer controlServer.Close()

	controlPath := config.ControlFilePath(configPath)
	if err = config.WriteJSONAtomic(controlPath, d.control, 0600); err != nil {
		return err
	}
	defer os.Remove(controlPath)

	cert, pin, err := pairing.PairCertificate(dir)
	if err != nil {
		return err
	}
	pairListener, err := net.Listen("tcp", "0.0.0.0:0")
	if err != nil {
		return err
	}
	d.pairPort = pairListener.Addr().(*net.TCPAddr).Port
	d.pairPin = pin
	pairMux := http.NewServeMux()
	pairMux.HandleFunc("/pair", d.acceptPair)
	pairServer := &http.Server{
		Handler:           pairMux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		MaxHeaderBytes:    8192,
		TLSConfig:         &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{cert}},
	}
	go func() { _ = pairServer.Serve(tls.NewListener(pairListener, pairServer.TLSConfig)) }()
	defer pairServer.Close()

	d.setLastError("正在启动同步组件")
	go func() {
		d.opMu.Lock()
		if ctx.Err() != nil {
			d.opMu.Unlock()
			return
		}
		initCfg, _, _, _ := d.snapshotState()
		if startErr := d.engine.Start(initCfg); startErr != nil {
			d.setLastError(startErr.Error())
			logEvent(dir, "ERROR", "同步组件启动失败：%v", startErr)
		} else {
			d.setLastError("")
			logEvent(dir, "INFO", "同步守护进程已启动，Syncthing 引擎运行中")
		}
		d.opMu.Unlock()
		if idxErr := d.refreshFileIndex(); idxErr != nil {
			d.setLastError(idxErr.Error())
			logEvent(dir, "ERROR", "只读索引重建失败：%v", idxErr)
		}
	}()
	defer func() {
		logEvent(dir, "INFO", "同步守护进程正在退出")
		d.engine.Stop()
	}()

	scanInterval := func() time.Duration {
		cfg, _, _, _ := d.snapshotState()
		sec := cfg.Preferences.ScanIntervalSec
		if sec != 15 && sec != 30 && sec != 60 {
			sec = 15
		}
		return time.Duration(sec) * time.Second
	}
	ticker := time.NewTicker(scanInterval())
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			d.opMu.Lock()
			if d.engine.CheckExited() {
				d.setLastError("同步组件已退出，正在重连")
			}
			cfg, _, _, _ := d.snapshotState()
			if !d.engine.IsRunning() {
				if err = d.engine.Start(cfg); err != nil {
					d.setLastError(err.Error())
				} else {
					d.setLastError("")
				}
			}
			if d.engine.IsRunning() {
				if err = d.engine.Reconcile(cfg); err != nil {
					d.setLastError(err.Error())
				}
			}
			d.opMu.Unlock()
			if err = d.refreshFileIndex(); err != nil {
				d.setLastError(err.Error())
			} else {
				latest, _, _, _ := d.snapshotState()
				if latest.Index != nil && len(latest.Index.Errors) > 0 {
					d.setLastError(strings.Join(latest.Index.Errors, "；"))
				} else if d.engine.IsRunning() {
					d.setLastError("")
				}
			}
			// Honor preference changes made between ticks.
			ticker.Reset(scanInterval())
			d.maybeRunScheduledDigests()
		}
	}
}

// ForwardAction forwards a CLI action to the running daemon over local HTTP IPC.
func ForwardAction(configPath, action string, input json.RawMessage, output io.Writer) (bool, error) {
	return forwardActionWithTimeout(configPath, action, input, output, 3*time.Minute)
}

func forwardActionWithTimeout(configPath, action string, input json.RawMessage, output io.Writer, timeout time.Duration) (bool, error) {
	b, err := os.ReadFile(config.ControlFilePath(configPath))
	if err != nil {
		return false, nil
	}
	var control protocol.ControlInfo
	if json.Unmarshal(b, &control) != nil {
		return false, nil
	}
	u, err := url.Parse(control.URL)
	if err != nil || u.Hostname() != "127.0.0.1" || u.Scheme != "http" {
		return false, nil
	}
	payload, _ := json.Marshal(protocol.CommandRequest{Action: action, Input: input})
	request, err := http.NewRequest("POST", control.URL+"/command", bytes.NewReader(payload))
	if err != nil {
		return false, err
	}
	request.Header.Set("Authorization", "Bearer "+control.Token)
	request.Header.Set("Content-Type", "application/json")
	dialer := &net.Dialer{Timeout: 2 * time.Second}
	var dialed atomic.Bool
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			conn, dErr := dialer.DialContext(ctx, network, addr)
			if dErr == nil {
				dialed.Store(true)
			}
			return conn, dErr
		},
	}
	defer transport.CloseIdleConnections()
	client := http.Client{Transport: transport, Timeout: timeout}
	response, err := client.Do(request)
	if err != nil {
		if dialed.Load() {
			return true, errors.New("后台同步服务响应超时，请稍后重试")
		}
		return false, nil
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		body, _ := io.ReadAll(io.LimitReader(response.Body, 8192))
		return true, errors.New(strings.TrimSpace(string(body)))
	}
	_, err = io.Copy(output, response.Body)
	return true, err
}

// RunStandalone executes status/discover/collect when no daemon service is running.
func RunStandalone(configPath, action string) (protocol.Result, error) {
	if err := config.Ensure(configPath); err != nil {
		return protocol.Result{}, err
	}
	cfg, err := config.Load(configPath)
	if err != nil {
		return protocol.Result{}, err
	}
	if changed, nerr := config.NormalizeArchiveRootNesting(&cfg); nerr != nil {
		return protocol.Result{}, nerr
	} else if changed {
		if err = config.Save(configPath, cfg); err != nil {
			return protocol.Result{}, err
		}
	}
	// Transient lock is removed when this command exits.
	lockPath := filepath.Join(cfg.ArchiveRoot, protocol.ArchiveLockName)
	lock, err := os.OpenFile(lockPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return protocol.Result{}, fmt.Errorf("another operation may be running (lock %s): %w", lockPath, err)
	}
	defer os.Remove(lockPath)
	defer lock.Close()
	_, _ = fmt.Fprint(lock, os.Getpid())

	switch action {
	case protocol.ActionDiscover:
		config.DiscoverSources(&cfg)
		if err = config.Save(configPath, cfg); err != nil {
			return protocol.Result{}, err
		}
	case protocol.ActionCollect:
		indexConfig := cfg
		indexConfig.Sources = indexer.ManagedLocalSources(cfg)
		info, err := indexer.RebuildFileIndex(indexConfig, config.StateDirectory(configPath), nil)
		if err != nil {
			return protocol.Result{}, err
		}
		cfg.Index = info
		cfg.LastRun = &protocol.Run{
			FinishedAt: time.Now().Format(time.RFC3339),
			Indexed:    info.LocalFiles,
			Errors:     info.Errors,
		}
		if err = config.Save(configPath, cfg); err != nil {
			return protocol.Result{}, err
		}
	}
	return config.Inspect(cfg), nil
}
