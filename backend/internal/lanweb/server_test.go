package lanweb

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"testing"

	"sessionatlas/internal/ai"
	"sessionatlas/internal/protocol"
)

func TestLANWebReadOnlyAuthAndNetworkBoundary(t *testing.T) {
	tmp := t.TempDir()
	stateDir := filepath.Join(tmp, "state")
	archiveRoot := filepath.Join(tmp, "archive")
	cfg := protocol.Config{
		DeviceID:    "dev-a",
		DeviceLabel: "OfficeMac",
		ArchiveRoot: archiveRoot,
		Preferences: protocol.DefaultPreferences(),
	}
	if _, err := ai.UpsertCard(archiveRoot, protocol.ExperienceCard{
		Title:    "只读卡片",
		Content:  "局域网可见",
		Category: "coding",
		Status:   "active",
	}); err != nil {
		t.Fatal(err)
	}

	m := NewManager(stateDir, func() protocol.Config { return cfg })
	m.mu.Lock()
	m.lanOnly = true
	m.port = 18920
	pin := m.loadOrInitPinLocked()
	m.mu.Unlock()
	handler := m.buildHandler()

	// 1. Public IP must be rejected when lanOnly=true
	reqPub := httptest.NewRequest(http.MethodGet, "/api/auth/status", nil)
	reqPub.RemoteAddr = "8.8.8.8:54321"
	recPub := httptest.NewRecorder()
	handler.ServeHTTP(recPub, reqPub)
	if recPub.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for public IP, got %d", recPub.Code)
	}

	// 2. Tailscale CGNAT IP must be allowed, but unauthenticated /api/cards returns 401
	reqUnauth := httptest.NewRequest(http.MethodGet, "/api/cards", nil)
	reqUnauth.RemoteAddr = "100.64.1.20:54321"
	recUnauth := httptest.NewRecorder()
	handler.ServeHTTP(recUnauth, reqUnauth)
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 before login, got %d", recUnauth.Code)
	}

	// 3. Wrong PIN fails with 401
	badBody, _ := json.Marshal(map[string]string{"pin": "000000"})
	if pin == "000000" {
		badBody, _ = json.Marshal(map[string]string{"pin": "111111"})
	}
	reqBad := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(badBody))
	reqBad.RemoteAddr = "192.168.1.50:12345"
	recBad := httptest.NewRecorder()
	handler.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong pin, got %d", recBad.Code)
	}

	// 4. Correct PIN sets HttpOnly cookie
	goodBody, _ := json.Marshal(map[string]string{"pin": pin})
	reqGood := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(goodBody))
	reqGood.RemoteAddr = "192.168.1.50:12345"
	recGood := httptest.NewRecorder()
	handler.ServeHTTP(recGood, reqGood)
	if recGood.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid pin, got %d", recGood.Code)
	}
	cookies := recGood.Result().Cookies()
	if len(cookies) == 0 || !cookies[0].HttpOnly {
		t.Fatalf("expected HttpOnly session cookie")
	}

	// 5. Authenticated GET /api/cards succeeds
	reqCards := httptest.NewRequest(http.MethodGet, "/api/cards", nil)
	reqCards.RemoteAddr = "192.168.1.50:12345"
	reqCards.AddCookie(cookies[0])
	recCards := httptest.NewRecorder()
	handler.ServeHTTP(recCards, reqCards)
	if recCards.Code != http.StatusOK || !bytes.Contains(recCards.Body.Bytes(), []byte("只读卡片")) {
		t.Fatalf("expected cards response, got %d %s", recCards.Code, recCards.Body.String())
	}

	// 6. Strict read-only: POST/DELETE on data route rejected with 405
	reqPostCards := httptest.NewRequest(http.MethodPost, "/api/cards", nil)
	reqPostCards.RemoteAddr = "192.168.1.50:12345"
	reqPostCards.AddCookie(cookies[0])
	recPostCards := httptest.NewRecorder()
	handler.ServeHTTP(recPostCards, reqPostCards)
	if recPostCards.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 for POST /api/cards, got %d", recPostCards.Code)
	}

	// 7. Single-use QR token login works once and fails on replay
	st := m.CreateQRToken()
	parsed, err := url.Parse(st.QRLoginURL)
	if err != nil || parsed.Query().Get("code") == "" {
		t.Fatalf("expected QR login URL with code, got %q", st.QRLoginURL)
	}
	qrBody, _ := json.Marshal(map[string]string{"code": parsed.Query().Get("code")})
	reqQR1 := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(qrBody))
	reqQR1.RemoteAddr = "192.168.1.51:12345"
	recQR1 := httptest.NewRecorder()
	handler.ServeHTTP(recQR1, reqQR1)
	if recQR1.Code != http.StatusOK {
		t.Fatalf("expected 200 on first QR login, got %d", recQR1.Code)
	}
	reqQR2 := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(qrBody))
	reqQR2.RemoteAddr = "192.168.1.51:12345"
	recQR2 := httptest.NewRecorder()
	handler.ServeHTTP(recQR2, reqQR2)
	if recQR2.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on replayed QR token, got %d", recQR2.Code)
	}
}
