// Package lanweb serves an optional, strictly read-only LAN web viewer
// embedded in the Go daemon so phones, tablets, or other LAN/Tailscale devices
// can browse sessions, file history, experience cards, and digests without
// installing the desktop app.
package lanweb

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/pairing"
	"sessionatlas/internal/protocol"
)

//go:embed static/*
var staticFS embed.FS

const (
	authFileName     = "lanweb-auth.json"
	sessionCookie    = "aa_lanweb_sid"
	sessionTTL       = 24 * time.Hour
	qrTokenTTL       = 10 * time.Minute
	maxLoginFailures = 10
	loginBlockWindow = 5 * time.Minute
)

type persistedAuth struct {
	Pin string `json:"pin"`
}

type loginAttemptState struct {
	failures int
	resetAt  time.Time
}

type qrTokenEntry struct {
	expiresAt time.Time
}

// Manager controls the lifecycle of the independent read-only LAN web server.
type Manager struct {
	mu           sync.Mutex
	stateDir     string
	getConfig    func() protocol.Config
	server       *http.Server
	listener     net.Listener
	enabled      bool
	running      bool
	port         int
	lanOnly      bool
	pin          string
	lastErr      string
	sessions     map[string]time.Time
	qrTokens     map[string]qrTokenEntry
	lastQRURL    string
	lastQRExpire time.Time
	attempts     map[string]*loginAttemptState
}

// NewManager creates a LAN read-only web server manager.
func NewManager(stateDir string, getConfig func() protocol.Config) *Manager {
	return &Manager{
		stateDir:  stateDir,
		getConfig: getConfig,
		sessions:  map[string]time.Time{},
		qrTokens:  map[string]qrTokenEntry{},
		attempts:  map[string]*loginAttemptState{},
	}
}

func generateSixDigitPin() string {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "246810"
	}
	return fmt.Sprintf("%06d", n.Int64())
}

func randomToken(byteLen int) string {
	b := make([]byte, byteLen)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (m *Manager) loadOrInitPinLocked() string {
	if m.pin != "" {
		return m.pin
	}
	p := filepath.Join(m.stateDir, authFileName)
	if b, err := os.ReadFile(p); err == nil {
		var saved persistedAuth
		if json.Unmarshal(b, &saved) == nil && len(strings.TrimSpace(saved.Pin)) == 6 {
			m.pin = strings.TrimSpace(saved.Pin)
			return m.pin
		}
	}
	m.pin = generateSixDigitPin()
	_ = config.WriteJSONAtomic(p, persistedAuth{Pin: m.pin}, 0600)
	return m.pin
}

// ApplyConfig starts, stops, or restarts the read-only LAN web server to match prefs.
func (m *Manager) ApplyConfig(prefs protocol.Preferences) error {
	prefs = protocol.SanitizePreferences(prefs)
	m.mu.Lock()
	defer m.mu.Unlock()

	m.enabled = prefs.LANWebEnabled
	m.lanOnly = prefs.LANWebLANOnly

	if !prefs.LANWebEnabled {
		m.stopLocked()
		m.port = prefs.LANWebPort
		m.lastErr = ""
		return nil
	}

	if m.running && m.port == prefs.LANWebPort {
		return nil
	}

	m.stopLocked()
	m.loadOrInitPinLocked()
	m.port = prefs.LANWebPort

	addr := fmt.Sprintf("0.0.0.0:%d", prefs.LANWebPort)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		m.lastErr = fmt.Sprintf("监听端口 %d 失败：%v", prefs.LANWebPort, err)
		return err
	}

	srv := &http.Server{
		Handler:           m.buildHandler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		MaxHeaderBytes:    16384,
	}
	m.listener = ln
	m.server = srv
	m.running = true
	m.lastErr = ""

	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			m.mu.Lock()
			m.running = false
			m.lastErr = err.Error()
			m.mu.Unlock()
		}
	}()
	return nil
}

func (m *Manager) stopLocked() {
	if m.server != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = m.server.Shutdown(ctx)
		cancel()
		m.server = nil
	}
	if m.listener != nil {
		_ = m.listener.Close()
		m.listener = nil
	}
	m.running = false
	m.lastQRURL = ""
}

// Stop shuts down the LAN web server gracefully.
func (m *Manager) Stop() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

// RotatePin generates a new 6-digit PIN and invalidates all existing sessions.
func (m *Manager) RotatePin() protocol.LANWebStatus {
	m.mu.Lock()
	m.pin = generateSixDigitPin()
	_ = config.WriteJSONAtomic(filepath.Join(m.stateDir, authFileName), persistedAuth{Pin: m.pin}, 0600)
	m.sessions = map[string]time.Time{}
	m.qrTokens = map[string]qrTokenEntry{}
	m.lastQRURL = ""
	m.mu.Unlock()
	return m.Status()
}

// CreateQRToken mints a 10-minute one-time login link for QR scanning.
func (m *Manager) CreateQRToken() protocol.LANWebStatus {
	m.mu.Lock()
	m.loadOrInitPinLocked()
	tok := randomToken(16)
	exp := time.Now().Add(qrTokenTTL)
	// Purge expired tokens.
	now := time.Now()
	for k, v := range m.qrTokens {
		if now.After(v.expiresAt) {
			delete(m.qrTokens, k)
		}
	}
	m.qrTokens[tok] = qrTokenEntry{expiresAt: exp}
	urls := m.urlsLocked()
	if len(urls) > 0 {
		m.lastQRURL = urls[0] + "/?code=" + tok
		m.lastQRExpire = exp
	}
	m.mu.Unlock()
	return m.Status()
}

func (m *Manager) urlsLocked() []string {
	if m.port <= 0 {
		return nil
	}
	ips := pairing.PrivateIPs()
	urls := make([]string, 0, len(ips))
	for _, ip := range ips {
		urls = append(urls, fmt.Sprintf("http://%s:%d", ip, m.port))
	}
	return urls
}

// Status returns the current LAN read-only web viewer status for desktop UI.
func (m *Manager) Status() protocol.LANWebStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	pin := m.loadOrInitPinLocked()
	urls := m.urlsLocked()
	primary := ""
	if len(urls) > 0 {
		primary = urls[0]
	}
	qrURL := ""
	qrExp := ""
	if m.lastQRURL != "" && time.Now().Before(m.lastQRExpire) {
		qrURL = m.lastQRURL
		qrExp = m.lastQRExpire.Format(time.RFC3339)
	}
	return protocol.LANWebStatus{
		Enabled:     m.enabled,
		Running:     m.running,
		Port:        m.port,
		LANOnly:     m.lanOnly,
		Pin:         pin,
		URLs:        urls,
		PrimaryURL:  primary,
		QRLoginURL:  qrURL,
		QRExpiresAt: qrExp,
		Error:       m.lastErr,
	}
}

func clientIPFromRequest(r *http.Request) net.IP {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	host = strings.Trim(host, "[]")
	return net.ParseIP(host)
}

func isIPAllowed(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	return pairing.IsAllowedLANIP(ip)
}

func (m *Manager) isAuthenticated(r *http.Request) bool {
	c, err := r.Cookie(sessionCookie)
	if err != nil || strings.TrimSpace(c.Value) == "" {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	exp, ok := m.sessions[c.Value]
	if !ok {
		return false
	}
	if time.Now().After(exp) {
		delete(m.sessions, c.Value)
		return false
	}
	return true
}

func (m *Manager) checkRateLimitLocked(ipStr string) bool {
	st, ok := m.attempts[ipStr]
	if !ok {
		return true
	}
	if time.Now().After(st.resetAt) {
		delete(m.attempts, ipStr)
		return true
	}
	return st.failures < maxLoginFailures
}

func (m *Manager) recordFailureLocked(ipStr string) {
	st, ok := m.attempts[ipStr]
	if !ok || time.Now().After(st.resetAt) {
		m.attempts[ipStr] = &loginAttemptState{
			failures: 1,
			resetAt:  time.Now().Add(loginBlockWindow),
		}
		return
	}
	st.failures++
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (m *Manager) buildHandler() http.Handler {
	mux := http.NewServeMux()

	// Auth endpoints
	mux.HandleFunc("/api/auth/status", m.handleAuthStatus)
	mux.HandleFunc("/api/auth/login", m.handleAuthLogin)
	mux.HandleFunc("/api/auth/logout", m.handleAuthLogout)

	// Strictly read-only GET data endpoints
	mux.HandleFunc("/api/overview", m.requireReadOnlyAuth(m.handleOverview))
	mux.HandleFunc("/api/sessions", m.requireReadOnlyAuth(m.handleSessions))
	mux.HandleFunc("/api/session", m.requireReadOnlyAuth(m.handleSessionPreview))
	mux.HandleFunc("/api/files", m.requireReadOnlyAuth(m.handleFiles))
	mux.HandleFunc("/api/cards", m.requireReadOnlyAuth(m.handleCards))
	mux.HandleFunc("/api/digests", m.requireReadOnlyAuth(m.handleDigests))

	// Embedded static UI
	sub, err := fs.Sub(staticFS, "static")
	if err == nil {
		fileServer := http.FileServer(http.FS(sub))
		mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Referrer-Policy", "no-referrer")
			fileServer.ServeHTTP(w, r)
		}))
	}

	// Outer network-scope middleware
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		lanOnly := m.lanOnly
		m.mu.Unlock()
		if lanOnly {
			ip := clientIPFromRequest(r)
			if !isIPAllowed(ip) {
				http.Error(w, "仅允许局域网或组网地址访问", http.StatusForbidden)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (m *Manager) requireReadOnlyAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "只读视图仅支持 GET 查询"})
			return
		}
		if !m.isAuthenticated(r) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "请先输入访问码登录"})
			return
		}
		next(w, r)
	}
}

func (m *Manager) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	cfg := m.getConfig()
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": m.isAuthenticated(r),
		"device_label":  cfg.DeviceLabel,
		"version":       protocol.AppVersion,
		"read_only":     true,
	})
}

func (m *Manager) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	var req struct {
		Pin  string `json:"pin"`
		Code string `json:"code"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "请求格式无效"})
		return
	}
	ipStr := "unknown"
	if ip := clientIPFromRequest(r); ip != nil {
		ipStr = ip.String()
	}

	m.mu.Lock()
	if !m.checkRateLimitLocked(ipStr) {
		m.mu.Unlock()
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "尝试次数过多，请 5 分钟后再试"})
		return
	}
	ok := false
	if code := strings.TrimSpace(req.Code); code != "" {
		if entry, exists := m.qrTokens[code]; exists && time.Now().Before(entry.expiresAt) {
			delete(m.qrTokens, code) // single-use QR token
			ok = true
		}
	} else if pin := strings.TrimSpace(req.Pin); pin != "" {
		expected := m.loadOrInitPinLocked()
		if subtle.ConstantTimeCompare([]byte(pin), []byte(expected)) == 1 {
			ok = true
		}
	}
	if !ok {
		m.recordFailureLocked(ipStr)
		m.mu.Unlock()
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "访问码或二维码已失效"})
		return
	}
	delete(m.attempts, ipStr)
	sid := randomToken(24)
	m.sessions[sid] = time.Now().Add(sessionTTL)
	m.mu.Unlock()

	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    sid,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(sessionTTL.Seconds()),
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (m *Manager) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	if c, err := r.Cookie(sessionCookie); err == nil && c.Value != "" {
		m.mu.Lock()
		delete(m.sessions, c.Value)
		m.mu.Unlock()
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (m *Manager) handleOverview(w http.ResponseWriter, _ *http.Request) {
	cfg := m.getConfig()
	listRes, err := indexer.ListSessions(cfg, m.stateDir, protocol.SessionListRequest{
		Limit: 1,
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	cards, _ := ai.ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{Status: "active"})
	digests, _ := ai.ListDigests(cfg.ArchiveRoot, "all")
	writeJSON(w, http.StatusOK, map[string]any{
		"device_label":  cfg.DeviceLabel,
		"device_id":     cfg.DeviceID,
		"facets":        listRes.Facets,
		"cards_count":   len(cards),
		"digests_count": len(digests),
		"read_only":     true,
	})
}

func (m *Manager) handleSessions(w http.ResponseWriter, r *http.Request) {
	cfg := m.getConfig()
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	offset, _ := strconv.Atoi(q.Get("offset"))
	if offset < 0 {
		offset = 0
	}
	sinceDays, _ := strconv.Atoi(q.Get("since_days"))

	req := protocol.SessionListRequest{
		Query:       strings.TrimSpace(q.Get("q")),
		Agent:       strings.TrimSpace(q.Get("agent")),
		Account:     strings.TrimSpace(q.Get("account")),
		Project:     strings.TrimSpace(q.Get("project")),
		DeviceScope: strings.TrimSpace(q.Get("device_scope")),
		SinceDays:   sinceDays,
		HideEmpty:   true,
		IncludeAux:  false,
		Sort:        "recent",
		Limit:       limit,
		Offset:      offset,
	}
	res, err := indexer.ListSessions(cfg, m.stateDir, req)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	ai.EnrichSessionList(cfg.ArchiveRoot, res)
	// Strip host local absolute filesystem paths before returning over LAN.
	for i := range res.Sessions {
		res.Sessions[i].Path = ""
	}
	writeJSON(w, http.StatusOK, res)
}

func (m *Manager) handleSessionPreview(w http.ResponseWriter, r *http.Request) {
	cfg := m.getConfig()
	q := r.URL.Query()
	deviceID := strings.TrimSpace(q.Get("device_id"))
	sourceID := strings.TrimSpace(q.Get("source_id"))
	relPath := strings.TrimSpace(q.Get("relative_path"))
	if deviceID == "" || sourceID == "" || relPath == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "缺少会话定位参数"})
		return
	}
	offsetTurn, _ := strconv.Atoi(q.Get("offset_turn"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 80
	}
	preview, err := indexer.PreviewSession(cfg, m.stateDir, protocol.SessionPreviewRequest{
		DeviceID:     deviceID,
		SourceID:     sourceID,
		RelativePath: relPath,
		OffsetTurn:   offsetTurn,
		Limit:        limit,
	})
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	ai.EnrichPreview(cfg.ArchiveRoot, preview)
	preview.Path = ""
	var savedSummary *ai.SavedSummary
	key := protocol.SessionKey{DeviceID: deviceID, SourceID: sourceID, RelativePath: relPath}
	if sm, err := ai.LoadSavedSummary(cfg.ArchiveRoot, key); err == nil && sm != nil {
		savedSummary = sm
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"preview": preview,
		"summary": savedSummary,
	})
}

func (m *Manager) handleFiles(w http.ResponseWriter, r *http.Request) {
	cfg := m.getConfig()
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 80
	}
	res, err := indexer.FindSessionsByFile(cfg, m.stateDir, protocol.FileSearchRequest{
		Query:   strings.TrimSpace(q.Get("q")),
		Action:  strings.TrimSpace(q.Get("action")),
		Agent:   strings.TrimSpace(q.Get("agent")),
		Project: strings.TrimSpace(q.Get("project")),
		Limit:   limit,
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	ai.EnrichFileSearchResult(cfg.ArchiveRoot, res)
	writeJSON(w, http.StatusOK, res)
}

func (m *Manager) handleCards(w http.ResponseWriter, r *http.Request) {
	cfg := m.getConfig()
	q := r.URL.Query()
	cards, err := ai.ListCards(cfg.ArchiveRoot, protocol.AICardsListRequest{
		Status:   "active",
		Category: strings.TrimSpace(q.Get("category")),
		Query:    strings.TrimSpace(q.Get("q")),
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cards": cards})
}

func (m *Manager) handleDigests(w http.ResponseWriter, r *http.Request) {
	cfg := m.getConfig()
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	digests, err := ai.ListDigests(cfg.ArchiveRoot, kind)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"digests": digests})
}
