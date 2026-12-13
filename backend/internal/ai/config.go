package ai

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

const aiConfigFileName = "ai-config.json"

// DefaultProviders returns built-in ready-to-configure model providers.
func DefaultProviders() []protocol.AIProvider {
	return []protocol.AIProvider{
		{
			ID:           "deepseek",
			Name:         "DeepSeek",
			Protocol:     "openai",
			BaseURL:      "https://api.deepseek.com/v1",
			Models:       []string{"deepseek-chat", "deepseek-reasoner"},
			DefaultModel: "deepseek-chat",
			TimeoutSec:   90,
			Preset:       true,
			Enabled:      true,
		},
		{
			ID:           "openai",
			Name:         "OpenAI",
			Protocol:     "openai",
			BaseURL:      "https://api.openai.com/v1",
			Models:       []string{"gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o3-mini"},
			DefaultModel: "gpt-4o-mini",
			TimeoutSec:   90,
			Preset:       true,
			Enabled:      true,
		},
		{
			ID:           "anthropic",
			Name:         "Anthropic (Claude)",
			Protocol:     "anthropic",
			BaseURL:      "https://api.anthropic.com",
			Models:       []string{"claude-sonnet-4-20250514", "claude-3-5-haiku-latest"},
			DefaultModel: "claude-sonnet-4-20250514",
			TimeoutSec:   90,
			Preset:       true,
			Enabled:      true,
		},
		{
			ID:           "gemini",
			Name:         "Google Gemini",
			Protocol:     "gemini",
			BaseURL:      "https://generativelanguage.googleapis.com/v1beta",
			Models:       []string{"gemini-2.5-flash", "gemini-2.5-pro"},
			DefaultModel: "gemini-2.5-flash",
			TimeoutSec:   90,
			Preset:       true,
			Enabled:      true,
		},
		{
			ID:           "ollama",
			Name:         "Ollama / llama.cpp (本地)",
			Protocol:     "openai",
			BaseURL:      "http://localhost:11434/v1",
			Models:       []string{"qwen2.5:7b", "llama3.2"},
			DefaultModel: "qwen2.5:7b",
			TimeoutSec:   120,
			IsLocal:      true,
			Preset:       true,
			Enabled:      true,
		},
	}
}

// DefaultConfig returns the initial local AI configuration.
func DefaultConfig() protocol.AIConfig {
	return protocol.AIConfig{
		Providers: DefaultProviders(),
		Routes: map[string]protocol.AIRoute{
			"default": {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.3},
			"title":   {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.2},
			"summary": {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.3},
			"chat":    {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.4},
			"handoff": {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.2},
			"cards":   {ProviderID: "deepseek", Model: "deepseek-chat", Temperature: 0.2},
		},
		Redaction: protocol.RedactionConfig{
			Enabled:          true,
			SkipForLocal:     false,
			MaskUsernamePath: true,
			CustomRules:      []protocol.RedactionRule{},
		},
		TitlePolicy: protocol.TitlePolicyConfig{
			MinTurns:         3,
			MinChars:         200,
			TriggerMode:      "manual",
			IdleMinutes:      10,
			AutoRerunEnabled: false,
			RerunTurnDelta:   10,
		},
		SyncPolicy: protocol.AISyncConfig{
			SyncTitles:    true,
			SyncSummaries: true,
			SyncCards:     true,
			SyncTemplates: false,
			SyncDigests:   true,
		},
		CardsPolicy: protocol.CardsPolicyConfig{
			AutoExtractEnabled:     false,
			AutoExtractMinSessions: 5,
		},
		DigestPolicy: protocol.DigestPolicyConfig{
			AutoDailyEnabled:  false,
			DailyTime:         "21:00",
			AutoWeeklyEnabled: false,
			WeeklyDay:         0,
			WeeklyTime:        "21:00",
			MinTurns:          2,
			Compact:           true,
		},
	}
}

// SanitizeConfig ensures all required maps, slices, and ranges are valid.
func SanitizeConfig(c protocol.AIConfig) protocol.AIConfig {
	def := DefaultConfig()
	if len(c.Providers) == 0 {
		c.Providers = def.Providers
	}
	for i := range c.Providers {
		p := &c.Providers[i]
		p.ID = strings.TrimSpace(p.ID)
		p.Name = strings.TrimSpace(p.Name)
		p.BaseURL = strings.TrimRight(strings.TrimSpace(p.BaseURL), "/")
		switch strings.ToLower(strings.TrimSpace(p.Protocol)) {
		case "openai", "openai-responses", "anthropic", "gemini":
			p.Protocol = strings.ToLower(strings.TrimSpace(p.Protocol))
		default:
			p.Protocol = "openai"
		}
		p.Icon = strings.TrimSpace(p.Icon)
		if p.TimeoutSec <= 0 || p.TimeoutSec > 600 {
			p.TimeoutSec = 90
		}
		if p.DefaultModel == "" && len(p.Models) > 0 {
			p.DefaultModel = p.Models[0]
		}
	}
	if c.Routes == nil {
		c.Routes = def.Routes
	} else {
		for k, v := range def.Routes {
			if _, ok := c.Routes[k]; !ok {
				c.Routes[k] = v
			}
		}
	}
	if c.Redaction.CustomRules == nil {
		c.Redaction.CustomRules = []protocol.RedactionRule{}
	}
	if c.TitlePolicy.MinTurns < 1 {
		c.TitlePolicy.MinTurns = 3
	}
	if c.TitlePolicy.MinChars < 0 {
		c.TitlePolicy.MinChars = 0
	}
	if c.TitlePolicy.IdleMinutes < 1 {
		c.TitlePolicy.IdleMinutes = 10
	}
	if c.TitlePolicy.RerunTurnDelta < 2 {
		c.TitlePolicy.RerunTurnDelta = 10
	}
	switch c.TitlePolicy.TriggerMode {
	case "idle_auto", "fix_poor", "manual":
	default:
		c.TitlePolicy.TriggerMode = "manual"
	}
	if c.CardsPolicy.AutoExtractMinSessions < 1 {
		c.CardsPolicy.AutoExtractMinSessions = 5
	}
	if strings.TrimSpace(c.DigestPolicy.DailyTime) == "" {
		c.DigestPolicy.DailyTime = "21:00"
	}
	if strings.TrimSpace(c.DigestPolicy.WeeklyTime) == "" {
		c.DigestPolicy.WeeklyTime = "21:00"
	}
	if c.DigestPolicy.WeeklyDay < 0 || c.DigestPolicy.WeeklyDay > 6 {
		c.DigestPolicy.WeeklyDay = 0
	}
	if c.DigestPolicy.MinTurns < 1 {
		c.DigestPolicy.MinTurns = 2
	}
	return c
}

// ConfigPath returns the local-only AI config path inside .sync/.
func ConfigPath(stateDir string) string {
	return filepath.Join(stateDir, aiConfigFileName)
}

// LoadConfig loads local AI config from .sync/ai-config.json.
func LoadConfig(stateDir string) (protocol.AIConfig, error) {
	path := ConfigPath(stateDir)
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return DefaultConfig(), nil
		}
		return DefaultConfig(), err
	}
	c := DefaultConfig()
	if err := json.Unmarshal(b, &c); err != nil {
		return DefaultConfig(), err
	}
	return SanitizeConfig(c), nil
}

// SaveConfig atomically saves local AI config with 0600 permissions.
func SaveConfig(stateDir string, c protocol.AIConfig) error {
	if err := os.MkdirAll(stateDir, 0700); err != nil {
		return err
	}
	c = SanitizeConfig(c)
	if existing, err := LoadConfig(stateDir); err == nil {
		oldKeys := map[string]string{}
		for _, p := range existing.Providers {
			oldKeys[p.ID] = p.APIKey
		}
		for i := range c.Providers {
			if c.Providers[i].APIKey == "__KEEP__" {
				c.Providers[i].APIKey = oldKeys[c.Providers[i].ID]
			}
		}
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return config.WriteFileAtomic(ConfigPath(stateDir), append(b, '\n'), 0600)
}

// ResolveRoute finds the effective provider and route for a scenario.
func ResolveRoute(c protocol.AIConfig, scenario string) (protocol.AIProvider, protocol.AIRoute, error) {
	route, ok := c.Routes[scenario]
	if !ok || route.ProviderID == "" {
		route = c.Routes["default"]
	}
	var provider *protocol.AIProvider
	for i := range c.Providers {
		if c.Providers[i].ID == route.ProviderID {
			provider = &c.Providers[i]
			break
		}
	}
	if provider == nil {
		for i := range c.Providers {
			if c.Providers[i].Enabled && (c.Providers[i].IsLocal || strings.TrimSpace(c.Providers[i].APIKey) != "") {
				provider = &c.Providers[i]
				break
			}
		}
	}
	if provider == nil {
		return protocol.AIProvider{}, route, errors.New("尚未配置可用的 AI 模型源，请前往「设置 → AI 模型」添加并测试模型源")
	}
	if !provider.IsLocal && strings.TrimSpace(provider.APIKey) == "" {
		return protocol.AIProvider{}, route, errors.New("当前所选模型源「" + provider.Name + "」尚未填写 API Key，请在「设置 → AI 模型」中配置")
	}
	if strings.TrimSpace(route.Model) == "" {
		route.Model = provider.DefaultModel
	}
	if strings.TrimSpace(route.Model) == "" && len(provider.Models) > 0 {
		route.Model = provider.Models[0]
	}
	if strings.TrimSpace(route.Model) == "" {
		return protocol.AIProvider{}, route, errors.New("当前模型源未指定模型 ID")
	}
	return *provider, route, nil
}
