// Package syncthing wraps the bundled Syncthing binary lifecycle and REST API.
package syncthing

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/platform"
	"sessionatlas/internal/protocol"
)

type engineMeta struct {
	Port    int    `json:"port"`
	APIPort int    `json:"api_port"`
	Key     string `json:"key"`
}

type Engine struct {
	stateDir    string
	mu          sync.RWMutex
	lifecycleMu sync.Mutex
	meta        engineMeta
	client      *http.Client
	child       *exec.Cmd
	childDone   chan error
	engineLog   *os.File
	engineID    string
}

func NewEngine(stateDir string) *Engine {
	return &Engine{
		stateDir: stateDir,
		client:   &http.Client{Timeout: 8 * time.Second},
	}
}

func (e *Engine) IsRunning() bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.child != nil
}

func (e *Engine) ID() string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.engineID
}

func (e *Engine) ListenPort() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.meta.Port
}

// CheckExited checks non-blockingly whether the child process has terminated.
func (e *Engine) CheckExited() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.child == nil {
		return false
	}
	select {
	case <-e.childDone:
		e.child = nil
		if e.engineLog != nil {
			_ = e.engineLog.Close()
			e.engineLog = nil
		}
		return true
	default:
		return false
	}
}

func availablePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// portBindable mirrors the exact addresses Syncthing binds: the GUI/API on
// loopback and the sync listener on all interfaces. Windows may reserve port
// ranges for Hyper-V/WinNAT (WSAEACCES), so a previously valid engine.json can
// become unusable after a reboot or network-stack change.
func portBindable(host string, port int) bool {
	if port <= 0 || port > 65535 {
		return false
	}
	l, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return false
	}
	_ = l.Close()
	return true
}

func (e *Engine) portsUsable() bool {
	return portBindable("127.0.0.1", e.meta.APIPort) && portBindable("0.0.0.0", e.meta.Port)
}

// rewriteEnginePorts updates only the two generated address attributes and
// keeps the rest of the Syncthing configuration (device identity, folders)
// untouched.
func rewriteEnginePorts(configPath string, oldAPI, newAPI, oldPort, newPort int) error {
	raw, err := os.ReadFile(configPath)
	if err != nil {
		return err
	}
	text := string(raw)
	oldAPIAddress := fmt.Sprintf("<address>127.0.0.1:%d</address>", oldAPI)
	oldListen := fmt.Sprintf("<listenAddress>tcp://0.0.0.0:%d</listenAddress>", oldPort)
	if !strings.Contains(text, oldAPIAddress) || !strings.Contains(text, oldListen) {
		return errors.New("同步组件配置中的监听端口无法识别，请重置 .sync/engine 后重试")
	}
	text = strings.Replace(text, oldAPIAddress, fmt.Sprintf("<address>127.0.0.1:%d</address>", newAPI), 1)
	text = strings.Replace(text, oldListen, fmt.Sprintf("<listenAddress>tcp://0.0.0.0:%d</listenAddress>", newPort), 1)
	return config.WriteFileAtomic(configPath, []byte(text), 0600)
}

// ensureUsablePorts keeps the remembered ports when they are still bindable
// and otherwise allocates a fresh pair, persisting both engine.json and the
// generated config.xml before Syncthing starts.
func (e *Engine) ensureUsablePorts(home, metadata string) error {
	if e.portsUsable() {
		return nil
	}
	apiPort, err := availablePort()
	if err != nil {
		return fmt.Errorf("无法分配同步组件 API 端口：%w", err)
	}
	syncPort, err := availablePort()
	if err != nil {
		return fmt.Errorf("无法分配同步组件监听端口：%w", err)
	}
	for syncPort == apiPort || !portBindable("0.0.0.0", syncPort) {
		syncPort, err = availablePort()
		if err != nil {
			return fmt.Errorf("无法分配同步组件监听端口：%w", err)
		}
	}
	oldAPI, oldPort := e.meta.APIPort, e.meta.Port
	if err := rewriteEnginePorts(filepath.Join(home, "config.xml"), oldAPI, apiPort, oldPort, syncPort); err != nil {
		return err
	}
	e.meta.APIPort, e.meta.Port = apiPort, syncPort
	if err := config.WriteJSONAtomic(metadata, e.meta, 0600); err != nil {
		return err
	}
	return nil
}

func binaryPath() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	name := "syncthing"
	if os.PathSeparator == '\\' {
		name += ".exe"
	}
	p := filepath.Join(filepath.Dir(exe), name)
	if _, err = os.Stat(p); err != nil {
		return "", errors.New("找不到内置同步组件 syncthing，请重新安装完整程序")
	}
	return p, nil
}

func (e *Engine) Call(method, endpoint string, input, output any) error {
	var body io.Reader
	if input != nil {
		b, err := json.Marshal(input)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	e.mu.RLock()
	apiPort := e.meta.APIPort
	apiKey := e.meta.Key
	e.mu.RUnlock()
	req, err := http.NewRequest(method, "http://127.0.0.1:"+strconv.Itoa(apiPort)+"/rest/"+endpoint, body)
	if err != nil {
		return err
	}
	req.Header.Set("X-API-Key", apiKey)
	req.Header.Set("Content-Type", "application/json")
	res, err := e.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		return fmt.Errorf("同步组件：%d %s", res.StatusCode, strings.TrimSpace(string(b)))
	}
	if output != nil {
		return json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(output)
	}
	_, _ = io.Copy(io.Discard, res.Body)
	return nil
}

func (e *Engine) Start(cfg protocol.Config) error {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	if e.IsRunning() {
		return nil
	}
	bin, err := binaryPath()
	if err != nil {
		return err
	}
	home := filepath.Join(e.stateDir, "engine")
	_ = os.MkdirAll(home, 0700)
	metadata := filepath.Join(e.stateDir, "engine.json")
	b, err := os.ReadFile(metadata)
	if err == nil {
		var loaded engineMeta
		if err = json.Unmarshal(b, &loaded); err != nil {
			return err
		}
		e.mu.Lock()
		e.meta = loaded
		e.mu.Unlock()
	} else if os.IsNotExist(err) {
		if err = e.initEngineConfig(bin, home, metadata); err != nil {
			return err
		}
	} else {
		return err
	}
	if err := e.ensureUsablePorts(home, metadata); err != nil {
		return err
	}
	if err := retireStagedEngineFolders(filepath.Join(home, "config.xml")); err != nil {
		return err
	}
	logFile, err := os.OpenFile(filepath.Join(e.stateDir, "engine.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	cmd := exec.Command(bin, "serve", "--home", home, "--no-browser", "--no-restart", "--no-upgrade", "--log-file=-", "--log-level=WARN")
	platform.HideProcess(cmd)
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if err = cmd.Start(); err != nil {
		_ = logFile.Close()
		return err
	}
	done := make(chan error, 1)
	e.mu.Lock()
	e.engineLog = logFile
	e.child = cmd
	e.childDone = done
	e.mu.Unlock()
	go func() { done <- cmd.Wait() }()

	deadline := time.Now().Add(25 * time.Second)
	for time.Now().Before(deadline) {
		var status struct {
			MyID string `json:"myID"`
		}
		if callErr := e.Call("GET", "system/status", nil, &status); callErr == nil && status.MyID != "" {
			e.mu.Lock()
			e.engineID = status.MyID
			e.mu.Unlock()
			return e.Reconcile(cfg)
		}
		select {
		case exitErr := <-done:
			e.mu.Lock()
			e.child = nil
			if e.engineLog != nil {
				_ = e.engineLog.Close()
				e.engineLog = nil
			}
			e.mu.Unlock()
			return fmt.Errorf("同步组件提前退出：%v", exitErr)
		case <-time.After(200 * time.Millisecond):
		}
	}
	e.stopLocked()
	return errors.New("同步组件启动超时，请查看 .sync/engine.log")
}

func (e *Engine) initEngineConfig(bin, home, metadata string) error {
	gen := exec.Command(bin, "generate", "--home", home)
	platform.HideProcess(gen)
	if out, err := gen.CombinedOutput(); err != nil {
		return fmt.Errorf("初始化同步组件失败：%s %w", out, err)
	}
	raw, err := os.ReadFile(filepath.Join(home, "config.xml"))
	if err != nil {
		return err
	}
	var seed struct {
		Version int `xml:"version,attr"`
		Devices []struct {
			ID string `xml:"id,attr"`
		} `xml:"device"`
	}
	if err = xml.Unmarshal(raw, &seed); err != nil || len(seed.Devices) == 0 {
		return errors.New("无法初始化同步身份")
	}
	e.meta.Port, err = availablePort()
	if err != nil {
		return err
	}
	e.meta.APIPort, err = availablePort()
	if err != nil {
		return err
	}
	e.meta.Key = config.RandomHex(12) + config.RandomHex(12)
	// Fresh private config only: no default ~/Sync folder and no external discovery.
	initial := fmt.Sprintf(
		`<configuration version="%d"><device id="%s" name="SessionAtlas"><address>dynamic</address></device><gui enabled="true" tls="false"><address>127.0.0.1:%d</address><apikey>%s</apikey></gui><options><listenAddress>tcp://0.0.0.0:%d</listenAddress><globalAnnounceEnabled>false</globalAnnounceEnabled><localAnnounceEnabled>true</localAnnounceEnabled><relaysEnabled>false</relaysEnabled><natEnabled>false</natEnabled><startBrowser>false</startBrowser><urAccepted>-1</urAccepted><urSeen>100</urSeen><crashReportingEnabled>false</crashReportingEnabled></options></configuration>`,
		seed.Version, seed.Devices[0].ID, e.meta.APIPort, e.meta.Key, e.meta.Port,
	)
	if err = os.WriteFile(filepath.Join(home, "config.xml"), []byte(initial), 0600); err != nil {
		return err
	}
	return config.WriteJSONAtomic(metadata, e.meta, 0600)
}

func (e *Engine) Stop() {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	e.stopLocked()
}

func (e *Engine) stopLocked() {
	e.mu.RLock()
	child := e.child
	done := e.childDone
	e.mu.RUnlock()
	if child == nil {
		return
	}
	_ = e.Call("POST", "system/shutdown", nil, nil)
	select {
	case <-done:
	case <-time.After(4 * time.Second):
		_ = child.Process.Kill()
		<-done
	}
	e.mu.Lock()
	e.child = nil
	if e.engineLog != nil {
		_ = e.engineLog.Close()
		e.engineLog = nil
	}
	e.mu.Unlock()
}

func (e *Engine) TriggerScan() error {
	return e.Call("POST", "db/scan", nil, nil)
}

func (e *Engine) AddPeer(deviceID, name string, addresses []string, introducer bool, cfg protocol.Config) error {
	var device map[string]any
	if err := e.Call("GET", "config/defaults/device", nil, &device); err != nil {
		return err
	}
	if deviceID == "" || deviceID == e.engineID {
		return errors.New("不能与本机配对")
	}
	device["deviceID"] = deviceID
	device["name"] = name
	device["addresses"] = append(addresses, "dynamic")
	device["introducer"] = introducer
	device["skipIntroductionRemovals"] = true
	device["autoAcceptFolders"] = false
	if err := e.Call("POST", "config/devices", device, nil); err != nil {
		return err
	}
	return e.Reconcile(cfg)
}

func (e *Engine) LANStatus(cfg protocol.Config, lastError string) *protocol.LANStatus {
	e.mu.RLock()
	running := e.child != nil
	engineID := e.engineID
	e.mu.RUnlock()
	status := &protocol.LANStatus{
		Running:    running,
		DeviceID:   engineID,
		Peers:      []protocol.LANPeer{},
		State:      "waiting",
		Completion: 100,
	}
	if cfg.LastRun != nil {
		status.LastScanAt = cfg.LastRun.FinishedAt
	}
	if lastError != "" {
		status.Error = lastError
		status.State = "error"
	}
	if !status.Running {
		status.State = "error"
		if status.Error == "" {
			status.Error = "同步组件未运行"
		}
		return status
	}
	var devices []struct {
		ID   string `json:"deviceID"`
		Name string `json:"name"`
	}
	var connections struct {
		Connections map[string]struct {
			Connected    bool   `json:"connected"`
			Address      string `json:"address"`
			Type         string `json:"type"`
			InBytesTotal int64  `json:"inBytesTotal"`
		} `json:"connections"`
	}
	var folders []map[string]any
	if err := e.Call("GET", "config/devices", nil, &devices); err != nil {
		status.Error = err.Error()
		status.State = "error"
		return status
	}
	_ = e.Call("GET", "system/connections", nil, &connections)
	_ = e.Call("GET", "config/folders", nil, &folders)
	peerFolders := map[string]int{}
	for _, folder := range folders {
		meta, ok := parseSourceFolder(folder)
		if !ok {
			continue
		}
		peerFolders[meta.DeviceID]++
	}
	online := 0
	for _, device := range devices {
		if device.ID == e.engineID {
			continue
		}
		conn := connections.Connections[device.ID]
		connected := conn.Connected
		peer := protocol.LANPeer{ID: device.ID, Name: device.Name, Connected: connected, Address: conn.Address, InBytes: conn.InBytesTotal, Folders: peerFolders[device.ID]}
		status.Peers = append(status.Peers, peer)
		if connected {
			online++
			var completed struct {
				Completion float64 `json:"completion"`
			}
			if err := e.Call("GET", "db/completion?device="+url.QueryEscape(device.ID), nil, &completed); err == nil {
				status.Peers[len(status.Peers)-1].Completion = completed.Completion
				if completed.Completion < status.Completion {
					status.Completion = completed.Completion
				}
			}
		}
	}
	var local struct {
		Completion float64 `json:"completion"`
	}
	if err := e.Call("GET", "db/completion", nil, &local); err == nil && local.Completion < status.Completion {
		status.Completion = local.Completion
	}
	if status.Error == "" && online > 0 {
		status.State = "idle"
		if status.Completion < 99.999 {
			status.State = "syncing"
		}
	}
	return status
}
