package syncthing

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"sessionatlas/internal/protocol"
)

func TestReconcileDoesNotRewriteUnchangedConfig(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "pi")
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	cfg := protocol.Config{DeviceID: "dev", DeviceLabel: "Local", Sources: []protocol.Source{{ID: "pi-sessions", Agent: "pi", Path: source}}}
	meta := sourceDescriptor{Version: 2, DeviceID: "dev", DeviceLabel: "Local", SourceID: "pi-sessions", Agent: "pi"}
	label, _ := json.Marshal(meta)
	folder := map[string]any{
		"id": directFolderID("dev", "pi-sessions"), "label": string(label), "path": source, "type": "sendonly", "paused": false, "markerName": ".",
		"autoNormalize": false, "ignorePerms": true, "ignoreDelete": true, "syncOwnership": false, "sendOwnership": false, "syncXattrs": false, "sendXattrs": false,
		"devices": []map[string]any{{"deviceID": "dev"}}, "fsWatcherEnabled": true, "fsWatcherDelayS": float64(1), "rescanIntervalS": float64(30),
	}
	writes := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method != "GET" {
			writes++
			if r.Method != "PATCH" || !strings.HasPrefix(r.URL.Path, "/rest/config/folders/") {
				t.Errorf("unexpected config write: %s %s", r.Method, r.URL.Path)
			}
			if err := json.NewDecoder(r.Body).Decode(&folder); err != nil {
				t.Error(err)
			}
			w.Write([]byte(`{}`))
			return
		}
		var body any
		switch r.URL.Path {
		case "/rest/config/devices":
			body = []map[string]any{{"deviceID": "dev", "autoAcceptFolders": false}}
		case "/rest/config/folders":
			body = []map[string]any{folder}
		case "/rest/config/defaults/device":
			body = map[string]any{"autoAcceptFolders": false, "skipIntroductionRemovals": true}
		case "/rest/config/defaults/ignores":
			body = map[string]any{"lines": []string{}}
		case "/rest/cluster/pending/folders":
			body = map[string]any{}
		default:
			t.Errorf("unexpected GET %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		json.NewEncoder(w).Encode(body)
	}))
	defer server.Close()
	u, _ := url.Parse(server.URL)
	port, _ := strconv.Atoi(u.Port())
	engine := NewEngine(root)
	engine.meta.APIPort = port
	engine.client = server.Client()
	if err := engine.Reconcile(cfg); err != nil {
		t.Fatal(err)
	}
	if writes != 1 || folder["rescanIntervalS"] != float64(3600) || folder["fsWatcherEnabled"] != true {
		t.Fatalf("expected one watcher-preserving scan interval migration: writes=%d folder=%+v", writes, folder)
	}
	for i := 0; i < 2; i++ {
		if err := engine.Reconcile(cfg); err != nil {
			t.Fatal(err)
		}
	}
	if writes != 1 {
		t.Fatalf("unchanged reconciliation rewrote config: %d writes", writes)
	}
}
