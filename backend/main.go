// SessionAtlas: source records remain read-only; local bodies are never staged.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"sessionatlas/internal/config"
	"sessionatlas/internal/mcp"
	"sessionatlas/internal/protocol"
	"sessionatlas/internal/service"
)

func execute() error {
	defaultConfig, err := config.ResolveConfigPath()
	if err != nil {
		defaultConfig = ""
	}
	configPath := flag.String("config", defaultConfig, "configuration file")
	action := flag.String("action", protocol.ActionDiscover, "service, status, discover, collect, invite, join, set-directory, set-source-enabled, list-sessions, preview-session, rename-device, remove-peer, update-settings, read-logs, get-templates, check-update, set-update-token, export-diagnostics, export-sessions, default-export-dir, mcp-stdio, or shutdown")
	flag.Parse()

	if *configPath == "" {
		return errors.New("configuration path is required")
	}
	if !protocol.IsValidAction(*action) {
		return errors.New("unknown action")
	}
	if *action == protocol.ActionService {
		return service.Run(*configPath)
	}
	if *action == protocol.ActionMCPStdio {
		return mcp.RunStdio(*configPath)
	}

	var input json.RawMessage
	if protocol.ReadsStdinAction(*action) {
		// 2MB matches the daemon /command limit: batch exports can carry up
		// to 5000 long relative paths in one selection.
		b, err := io.ReadAll(io.LimitReader(os.Stdin, 2<<20))
		if err != nil {
			return err
		}
		input = b
	}

	if forwarded, err := service.ForwardAction(*configPath, *action, input, os.Stdout); forwarded {
		return err
	}
	if protocol.IsDaemonOnlyAction(*action) {
		return errors.New("后台同步服务尚未启动，请打开桌面程序后重试")
	}

	result, err := service.RunStandalone(*configPath, *action)
	if err != nil {
		return err
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(result)
}

func main() {
	if err := execute(); err != nil {
		b, _ := json.Marshal(protocol.CLIError{Error: err.Error()})
		fmt.Fprintln(os.Stderr, string(b))
		os.Exit(1)
	}
}
