package syncthing

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func listenPort(t *testing.T, network, address string) (int, net.Listener) {
	t.Helper()
	l, err := net.Listen(network, address)
	if err != nil {
		t.Fatalf("listen %s %s: %v", network, address, err)
	}
	return l.Addr().(*net.TCPAddr).Port, l
}

func writePortFixture(t *testing.T, dir string, apiPort, syncPort int) (string, string, *Engine) {
	t.Helper()
	home := filepath.Join(dir, "engine")
	if err := os.MkdirAll(home, 0o700); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(home, "config.xml")
	body := fmt.Sprintf(`<configuration version="37"><gui enabled="true"><address>127.0.0.1:%d</address><apikey>test</apikey></gui><options><listenAddress>tcp://0.0.0.0:%d</listenAddress></options></configuration>`, apiPort, syncPort)
	if err := os.WriteFile(configPath, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	metaPath := filepath.Join(dir, "engine.json")
	engine := &Engine{stateDir: dir, meta: engineMeta{Port: syncPort, APIPort: apiPort, Key: "test"}}
	if err := os.WriteFile(metaPath, []byte(fmt.Sprintf(`{"port":%d,"api_port":%d,"key":"test"}`, syncPort, apiPort)), 0o600); err != nil {
		t.Fatal(err)
	}
	return configPath, metaPath, engine
}

func TestEnsureUsablePortsKeepsBindablePorts(t *testing.T) {
	dir := t.TempDir()
	apiPort, apiListener := listenPort(t, "tcp", "127.0.0.1:0")
	syncPort, syncListener := listenPort(t, "tcp", "0.0.0.0:0")
	apiListener.Close()
	syncListener.Close()

	configPath, _, engine := writePortFixture(t, dir, apiPort, syncPort)
	before, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := engine.ensureUsablePorts(filepath.Join(dir, "engine"), filepath.Join(dir, "engine.json")); err != nil {
		t.Fatalf("ensureUsablePorts: %v", err)
	}
	after, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Fatalf("bindable ports must be preserved, config changed")
	}
	if engine.meta.APIPort != apiPort || engine.meta.Port != syncPort {
		t.Fatalf("meta changed unexpectedly: %+v", engine.meta)
	}
}

func TestEnsureUsablePortsReallocatesReservedPorts(t *testing.T) {
	dir := t.TempDir()
	apiPort, apiListener := listenPort(t, "tcp", "127.0.0.1:0")
	defer apiListener.Close()
	syncPort, syncListener := listenPort(t, "tcp", "0.0.0.0:0")
	defer syncListener.Close()

	configPath, metaPath, engine := writePortFixture(t, dir, apiPort, syncPort)
	if err := engine.ensureUsablePorts(filepath.Join(dir, "engine"), metaPath); err != nil {
		t.Fatalf("ensureUsablePorts: %v", err)
	}
	if engine.meta.APIPort == apiPort || engine.meta.Port == syncPort {
		t.Fatalf("ports were not reallocated: %+v", engine.meta)
	}
	if !portBindable("127.0.0.1", engine.meta.APIPort) {
		t.Fatalf("new API port %d is not bindable", engine.meta.APIPort)
	}
	if !portBindable("0.0.0.0", engine.meta.Port) {
		t.Fatalf("new sync port %d is not bindable", engine.meta.Port)
	}
	configText, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(configText), fmt.Sprintf("<address>127.0.0.1:%d</address>", engine.meta.APIPort)) {
		t.Fatalf("config.xml does not contain the new API address")
	}
	if !strings.Contains(string(configText), fmt.Sprintf("<listenAddress>tcp://0.0.0.0:%d</listenAddress>", engine.meta.Port)) {
		t.Fatalf("config.xml does not contain the new listen address")
	}
	metaRaw, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatal(err)
	}
	var persisted engineMeta
	if err := json.Unmarshal(metaRaw, &persisted); err != nil {
		t.Fatal(err)
	}
	if persisted.APIPort != engine.meta.APIPort || persisted.Port != engine.meta.Port {
		t.Fatalf("engine.json not persisted: %+v", persisted)
	}
}

func TestRewriteEnginePortsRejectsUnknownConfig(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.xml")
	if err := os.WriteFile(path, []byte(`<configuration/>`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := rewriteEnginePorts(path, 7269, 7500, 7269, 7501); err == nil {
		t.Fatalf("expected an error for a config without generated addresses")
	}
}
