package syncthing

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"

	"sessionatlas/internal/config"
	"sessionatlas/internal/indexer"
	"sessionatlas/internal/protocol"
)

const (
	legacyFolderPrefix = "session-atlas-legacy-"
	directFolderPrefix = "session-atlas-source-v2-"
	aiMetaFolderID     = "session-atlas-ai-meta-v1"
)

type sourceDescriptor struct {
	Version     int    `json:"version"`
	DeviceID    string `json:"device_id"`
	DeviceLabel string `json:"device_label"`
	SourceID    string `json:"source_id"`
	Agent       string `json:"agent"`
}

// retireStagedEngineFolders only edits this application's private engine config.
// It runs before the engine starts, so old staged paths are never scanned as deletions.
func retireStagedEngineFolders(configPath string) error {
	raw, err := os.ReadFile(configPath)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	var output bytes.Buffer
	encoder := xml.NewEncoder(&output)
	changed := false
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Local == "folder" {
			legacy := false
			for _, attr := range start.Attr {
				if attr.Name.Local == "id" && strings.HasPrefix(attr.Value, legacyFolderPrefix) {
					legacy = true
				}
			}
			if legacy {
				if err = decoder.Skip(); err != nil {
					return err
				}
				changed = true
				continue
			}
		}
		if err = encoder.EncodeToken(token); err != nil {
			return err
		}
	}
	if !changed {
		return nil
	}
	if err = encoder.Flush(); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(configPath), ".config-*")
	if err != nil {
		return err
	}
	temp := file.Name()
	defer os.Remove(temp)
	_, err = file.Write(output.Bytes())
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return config.RenameWithRetry(temp, configPath)
}

func directFolderID(device, source string) string {
	return directFolderPrefix +
		base64.RawURLEncoding.EncodeToString([]byte(device)) +
		"." +
		base64.RawURLEncoding.EncodeToString([]byte(source))
}

func parseSourceFolder(folder map[string]any) (sourceDescriptor, bool) {
	id, _ := folder["id"].(string)
	if !strings.HasPrefix(id, directFolderPrefix) {
		return sourceDescriptor{}, false
	}
	parts := strings.Split(strings.TrimPrefix(id, directFolderPrefix), ".")
	if len(parts) != 2 {
		return sourceDescriptor{}, false
	}
	dev, e1 := base64.RawURLEncoding.DecodeString(parts[0])
	source, e2 := base64.RawURLEncoding.DecodeString(parts[1])
	if e1 != nil || e2 != nil || !config.ValidID(string(dev)) || !config.ValidID(string(source)) {
		return sourceDescriptor{}, false
	}
	label, _ := folder["label"].(string)
	var meta sourceDescriptor
	if json.Unmarshal([]byte(label), &meta) != nil || meta.Version != 2 || meta.DeviceID != string(dev) || meta.SourceID != string(source) || meta.Agent == "" {
		return sourceDescriptor{}, false
	}
	return meta, true
}

func memberIDs(raw any) []string {
	b, _ := json.Marshal(raw)
	var rows []struct {
		ID string `json:"deviceID"`
	}
	_ = json.Unmarshal(b, &rows)
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	sort.Strings(ids)
	return ids
}

func (e *Engine) applySourceFolder(current map[string]any, meta sourceDescriptor, directory, kind string, paused bool, members []map[string]any) error {
	id := directFolderID(meta.DeviceID, meta.SourceID)
	label, _ := json.Marshal(meta)
	marker := ".stfolder"
	if kind == "sendonly" {
		marker = "."
	}
	wanted := map[string]any{
		"id": id, "label": string(label), "path": directory, "type": kind, "paused": paused,
		"markerName": marker, "autoNormalize": false, "ignorePerms": true,
		"ignoreDelete": true, "devices": members, "fsWatcherEnabled": true,
		"fsWatcherDelayS": float64(1), "rescanIntervalS": float64(3600), "maxConflicts": 0,
		"syncOwnership": false, "sendOwnership": false, "syncXattrs": false, "sendXattrs": false,
	}
	if current != nil {
		same := true
		for _, key := range []string{"label", "path", "type", "paused", "markerName", "autoNormalize", "ignorePerms", "ignoreDelete", "syncOwnership", "sendOwnership", "syncXattrs", "sendXattrs", "fsWatcherEnabled", "fsWatcherDelayS", "rescanIntervalS"} {
			if !reflect.DeepEqual(current[key], wanted[key]) {
				same = false
				break
			}
		}
		if same && reflect.DeepEqual(memberIDs(current["devices"]), memberIDs(members)) {
			return nil
		}
		return e.Call("PATCH", "config/folders/"+id, wanted, nil)
	}
	var template map[string]any
	if err := e.Call("GET", "config/defaults/folder", nil, &template); err != nil {
		return err
	}
	for k, v := range wanted {
		template[k] = v
	}
	template["versioning"] = map[string]any{"type": "", "params": map[string]string{}}
	return e.Call("POST", "config/folders", template, nil)
}

func (e *Engine) Reconcile(cfg protocol.Config) error {
	var devices []map[string]any
	var folders []map[string]any
	if err := e.Call("GET", "config/devices", nil, &devices); err != nil {
		return err
	}
	if err := e.Call("GET", "config/folders", nil, &folders); err != nil {
		return err
	}
	members := []map[string]any{}
	known := map[string]bool{}
	for _, device := range devices {
		id, _ := device["deviceID"].(string)
		if id == "" {
			continue
		}
		members = append(members, map[string]any{"deviceID": id})
		known[id] = true
		if accept, _ := device["autoAcceptFolders"].(bool); accept {
			if err := e.Call("PATCH", "config/devices/"+id, map[string]any{"autoAcceptFolders": false}, nil); err != nil {
				return err
			}
		}
	}
	// Reconciliation runs every metadata interval. Only change defaults when
	// needed: unconditional PATCH/PUT calls cause engine config writes/reloads.
	var defaults map[string]any
	if err := e.Call("GET", "config/defaults/device", nil, &defaults); err != nil {
		return err
	}
	if defaults["autoAcceptFolders"] != false || defaults["skipIntroductionRemovals"] != true {
		if err := e.Call("PATCH", "config/defaults/device", map[string]any{"autoAcceptFolders": false, "skipIntroductionRemovals": true}, nil); err != nil {
			return err
		}
	}
	// We explicitly map incoming source roots; never let a remote label choose a path.
	var ignores struct {
		Lines []string `json:"lines"`
	}
	if err := e.Call("GET", "config/defaults/ignores", nil, &ignores); err != nil {
		return err
	}
	if len(ignores.Lines) != 0 {
		if err := e.Call("PUT", "config/defaults/ignores", map[string]any{"lines": []string{}}, nil); err != nil {
			return err
		}
	}
	current := map[string]map[string]any{}
	var currentAIMeta map[string]any
	for _, folder := range folders {
		id, _ := folder["id"].(string)
		if strings.HasPrefix(id, legacyFolderPrefix) {
			// Retire v1 staged folders. This only removes engine configuration, not data.
			if err := e.Call("DELETE", "config/folders/"+id, nil, nil); err != nil {
				return err
			}
			continue
		}
		if id == aiMetaFolderID {
			currentAIMeta = folder
			continue
		}
		if _, ok := parseSourceFolder(folder); ok {
			current[id] = folder
		}
	}
	configured := map[string]bool{}
	for _, source := range indexer.ManagedLocalSources(cfg) {
		meta := sourceDescriptor{Version: 2, DeviceID: cfg.DeviceID, DeviceLabel: cfg.DeviceLabel, SourceID: source.ID, Agent: source.Agent}
		id := directFolderID(meta.DeviceID, meta.SourceID)
		info, err := os.Lstat(source.Path)
		exists := err == nil && info.IsDir() && info.Mode()&os.ModeSymlink == 0
		if !exists || !source.IsEnabled() {
			// Never create folders for missing or disabled sources; existing ones
			// are paused in place so no local or remote data is ever deleted.
			if prior := current[id]; prior != nil {
				if paused, _ := prior["paused"].(bool); !paused {
					if err := e.Call("PATCH", "config/folders/"+id, map[string]any{"paused": true}, nil); err != nil {
						return err
					}
					prior["paused"] = true
				}
			}
			if !exists {
				continue // Never create a missing Agent source directory.
			}
			continue
		}
		configured[id] = true
		// Direct source registration: source must already exist; marker '.' already exists.
		if err := e.applySourceFolder(current[id], meta, source.Path, "sendonly", false, members); err != nil {
			return fmt.Errorf("只读来源 %s：%w", source.ID, err)
		}
	}
	for id, folder := range current {
		meta, _ := parseSourceFolder(folder)
		if meta.DeviceID == cfg.DeviceID {
			if !configured[id] && folder["paused"] != true {
				if err := e.Call("PATCH", "config/folders/"+id, map[string]any{"paused": true}, nil); err != nil {
					return err
				}
			}
			continue
		}
		dest := filepath.Join(cfg.ArchiveRoot, "latest", meta.DeviceID, meta.SourceID)
		if err := os.MkdirAll(dest, 0755); err != nil {
			return err
		}
		if err := e.applySourceFolder(folder, meta, dest, "receiveonly", false, members); err != nil {
			return err
		}
	}
	var pending map[string]struct {
		OfferedBy map[string]struct {
			Label string `json:"label"`
		} `json:"offeredBy"`
	}
	if err := e.Call("GET", "cluster/pending/folders", nil, &pending); err != nil {
		return err
	}
	for id, offered := range pending {
		if current[id] != nil {
			continue
		}
		for peer, offer := range offered.OfferedBy {
			if !known[peer] {
				continue
			}
			meta, ok := parseSourceFolder(map[string]any{"id": id, "label": offer.Label})
			if !ok || meta.DeviceID == cfg.DeviceID {
				continue
			}
			dest := filepath.Join(cfg.ArchiveRoot, "latest", meta.DeviceID, meta.SourceID)
			if err := os.MkdirAll(dest, 0755); err != nil {
				return err
			}
			if err := e.applySourceFolder(nil, meta, dest, "receiveonly", false, members); err != nil {
				return err
			}
			break
		}
	}
	// Register dedicated sendreceive folder for <ArchiveRoot>/ai-meta/ (strictly
	// isolated from original Agent source directories; never contains API keys).
	if strings.TrimSpace(cfg.ArchiveRoot) != "" {
		aiMetaDir := filepath.Join(cfg.ArchiveRoot, "ai-meta")
		if err := os.MkdirAll(aiMetaDir, 0755); err == nil {
			_ = e.applyAIMetaFolder(currentAIMeta, aiMetaDir, members, cfg.Preferences)
		}
	}
	return nil
}

func aiMetaVersioningConfig(prefs protocol.Preferences) map[string]any {
	prefs = protocol.SanitizePreferences(prefs)
	if !prefs.AIMetaVersioningEnabled {
		return map[string]any{"type": "", "params": map[string]string{}}
	}
	return map[string]any{
		"type": "simple",
		"params": map[string]string{
			"keep":         fmt.Sprintf("%d", prefs.AIMetaVersioningKeep),
			"cleanoutDays": fmt.Sprintf("%d", prefs.AIMetaVersioningMaxAgeDays),
		},
	}
}

func versioningEqual(raw any, wanted map[string]any) bool {
	b1, err1 := json.Marshal(raw)
	b2, err2 := json.Marshal(wanted)
	if err1 != nil || err2 != nil {
		return false
	}
	var m1, m2 struct {
		Type   string            `json:"type"`
		Params map[string]string `json:"params"`
	}
	if json.Unmarshal(b1, &m1) != nil || json.Unmarshal(b2, &m2) != nil {
		return false
	}
	if m1.Type != m2.Type {
		return false
	}
	if m1.Type == "" {
		return true
	}
	return m1.Params["keep"] == m2.Params["keep"] && m1.Params["cleanoutDays"] == m2.Params["cleanoutDays"]
}

func (e *Engine) applyAIMetaFolder(current map[string]any, directory string, members []map[string]any, prefs protocol.Preferences) error {
	versioning := aiMetaVersioningConfig(prefs)
	wanted := map[string]any{
		"id": aiMetaFolderID, "label": "SessionAtlas AI Metadata", "path": directory,
		"type": "sendreceive", "paused": false, "markerName": ".stfolder",
		"autoNormalize": false, "ignorePerms": true, "ignoreDelete": true,
		"devices": members, "fsWatcherEnabled": true, "fsWatcherDelayS": float64(2),
		"rescanIntervalS": float64(3600), "maxConflicts": 0,
		"syncOwnership": false, "sendOwnership": false, "syncXattrs": false, "sendXattrs": false,
		"versioning": versioning,
	}
	if current != nil {
		same := true
		for _, key := range []string{"label", "path", "type", "paused", "markerName", "ignoreDelete", "fsWatcherEnabled", "fsWatcherDelayS", "rescanIntervalS"} {
			if !reflect.DeepEqual(current[key], wanted[key]) {
				same = false
				break
			}
		}
		if same && versioningEqual(current["versioning"], versioning) && reflect.DeepEqual(memberIDs(current["devices"]), memberIDs(members)) {
			return nil
		}
		return e.Call("PATCH", "config/folders/"+aiMetaFolderID, wanted, nil)
	}
	var template map[string]any
	if err := e.Call("GET", "config/defaults/folder", nil, &template); err != nil {
		return err
	}
	for k, v := range wanted {
		template[k] = v
	}
	return e.Call("POST", "config/folders", template, nil)
}

// RemovePeer unbinds a paired device: its device entry and receive-only
// folders are removed from the engine configuration only. Files already
// received under latest/<device_id>/ are never deleted from disk.
func (e *Engine) RemovePeer(deviceID string, cfg protocol.Config) error {
	if deviceID == "" || deviceID == e.engineID {
		return errors.New("不能移除本机设备")
	}
	var folders []map[string]any
	if err := e.Call("GET", "config/folders", nil, &folders); err != nil {
		return err
	}
	for _, folder := range folders {
		meta, ok := parseSourceFolder(folder)
		if !ok || !strings.EqualFold(meta.DeviceID, deviceID) {
			continue
		}
		id, _ := folder["id"].(string)
		if id == "" {
			continue
		}
		// Removes engine folder config only; latest/<device>/<source> data stays.
		if err := e.Call("DELETE", "config/folders/"+id, nil, nil); err != nil {
			return err
		}
	}
	if err := e.Call("DELETE", "config/devices/"+deviceID, nil, nil); err != nil {
		return err
	}
	return e.Reconcile(cfg)
}

func (e *Engine) RemoteIndexSources(cfg protocol.Config) ([]protocol.IndexSource, error) {
	var folders []map[string]any
	if err := e.Call("GET", "config/folders", nil, &folders); err != nil {
		return nil, err
	}
	sources := []protocol.IndexSource{}
	for _, folder := range folders {
		meta, ok := parseSourceFolder(folder)
		if !ok || meta.DeviceID == cfg.DeviceID {
			continue
		}
		expected := filepath.Join(cfg.ArchiveRoot, "latest", meta.DeviceID, meta.SourceID)
		actual, _ := folder["path"].(string)
		if !strings.EqualFold(filepath.Clean(actual), filepath.Clean(expected)) {
			return nil, errors.New("远端索引路径与设备来源不一致")
		}
		sources = append(sources, protocol.IndexSource{
			DeviceID: meta.DeviceID, DeviceLabel: meta.DeviceLabel,
			SourceID: meta.SourceID, Agent: meta.Agent, Path: expected, Local: false,
		})
	}
	return sources, nil
}
