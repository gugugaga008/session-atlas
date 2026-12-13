package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"sessionatlas/internal/protocol"
)

// ChatMessage represents a single role/content message for multi-protocol dispatch.
type ChatMessage struct {
	Role    string `json:"role"` // system | user | assistant
	Content string `json:"content"`
}

// Client dispatches requests to OpenAI Compatible, Anthropic Messages, or Google Gemini.
type Client struct {
	HTTPClient *http.Client
}

// NewClient creates a Client with a clean transport respecting system proxies.
func NewClient(timeoutSec int) *Client {
	if timeoutSec <= 0 {
		timeoutSec = 90
	}
	return &Client{
		HTTPClient: &http.Client{
			Timeout: time.Duration(timeoutSec) * time.Second,
		},
	}
}

func (c *Client) httpClient(provider protocol.AIProvider) *http.Client {
	if c != nil && c.HTTPClient != nil {
		return c.HTTPClient
	}
	sec := provider.TimeoutSec
	if sec <= 0 {
		sec = 90
	}
	return &http.Client{Timeout: time.Duration(sec) * time.Second}
}

// Complete sends a chat completion request using the provider's configured protocol.
func (c *Client) Complete(
	ctx context.Context,
	provider protocol.AIProvider,
	model string,
	systemPrompt string,
	messages []ChatMessage,
	temperature float64,
) (string, error) {
	if strings.TrimSpace(provider.BaseURL) == "" {
		return "", errors.New("模型源 Base URL 不能为空")
	}
	if strings.TrimSpace(model) == "" {
		model = provider.DefaultModel
	}
	if strings.TrimSpace(model) == "" {
		return "", errors.New("未指定模型 ID")
	}
	switch strings.ToLower(provider.Protocol) {
	case "openai-responses":
		return c.completeOpenAIResponses(ctx, provider, model, systemPrompt, messages, temperature)
	case "anthropic":
		return c.completeAnthropic(ctx, provider, model, systemPrompt, messages, temperature)
	case "gemini":
		return c.completeGemini(ctx, provider, model, systemPrompt, messages, temperature)
	default:
		return c.completeOpenAI(ctx, provider, model, systemPrompt, messages, temperature)
	}
}

func (c *Client) completeOpenAIResponses(
	ctx context.Context,
	provider protocol.AIProvider,
	model string,
	systemPrompt string,
	messages []ChatMessage,
	temperature float64,
) (string, error) {
	inputItems := make([]map[string]any, 0, len(messages))
	for _, m := range messages {
		role := m.Role
		if role != "assistant" && role != "system" && role != "developer" {
			role = "user"
		}
		inputItems = append(inputItems, map[string]any{
			"role":    role,
			"content": m.Content,
		})
	}
	body := map[string]any{
		"model": model,
		"input": inputItems,
	}
	if strings.TrimSpace(systemPrompt) != "" {
		body["instructions"] = systemPrompt
	}
	if temperature >= 0 {
		body["temperature"] = temperature
	}
	raw, _ := json.Marshal(body)
	endpoint := strings.TrimRight(provider.BaseURL, "/") + "/responses"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(provider.APIKey) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(provider.APIKey))
	}
	applyCustomHeaders(req, provider.Headers)

	resp, err := c.httpClient(provider).Do(req)
	if err != nil {
		return "", fmt.Errorf("请求 OpenAI Responses 服务失败: %w", err)
	}
	defer resp.Body.Close()
	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("OpenAI Responses 返回 HTTP %d: %s", resp.StatusCode, truncateErr(string(respBytes)))
	}
	var parsed struct {
		OutputText string `json:"output_text"`
		Output     []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error,omitempty"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return "", fmt.Errorf("解析 OpenAI Responses 响应失败: %w", err)
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", errors.New(parsed.Error.Message)
	}
	if strings.TrimSpace(parsed.OutputText) != "" {
		return strings.TrimSpace(parsed.OutputText), nil
	}
	var parts []string
	for _, out := range parsed.Output {
		for _, item := range out.Content {
			if item.Text != "" {
				parts = append(parts, item.Text)
			}
		}
	}
	if len(parts) == 0 {
		return "", errors.New("OpenAI Responses 未返回文本内容")
	}
	return strings.TrimSpace(strings.Join(parts, "\n")), nil
}

func (c *Client) completeOpenAI(
	ctx context.Context,
	provider protocol.AIProvider,
	model string,
	systemPrompt string,
	messages []ChatMessage,
	temperature float64,
) (string, error) {
	all := make([]ChatMessage, 0, len(messages)+1)
	if strings.TrimSpace(systemPrompt) != "" {
		all = append(all, ChatMessage{Role: "system", Content: systemPrompt})
	}
	all = append(all, messages...)

	body := map[string]any{
		"model":    model,
		"messages": all,
	}
	if temperature >= 0 {
		body["temperature"] = temperature
	}
	raw, _ := json.Marshal(body)
	endpoint := strings.TrimRight(provider.BaseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(provider.APIKey) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(provider.APIKey))
	}
	applyCustomHeaders(req, provider.Headers)

	resp, err := c.httpClient(provider).Do(req)
	if err != nil {
		return "", fmt.Errorf("请求模型服务失败: %w", err)
	}
	defer resp.Body.Close()
	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("模型服务返回 HTTP %d: %s", resp.StatusCode, truncateErr(string(respBytes)))
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error,omitempty"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return "", fmt.Errorf("解析模型响应失败: %w", err)
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", errors.New(parsed.Error.Message)
	}
	if len(parsed.Choices) == 0 {
		return "", errors.New("模型未返回任何内容")
	}
	return strings.TrimSpace(parsed.Choices[0].Message.Content), nil
}

func (c *Client) completeAnthropic(
	ctx context.Context,
	provider protocol.AIProvider,
	model string,
	systemPrompt string,
	messages []ChatMessage,
	temperature float64,
) (string, error) {
	anthroMsgs := make([]map[string]string, 0, len(messages))
	for _, m := range messages {
		role := m.Role
		if role != "assistant" {
			role = "user"
		}
		anthroMsgs = append(anthroMsgs, map[string]string{
			"role":    role,
			"content": m.Content,
		})
	}
	body := map[string]any{
		"model":      model,
		"max_tokens": 4096,
		"messages":   anthroMsgs,
	}
	if strings.TrimSpace(systemPrompt) != "" {
		body["system"] = systemPrompt
	}
	if temperature >= 0 {
		body["temperature"] = temperature
	}
	raw, _ := json.Marshal(body)
	base := strings.TrimRight(provider.BaseURL, "/")
	endpoint := base + "/v1/messages"
	if strings.HasSuffix(base, "/v1") {
		endpoint = base + "/messages"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", "2023-06-01")
	if strings.TrimSpace(provider.APIKey) != "" {
		req.Header.Set("x-api-key", strings.TrimSpace(provider.APIKey))
	}
	applyCustomHeaders(req, provider.Headers)

	resp, err := c.httpClient(provider).Do(req)
	if err != nil {
		return "", fmt.Errorf("请求 Anthropic 服务失败: %w", err)
	}
	defer resp.Body.Close()
	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("Anthropic 返回 HTTP %d: %s", resp.StatusCode, truncateErr(string(respBytes)))
	}
	var parsed struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return "", fmt.Errorf("解析 Anthropic 响应失败: %w", err)
	}
	var parts []string
	for _, block := range parsed.Content {
		if block.Type == "text" && block.Text != "" {
			parts = append(parts, block.Text)
		}
	}
	if len(parts) == 0 {
		return "", errors.New("Anthropic 未返回文本内容")
	}
	return strings.TrimSpace(strings.Join(parts, "\n")), nil
}

func (c *Client) completeGemini(
	ctx context.Context,
	provider protocol.AIProvider,
	model string,
	systemPrompt string,
	messages []ChatMessage,
	temperature float64,
) (string, error) {
	contents := make([]map[string]any, 0, len(messages))
	for _, m := range messages {
		role := "user"
		if m.Role == "assistant" {
			role = "model"
		}
		contents = append(contents, map[string]any{
			"role":  role,
			"parts": []map[string]string{{"text": m.Content}},
		})
	}
	body := map[string]any{
		"contents": contents,
	}
	if strings.TrimSpace(systemPrompt) != "" {
		body["systemInstruction"] = map[string]any{
			"parts": []map[string]string{{"text": systemPrompt}},
		}
	}
	if temperature >= 0 {
		body["generationConfig"] = map[string]any{"temperature": temperature}
	}
	raw, _ := json.Marshal(body)
	base := strings.TrimRight(provider.BaseURL, "/")
	endpoint := fmt.Sprintf("%s/models/%s:generateContent", base, model)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(provider.APIKey) != "" {
		req.Header.Set("x-goog-api-key", strings.TrimSpace(provider.APIKey))
	}
	applyCustomHeaders(req, provider.Headers)

	resp, err := c.httpClient(provider).Do(req)
	if err != nil {
		return "", fmt.Errorf("请求 Gemini 服务失败: %w", err)
	}
	defer resp.Body.Close()
	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("Gemini 返回 HTTP %d: %s", resp.StatusCode, truncateErr(string(respBytes)))
	}
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return "", fmt.Errorf("解析 Gemini 响应失败: %w", err)
	}
	if len(parsed.Candidates) == 0 || len(parsed.Candidates[0].Content.Parts) == 0 {
		return "", errors.New("Gemini 未返回文本内容")
	}
	var parts []string
	for _, p := range parsed.Candidates[0].Content.Parts {
		if p.Text != "" {
			parts = append(parts, p.Text)
		}
	}
	return strings.TrimSpace(strings.Join(parts, "\n")), nil
}

// FetchModels fetches available model IDs for OpenAI, Anthropic, or Gemini providers.
func (c *Client) FetchModels(ctx context.Context, provider protocol.AIProvider) ([]string, error) {
	base := strings.TrimRight(strings.TrimSpace(provider.BaseURL), "/")
	if base == "" {
		return nil, errors.New("Base URL 不能为空")
	}
	proto := strings.ToLower(strings.TrimSpace(provider.Protocol))
	var endpoint string
	switch proto {
	case "anthropic":
		if strings.HasSuffix(base, "/v1") {
			endpoint = base + "/models"
		} else {
			endpoint = base + "/v1/models"
		}
	case "gemini":
		endpoint = base + "/models"
	default: // openai, openai-responses
		endpoint = base + "/models"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	key := strings.TrimSpace(provider.APIKey)
	switch proto {
	case "anthropic":
		req.Header.Set("anthropic-version", "2023-06-01")
		if key != "" {
			req.Header.Set("x-api-key", key)
		}
	case "gemini":
		if key != "" {
			req.Header.Set("x-goog-api-key", key)
		}
	default:
		if key != "" {
			req.Header.Set("Authorization", "Bearer "+key)
		}
	}
	applyCustomHeaders(req, provider.Headers)

	resp, err := c.httpClient(provider).Do(req)
	if err != nil {
		return nil, fmt.Errorf("获取模型列表失败: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("获取模型列表返回 HTTP %d: %s", resp.StatusCode, truncateErr(string(body)))
	}

	if proto == "gemini" {
		var gemList struct {
			Models []struct {
				Name string `json:"name"`
			} `json:"models"`
		}
		if err := json.Unmarshal(body, &gemList); err != nil {
			return nil, fmt.Errorf("解析 Gemini 模型列表失败: %w", err)
		}
		models := make([]string, 0, len(gemList.Models))
		for _, item := range gemList.Models {
			id := strings.TrimPrefix(strings.TrimSpace(item.Name), "models/")
			if id != "" {
				models = append(models, id)
			}
		}
		return models, nil
	}

	var list struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &list); err != nil {
		return nil, fmt.Errorf("解析模型列表失败: %w", err)
	}
	models := make([]string, 0, len(list.Data))
	for _, item := range list.Data {
		if id := strings.TrimSpace(item.ID); id != "" {
			models = append(models, id)
		}
	}
	return models, nil
}

// TestProvider verifies connectivity and optionally fetches available models.
func (c *Client) TestProvider(ctx context.Context, provider protocol.AIProvider) protocol.AIProviderTestResult {
	return c.TestProviderRequest(ctx, protocol.AIProviderTestRequest{Provider: provider})
}

// TestProviderRequest handles connectivity testing, model fetching, protocol
// auto-detection, and per-model probing.
func (c *Client) TestProviderRequest(ctx context.Context, req protocol.AIProviderTestRequest) protocol.AIProviderTestResult {
	start := time.Now()
	provider := req.Provider
	res := protocol.AIProviderTestResult{ProviderID: provider.ID}
	if strings.TrimSpace(provider.BaseURL) == "" {
		res.Message = "Base URL 不能为空"
		return res
	}

	switch strings.ToLower(strings.TrimSpace(req.Mode)) {
	case "fetch_models":
		models, err := c.FetchModels(ctx, provider)
		res.LatencyMS = time.Since(start).Milliseconds()
		if err != nil {
			res.OK = false
			res.Message = err.Error()
			return res
		}
		res.OK = true
		res.Models = models
		res.Message = fmt.Sprintf("获取到 %d 个模型", len(models))
		return res

	case "detect_protocol":
		return c.detectProtocol(ctx, provider, strings.TrimSpace(req.ProbeModel), start)

	case "probe_models":
		return c.probeModels(ctx, provider, strings.TrimSpace(req.ProbeModel), start)
	}

	// Default "test" mode: try FetchModels for OpenAI-compatible & Responses first.
	proto := strings.ToLower(strings.TrimSpace(provider.Protocol))
	if proto == "" || proto == "openai" || proto == "openai-responses" {
		if models, err := c.FetchModels(ctx, provider); err == nil {
			res.OK = true
			res.LatencyMS = time.Since(start).Milliseconds()
			res.Models = models
			res.Message = fmt.Sprintf("连接成功（发现 %d 个模型）", len(models))
			return res
		}
	}

	// Fallback: send a tiny "ping" completion to verify credentials + model.
	model := strings.TrimSpace(req.ProbeModel)
	if model == "" {
		model = provider.DefaultModel
	}
	if model == "" && len(provider.Models) > 0 {
		model = provider.Models[0]
	}
	reply, err := c.Complete(ctx, provider, model, "", []ChatMessage{{Role: "user", Content: "Reply with OK"}}, 0)
	res.LatencyMS = time.Since(start).Milliseconds()
	if err != nil {
		res.OK = false
		res.Message = err.Error()
		return res
	}
	res.OK = true
	res.Message = fmt.Sprintf("连接成功（%s）", truncateErr(reply))
	return res
}

func (c *Client) detectProtocol(
	ctx context.Context,
	provider protocol.AIProvider,
	probeModel string,
	start time.Time,
) protocol.AIProviderTestResult {
	res := protocol.AIProviderTestResult{ProviderID: provider.ID}
	model := probeModel
	if model == "" {
		model = provider.DefaultModel
	}
	if model == "" && len(provider.Models) > 0 {
		model = provider.Models[0]
	}

	candidates := []string{"openai", "openai-responses", "anthropic", "gemini"}
	if cur := strings.ToLower(strings.TrimSpace(provider.Protocol)); cur != "" {
		reordered := []string{cur}
		for _, p := range candidates {
			if p != cur {
				reordered = append(reordered, p)
			}
		}
		candidates = reordered
	}

	var lastErr string
	for _, proto := range candidates {
		cand := provider
		cand.Protocol = proto
		testModel := model
		if testModel == "" {
			if models, err := c.FetchModels(ctx, cand); err == nil && len(models) > 0 {
				res.OK = true
				res.DetectedProtocol = proto
				res.Models = models
				res.LatencyMS = time.Since(start).Milliseconds()
				res.Message = fmt.Sprintf("已检测到协议：%s（发现 %d 个模型）", proto, len(models))
				return res
			}
			continue
		}
		if _, err := c.Complete(ctx, cand, testModel, "", []ChatMessage{{Role: "user", Content: "Reply with OK"}}, 0); err == nil {
			res.OK = true
			res.DetectedProtocol = proto
			res.LatencyMS = time.Since(start).Milliseconds()
			res.Message = fmt.Sprintf("已检测到协议：%s（模型 %s 可用）", proto, testModel)
			return res
		} else {
			lastErr = err.Error()
		}
	}

	res.OK = false
	res.LatencyMS = time.Since(start).Milliseconds()
	if lastErr != "" {
		res.Message = "未能自动识别协议：" + lastErr
	} else {
		res.Message = "未能自动识别协议，请填写试用模型或检查 Base URL 与 API 密钥"
	}
	return res
}

func (c *Client) probeModels(
	ctx context.Context,
	provider protocol.AIProvider,
	probeModel string,
	start time.Time,
) protocol.AIProviderTestResult {
	res := protocol.AIProviderTestResult{ProviderID: provider.ID}
	var models []string
	seen := map[string]bool{}
	add := func(m string) {
		m = strings.TrimSpace(m)
		if m != "" && !seen[m] {
			seen[m] = true
			models = append(models, m)
		}
	}
	if probeModel != "" {
		add(probeModel)
	} else {
		for _, m := range provider.Models {
			add(m)
		}
		if len(models) == 0 {
			add(provider.DefaultModel)
		}
	}
	if len(models) == 0 {
		res.OK = false
		res.Message = "请先填写模型列表或试用模型"
		return res
	}
	if len(models) > 12 {
		models = models[:12]
	}

	passed := 0
	results := make([]protocol.AIModelProbeResult, 0, len(models))
	for _, m := range models {
		t0 := time.Now()
		reply, err := c.Complete(ctx, provider, m, "", []ChatMessage{{Role: "user", Content: "Reply with OK"}}, 0)
		ms := time.Since(t0).Milliseconds()
		if err != nil {
			results = append(results, protocol.AIModelProbeResult{
				Model:     m,
				OK:        false,
				LatencyMS: ms,
				Message:   truncateErr(err.Error()),
			})
		} else {
			passed++
			results = append(results, protocol.AIModelProbeResult{
				Model:     m,
				OK:        true,
				LatencyMS: ms,
				Message:   truncateErr(reply),
			})
		}
	}
	res.LatencyMS = time.Since(start).Milliseconds()
	res.ModelResults = results
	res.OK = passed > 0
	res.Message = fmt.Sprintf("检测完成：%d / %d 个模型可用", passed, len(models))
	return res
}

func applyCustomHeaders(req *http.Request, headers map[string]string) {
	for k, v := range headers {
		k = strings.TrimSpace(k)
		if k == "" || strings.EqualFold(k, "Host") {
			continue
		}
		req.Header.Set(k, v)
	}
}

func truncateErr(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 220 {
		return s[:220] + "…"
	}
	return s
}
