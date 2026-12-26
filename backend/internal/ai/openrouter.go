package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

const openRouterBaseURL = "https://openrouter.ai/api/v1"

type OpenRouterProvider struct {
	apiKey       string
	defaultModel string

	mu          sync.RWMutex
	modelsCache []ModelInfo
	modelsAt    time.Time
}

func NewOpenRouterProvider(apiKey, defaultModel string) *OpenRouterProvider {
	if strings.TrimSpace(defaultModel) == "" {
		defaultModel = "meta-llama/llama-3.3-70b-instruct:free"
	}
	return &OpenRouterProvider{
		apiKey:       strings.TrimSpace(apiKey),
		defaultModel: strings.TrimSpace(defaultModel),
	}
}

func (o *OpenRouterProvider) IsConfigured() bool {
	return o.apiKey != "" && o.apiKey != "your_openrouter_api_key_here"
}

func (o *OpenRouterProvider) DefaultModel() string {
	return o.defaultModel
}

func (o *OpenRouterProvider) DefaultTTSModel() string {
	return "gemini-4-live"
}

func (o *OpenRouterProvider) ValidateConnection(ctx context.Context) error {
	if !o.IsConfigured() {
		return errors.New("OPENROUTER_API_KEY is not configured. Add your key in Settings.")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, openRouterBaseURL+"/key", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+o.apiKey)
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("OpenRouter returned status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func (o *OpenRouterProvider) GenerateResponse(ctx context.Context, req GenerateRequest) (*GenerateResponse, error) {
	if !o.IsConfigured() {
		return nil, errors.New("OPENROUTER_API_KEY is not configured. Add your key in Settings or Render.")
	}

	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = o.defaultModel
	}

	type orMsg struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	var messages []orMsg
	if sys := strings.TrimSpace(req.SystemInstructions); sys != "" {
		messages = append(messages, orMsg{Role: "system", Content: sys})
	}
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "model" || m.Role == "assistant" {
			role = "assistant"
		}
		messages = append(messages, orMsg{Role: role, Content: m.Content})
	}

	payload := map[string]any{
		"model":    model,
		"messages": messages,
	}
	if req.Temperature >= 0 {
		payload["temperature"] = req.Temperature
	}
	if req.MaxOutputTokens > 0 {
		payload["max_tokens"] = req.MaxOutputTokens
	}

	data, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, openRouterBaseURL+"/chat/completions", bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Authorization", "Bearer "+o.apiKey)
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("HTTP-Referer", "https://ai-arena.vercel.app")
	httpReq.Header.Set("X-Title", "AI ARENA")

	start := time.Now()
	client := &http.Client{Timeout: 90 * time.Second}
	resp, err := client.Do(httpReq)
	latency := int(time.Since(start).Milliseconds())
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}

	if resp.StatusCode != http.StatusOK {
		var errPayload struct {
			Error struct {
				Message string `json:"message"`
				Code    any    `json:"code"`
			} `json:"error"`
		}
		if json.Unmarshal(respBytes, &errPayload) == nil && errPayload.Error.Message != "" {
			if resp.StatusCode == http.StatusTooManyRequests {
				return nil, fmt.Errorf("429 rate limit exceeded on OpenRouter (%s): %s", model, errPayload.Error.Message)
			}
			return nil, fmt.Errorf("OpenRouter error %d (%s): %s", resp.StatusCode, model, errPayload.Error.Message)
		}
		return nil, fmt.Errorf("OpenRouter error %d: %s", resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}

	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(respBytes, &parsed); err != nil {
		return nil, fmt.Errorf("decode OpenRouter response: %w", err)
	}
	if len(parsed.Choices) == 0 || strings.TrimSpace(parsed.Choices[0].Message.Content) == "" {
		return nil, fmt.Errorf("empty response from OpenRouter model %s", model)
	}

	usedModel := model
	if parsed.Model != "" {
		usedModel = parsed.Model
	}

	return &GenerateResponse{
		Content:      strings.TrimSpace(parsed.Choices[0].Message.Content),
		InputTokens:  parsed.Usage.PromptTokens,
		OutputTokens: parsed.Usage.CompletionTokens,
		LatencyMs:    latency,
		Model:        usedModel,
	}, nil
}

func (o *OpenRouterProvider) SynthesizeSpeech(ctx context.Context, text, voiceName, model string) (*SpeechResponse, error) {
	return nil, errors.New("OpenRouter does not provide TTS; use Gemini Live voice instead")
}

func curatedOpenRouterModels() []ModelInfo {
	return []ModelInfo{
		{ID: "meta-llama/llama-3.3-70b-instruct:free", DisplayName: "Llama 3.3 70B Instruct (Free)", Category: "openrouter-free"},
		{ID: "deepseek/deepseek-r1:free", DisplayName: "DeepSeek R1 (Free)", Category: "openrouter-free"},
		{ID: "deepseek/deepseek-chat:free", DisplayName: "DeepSeek V3 Chat (Free)", Category: "openrouter-free"},
		{ID: "google/gemma-3-27b-it:free", DisplayName: "Gemma 3 27B IT (Free)", Category: "openrouter-free"},
		{ID: "qwen/qwen3-32b:free", DisplayName: "Qwen 3 32B (Free)", Category: "openrouter-free"},
		{ID: "mistralai/mistral-small-3.1-24b-instruct:free", DisplayName: "Mistral Small 3.1 24B (Free)", Category: "openrouter-free"},
		{ID: "openai/gpt-4o-mini", DisplayName: "GPT-4o Mini", Category: "openrouter"},
		{ID: "anthropic/claude-3.5-sonnet", DisplayName: "Claude 3.5 Sonnet", Category: "openrouter"},
		{ID: "openai/gpt-4.1-mini", DisplayName: "GPT-4.1 Mini", Category: "openrouter"},
	}
}

func (o *OpenRouterProvider) ListModels(ctx context.Context) ([]ModelInfo, error) {
	o.mu.RLock()
	if len(o.modelsCache) > 0 && time.Since(o.modelsAt) < 10*time.Minute {
		cached := make([]ModelInfo, len(o.modelsCache))
		copy(cached, o.modelsCache)
		o.mu.RUnlock()
		return cached, nil
	}
	o.mu.RUnlock()

	seen := make(map[string]ModelInfo)
	for _, m := range curatedOpenRouterModels() {
		seen[m.ID] = m
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, openRouterBaseURL+"/models", nil)
	if err == nil {
		if o.IsConfigured() {
			req.Header.Set("Authorization", "Bearer "+o.apiKey)
		}
		client := &http.Client{Timeout: 8 * time.Second}
		resp, err := client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				var payload struct {
					Data []struct {
						ID   string `json:"id"`
						Name string `json:"name"`
					} `json:"data"`
				}
				if err := json.NewDecoder(resp.Body).Decode(&payload); err == nil {
					freeCount, paidCount := 0, 0
					for _, m := range payload.Data {
						id := strings.TrimSpace(m.ID)
						if id == "" || !strings.Contains(id, "/") {
							continue
						}
						isFree := strings.HasSuffix(id, ":free")
						if isFree {
							if freeCount >= 40 {
								continue
							}
							freeCount++
						} else {
							if paidCount >= 60 {
								continue
							}
							paidCount++
						}
						cat := "openrouter"
						if isFree {
							cat = "openrouter-free"
						}
						name := strings.TrimSpace(m.Name)
						if name == "" {
							name = id
						}
						if _, exists := seen[id]; !exists {
							seen[id] = ModelInfo{ID: id, DisplayName: name, Category: cat}
						}
					}
				}
			}
		}
	}

	result := make([]ModelInfo, 0, len(seen))
	for _, m := range seen {
		result = append(result, m)
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].Category != result[j].Category {
			return result[i].Category == "openrouter-free"
		}
		return result[i].ID < result[j].ID
	})

	o.mu.Lock()
	o.modelsCache = result
	o.modelsAt = time.Now()
	o.mu.Unlock()
	return result, nil
}
