package ai

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"google.golang.org/genai"
)

type GeminiProvider struct {
	apiKey          string
	defaultModel    string
	defaultTTSModel string

	mu          sync.RWMutex
	modelsCache []ModelInfo
	modelsAt    time.Time
}

func NewGeminiProvider(apiKey, defaultModel string, defaultTTSModel ...string) *GeminiProvider {
	if defaultModel == "" {
		defaultModel = "gemini-3.5-flash-lite"
	}
	ttsModel := "gemini-4-live"
	if len(defaultTTSModel) > 0 && strings.TrimSpace(defaultTTSModel[0]) != "" {
		ttsModel = strings.TrimSpace(defaultTTSModel[0])
	}
	return &GeminiProvider{
		apiKey:          strings.TrimSpace(apiKey),
		defaultModel:    defaultModel,
		defaultTTSModel: ttsModel,
	}
}

func (g *GeminiProvider) IsConfigured() bool {
	return g.apiKey != "" && g.apiKey != "your_gemini_api_key_here"
}

func (g *GeminiProvider) DefaultModel() string {
	return g.defaultModel
}

func (g *GeminiProvider) DefaultTTSModel() string {
	return g.defaultTTSModel
}

func (g *GeminiProvider) newClient(ctx context.Context) (*genai.Client, error) {
	if !g.IsConfigured() {
		return nil, errors.New("GEMINI_API_KEY is not configured in backend/.env")
	}
	return genai.NewClient(ctx, &genai.ClientConfig{
		APIKey:  g.apiKey,
		Backend: genai.BackendGeminiAPI,
	})
}

func (g *GeminiProvider) ValidateConnection(ctx context.Context) error {
	client, err := g.newClient(ctx)
	if err != nil {
		return err
	}
	_, err = client.Models.GenerateContent(ctx, g.defaultModel, genai.Text("Reply with OK"), &genai.GenerateContentConfig{
		MaxOutputTokens: 16,
	})
	return err
}

func (g *GeminiProvider) GenerateResponse(ctx context.Context, req GenerateRequest) (*GenerateResponse, error) {
	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = g.defaultModel
	}
	if strings.Contains(strings.ToLower(model), "live") {
		return g.generateTextViaLiveAPI(ctx, req, model)
	}

	client, err := g.newClient(ctx)
	if err != nil {
		return nil, err
	}

	var contents []*genai.Content
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "model" {
			role = "model"
		}
		contents = append(contents, &genai.Content{
			Role:  role,
			Parts: []*genai.Part{genai.NewPartFromText(m.Content)},
		})
	}

	cfg := &genai.GenerateContentConfig{}
	if strings.TrimSpace(req.SystemInstructions) != "" {
		cfg.SystemInstruction = &genai.Content{
			Parts: []*genai.Part{genai.NewPartFromText(req.SystemInstructions)},
		}
	}
	if req.MaxOutputTokens > 0 {
		cfg.MaxOutputTokens = int32(req.MaxOutputTokens)
	}
	if req.Temperature >= 0 {
		t := float32(req.Temperature)
		cfg.Temperature = &t
	}

	if strings.Contains(strings.ToLower(model), "tts") {
		return nil, fmt.Errorf("%s is a Voice/TTS model and cannot be used for text chat. Pick a chat model (e.g., gemini-4-hydrogen or gemini-3.5-flash-lite) for agents, and select TTS models in Voice Settings.", model)
	}

	start := time.Now()
	resp, err := client.Models.GenerateContent(ctx, model, contents, cfg)
	// Some Gemini/Gemma models reject SystemInstruction ("Developer instruction is not enabled").
	// Retry automatically by folding the instruction into the first user message.
	if err != nil && cfg.SystemInstruction != nil {
		lowerErr := strings.ToLower(err.Error())
		if strings.Contains(lowerErr, "developer instruction") || strings.Contains(lowerErr, "system instruction") || strings.Contains(lowerErr, "system_instruction") {
			cfg.SystemInstruction = nil
			fallbackContents := make([]*genai.Content, 0, len(contents)+1)
			sysText := strings.TrimSpace(req.SystemInstructions)
			if len(contents) > 0 && contents[0].Role == "user" {
				merged := []*genai.Part{genai.NewPartFromText(sysText + "\n\n")}
				merged = append(merged, contents[0].Parts...)
				fallbackContents = append(fallbackContents, &genai.Content{Role: "user", Parts: merged})
				fallbackContents = append(fallbackContents, contents[1:]...)
			} else {
				fallbackContents = append(fallbackContents, &genai.Content{
					Role:  "user",
					Parts: []*genai.Part{genai.NewPartFromText(sysText)},
				})
				fallbackContents = append(fallbackContents, contents...)
			}
			resp, err = client.Models.GenerateContent(ctx, model, fallbackContents, cfg)
		}
	}
	latency := int(time.Since(start).Milliseconds())
	if err != nil {
		return nil, err
	}

	text := strings.TrimSpace(resp.Text())
	if text == "" {
		return nil, fmt.Errorf("empty response from Gemini model %s", model)
	}

	inTok := 0
	outTok := 0
	if resp.UsageMetadata != nil {
		inTok = int(resp.UsageMetadata.PromptTokenCount)
		// Include internal thinking/reasoning tokens so counts match Google AI Studio
		outTok = int(resp.UsageMetadata.CandidatesTokenCount + resp.UsageMetadata.ThoughtsTokenCount)
	}

	return &GenerateResponse{
		Content:      text,
		InputTokens:  inTok,
		OutputTokens: outTok,
		LatencyMs:    latency,
		Model:        model,
	}, nil
}

func (g *GeminiProvider) generateTextViaLiveAPI(ctx context.Context, req GenerateRequest, model string) (*GenerateResponse, error) {
	if !g.IsConfigured() {
		return nil, errors.New("GEMINI_API_KEY is not configured in backend/.env")
	}
	client, err := genai.NewClient(ctx, &genai.ClientConfig{
		APIKey:  g.apiKey,
		Backend: genai.BackendGeminiAPI,
		HTTPOptions: genai.HTTPOptions{
			APIVersion: "v1beta",
		},
	})
	if err != nil {
		return nil, err
	}

	// Native-audio Live models (e.g., gemini-4-live) reject TEXT-only response
	// modalities (close 1007). Request AUDIO + OutputAudioTranscription directly
	// to avoid a wasted handshake, and fall back to it for other Live models too.
	lowerModel := strings.ToLower(model)
	audioFirst := strings.Contains(lowerModel, "native-audio") || strings.Contains(lowerModel, "gemini-4-live")
	resp, err := g.runLiveTextSession(ctx, client, req, model, audioFirst)
	if err != nil && !audioFirst {
		lowerErr := strings.ToLower(err.Error())
		if strings.Contains(lowerErr, "response modalities") || strings.Contains(lowerErr, "1007") {
			return g.runLiveTextSession(ctx, client, req, model, true)
		}
	}
	return resp, err
}

func (g *GeminiProvider) runLiveTextSession(ctx context.Context, client *genai.Client, req GenerateRequest, model string, audioMode bool) (*GenerateResponse, error) {
	liveCfg := &genai.LiveConnectConfig{
		ResponseModalities: []genai.Modality{genai.ModalityText},
	}
	if audioMode {
		liveCfg.ResponseModalities = []genai.Modality{genai.ModalityAudio}
		liveCfg.OutputAudioTranscription = &genai.AudioTranscriptionConfig{}
	}
	if strings.TrimSpace(req.SystemInstructions) != "" {
		liveCfg.SystemInstruction = &genai.Content{
			Parts: []*genai.Part{genai.NewPartFromText(req.SystemInstructions)},
		}
	}

	start := time.Now()
	session, err := client.Live.Connect(ctx, model, liveCfg)
	if err != nil {
		return nil, fmt.Errorf("Gemini Live connect (%s): %w", model, err)
	}
	defer session.Close()

	var turns []*genai.Content
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "model" {
			role = "model"
		}
		turns = append(turns, &genai.Content{
			Role:  role,
			Parts: []*genai.Part{genai.NewPartFromText(m.Content)},
		})
	}

	turnComplete := true
	if err := session.SendClientContent(genai.LiveClientContentInput{
		Turns:        turns,
		TurnComplete: &turnComplete,
	}); err != nil {
		return nil, fmt.Errorf("Gemini Live send (%s): %w", model, err)
	}

	var transcript, textParts strings.Builder
	inTok, outTok := 0, 0
	for {
		msg, err := session.Receive()
		if err != nil {
			if transcript.Len() > 0 || textParts.Len() > 0 {
				break
			}
			return nil, fmt.Errorf("Gemini Live receive (%s): %w", model, err)
		}
		if msg.UsageMetadata != nil {
			inTok = int(msg.UsageMetadata.PromptTokenCount)
			outTok = int(msg.UsageMetadata.ResponseTokenCount + msg.UsageMetadata.ThoughtsTokenCount)
		}
		if msg.ServerContent != nil {
			if msg.ServerContent.OutputTranscription != nil && msg.ServerContent.OutputTranscription.Text != "" {
				transcript.WriteString(msg.ServerContent.OutputTranscription.Text)
			}
			if msg.ServerContent.ModelTurn != nil {
				for _, part := range msg.ServerContent.ModelTurn.Parts {
					if part.Text != "" && !part.Thought {
						textParts.WriteString(part.Text)
					}
				}
			}
			if msg.ServerContent.TurnComplete {
				break
			}
		}
	}

	text := strings.TrimSpace(transcript.String())
	if text == "" {
		text = strings.TrimSpace(textParts.String())
	}
	if text == "" {
		return nil, fmt.Errorf("empty text response from Gemini Live model %s", model)
	}

	return &GenerateResponse{
		Content:      text,
		InputTokens:  inTok,
		OutputTokens: outTok,
		LatencyMs:    int(time.Since(start).Milliseconds()),
		Model:        model,
	}, nil
}

var pcmRateRegex = regexp.MustCompile(`rate=(\d+)`)

func (g *GeminiProvider) SynthesizeSpeech(ctx context.Context, text, voiceName, model string) (*SpeechResponse, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("text is required for speech synthesis")
	}
	if strings.TrimSpace(voiceName) == "" {
		voiceName = "Puck"
	}
	if strings.TrimSpace(model) == "" {
		model = g.defaultTTSModel
	}

	if strings.Contains(strings.ToLower(model), "live") {
		return g.synthesizeViaLiveAPI(ctx, text, strings.TrimSpace(voiceName), strings.TrimSpace(model))
	}

	client, err := g.newClient(ctx)
	if err != nil {
		return nil, err
	}

	cfg := &genai.GenerateContentConfig{
		ResponseModalities: []string{"AUDIO"},
		SpeechConfig: &genai.SpeechConfig{
			VoiceConfig: &genai.VoiceConfig{
				PrebuiltVoiceConfig: &genai.PrebuiltVoiceConfig{
					VoiceName: strings.TrimSpace(voiceName),
				},
			},
		},
	}

	start := time.Now()
	resp, err := client.Models.GenerateContent(ctx, model, genai.Text(text), cfg)
	latency := int(time.Since(start).Milliseconds())
	if err != nil {
		return nil, err
	}

	var audioData []byte
	mimeType := ""
	for _, cand := range resp.Candidates {
		if cand.Content == nil {
			continue
		}
		for _, part := range cand.Content.Parts {
			if part.InlineData != nil && len(part.InlineData.Data) > 0 {
				audioData = part.InlineData.Data
				mimeType = part.InlineData.MIMEType
				break
			}
		}
		if len(audioData) > 0 {
			break
		}
	}
	if len(audioData) == 0 {
		return nil, fmt.Errorf("no audio returned by Gemini TTS model %s", model)
	}

	// Gemini TTS often returns raw linear PCM (audio/L16;codec=pcm;rate=24000).
	// Wrap it in a standard 44-byte RIFF/WAVE header so browsers can play it natively.
	lowerMime := strings.ToLower(mimeType)
	if strings.Contains(lowerMime, "pcm") || strings.Contains(lowerMime, "l16") || lowerMime == "" {
		sampleRate := 24000
		if m := pcmRateRegex.FindStringSubmatch(lowerMime); len(m) == 2 {
			if parsed, err := strconv.Atoi(m[1]); err == nil && parsed > 0 {
				sampleRate = parsed
			}
		}
		audioData = wrapPCMAsWAV(audioData, sampleRate, 1, 16)
		mimeType = "audio/wav"
	}

	inTok, outTok := 0, 0
	if resp.UsageMetadata != nil {
		inTok = int(resp.UsageMetadata.PromptTokenCount)
		outTok = int(resp.UsageMetadata.CandidatesTokenCount + resp.UsageMetadata.ThoughtsTokenCount)
	}

	return &SpeechResponse{
		Audio:        audioData,
		MimeType:     mimeType,
		Model:        model,
		LatencyMs:    latency,
		InputTokens:  inTok,
		OutputTokens: outTok,
	}, nil
}

func (g *GeminiProvider) synthesizeViaLiveAPI(ctx context.Context, text, voiceName, model string) (*SpeechResponse, error) {
	if !g.IsConfigured() {
		return nil, errors.New("GEMINI_API_KEY is not configured in backend/.env")
	}
	client, err := genai.NewClient(ctx, &genai.ClientConfig{
		APIKey:  g.apiKey,
		Backend: genai.BackendGeminiAPI,
		HTTPOptions: genai.HTTPOptions{
			APIVersion: "v1beta",
		},
	})
	if err != nil {
		return nil, err
	}

	liveCfg := &genai.LiveConnectConfig{
		ResponseModalities: []genai.Modality{genai.ModalityAudio},
		SystemInstruction: &genai.Content{
			Parts: []*genai.Part{
				genai.NewPartFromText(
					"You are a natural voice reader. Speak ONLY the exact message provided by the user aloud in a warm, natural, conversational human voice. Do not add commentary, greetings, or answer it — just read it naturally.",
				),
			},
		},
		SpeechConfig: &genai.SpeechConfig{
			VoiceConfig: &genai.VoiceConfig{
				PrebuiltVoiceConfig: &genai.PrebuiltVoiceConfig{
					VoiceName: voiceName,
				},
			},
		},
	}

	start := time.Now()
	session, err := client.Live.Connect(ctx, model, liveCfg)
	if err != nil {
		return nil, fmt.Errorf("Gemini Live connect (%s): %w", model, err)
	}
	defer session.Close()

	turnComplete := true
	err = session.SendClientContent(genai.LiveClientContentInput{
		Turns: []*genai.Content{
			{
				Role:  "user",
				Parts: []*genai.Part{genai.NewPartFromText(text)},
			},
		},
		TurnComplete: &turnComplete,
	})
	if err != nil {
		return nil, fmt.Errorf("Gemini Live send (%s): %w", model, err)
	}

	var pcm []byte
	mimeType := ""
	inTok, outTok := 0, 0
	for {
		msg, err := session.Receive()
		if err != nil {
			if len(pcm) > 0 {
				break
			}
			return nil, fmt.Errorf("Gemini Live receive (%s): %w", model, err)
		}
		if msg.UsageMetadata != nil {
			inTok = int(msg.UsageMetadata.PromptTokenCount)
			outTok = int(msg.UsageMetadata.ResponseTokenCount + msg.UsageMetadata.ThoughtsTokenCount)
		}
		if msg.ServerContent != nil {
			if msg.ServerContent.ModelTurn != nil {
				for _, part := range msg.ServerContent.ModelTurn.Parts {
					if part.InlineData != nil && len(part.InlineData.Data) > 0 {
						pcm = append(pcm, part.InlineData.Data...)
						if mimeType == "" {
							mimeType = part.InlineData.MIMEType
						}
					}
				}
			}
			if msg.ServerContent.TurnComplete {
				break
			}
		}
	}

	if len(pcm) == 0 {
		return nil, fmt.Errorf("no audio returned by Gemini Live model %s", model)
	}

	sampleRate := 24000
	lowerMime := strings.ToLower(mimeType)
	if m := pcmRateRegex.FindStringSubmatch(lowerMime); len(m) == 2 {
		if parsed, err := strconv.Atoi(m[1]); err == nil && parsed > 0 {
			sampleRate = parsed
		}
	}

	wav := wrapPCMAsWAV(pcm, sampleRate, 1, 16)
	latency := int(time.Since(start).Milliseconds())

	return &SpeechResponse{
		Audio:        wav,
		MimeType:     "audio/wav",
		Model:        model,
		LatencyMs:    latency,
		InputTokens:  inTok,
		OutputTokens: outTok,
	}, nil
}

func curatedGeminiModels() []ModelInfo {
	return []ModelInfo{
		{ID: "gemini-4-live", DisplayName: "Gemini 4 Live (Unlimited RPD · 65K TPM)", Category: "live"},
		{ID: "gemini-3-flash-live", DisplayName: "Gemini 3 Flash Live (Unlimited RPD · 65K TPM)", Category: "live"},
		{ID: "gemini-3.8-live", DisplayName: "Gemini 3.8 Live (Unlimited RPD · 65K TPM)", Category: "live"},
		{ID: "gemini-3.5-flash-lite", DisplayName: "Gemini 3.5 Flash Lite (15 RPM · 500 RPD)", Category: "gemini"},
		{ID: "gemini-3.1-flash-lite", DisplayName: "Gemini 3.1 Flash Lite (15 RPM · 500 RPD)", Category: "gemini"},
		{ID: "gemini-4-hydrogen", DisplayName: "Gemini 4 Hydrogen (5 RPM · 20 RPD)", Category: "gemini-4"},
		{ID: "gemini-helium", DisplayName: "Gemini Helium (5 RPM · 20 RPD)", Category: "gemini-4"},
		{ID: "gemini-3.8-flash", DisplayName: "Gemini 3.8 Flash (5 RPM · 20 RPD)", Category: "gemini"},
		{ID: "gemini-3.6-flash", DisplayName: "Gemini 3.6 Flash (5 RPM · 20 RPD)", Category: "gemini"},
		{ID: "gemini-3-flash", DisplayName: "Gemini 3 Flash (5 RPM · 20 RPD)", Category: "gemini"},
		{ID: "gemma-4-26b", DisplayName: "Gemma 4 26B (30 RPM · 14.4K RPD)", Category: "gemini"},
		{ID: "gemma-4-31b", DisplayName: "Gemma 4 31B (30 RPM · 14.4K RPD)", Category: "gemini"},
		{ID: "gemini-3.8-flash-tts", DisplayName: "Gemini 3.8 Flash TTS (3 RPM · 10 RPD)", Category: "tts"},
		{ID: "gemini-3.8-flash-lite-tts", DisplayName: "Gemini 3.8 Flash Lite TTS (3 RPM · 10 RPD)", Category: "tts"},
		{ID: "gemini-3.1-flash-tts", DisplayName: "Gemini 3.1 Flash TTS (3 RPM · 10 RPD)", Category: "tts"},
		{ID: "gemini-live-1", DisplayName: "Gemini Live 1 (5 RPM · 20 RPD)", Category: "live"},
		{ID: "gemini-live-duplex-1", DisplayName: "Gemini Live Duplex 1 (5 RPM · 5 RPD)", Category: "live"},
		{ID: "gemini-4-neon", DisplayName: "Gemini 4 Neon (0/0 Free tier)", Category: "gemini-4"},
		{ID: "gemini-4-carbon", DisplayName: "Gemini 4 Carbon (0/0 Free tier)", Category: "gemini-4"},
	}
}

func hasMethod(methods []string, target string) bool {
	for _, m := range methods {
		if strings.EqualFold(m, target) {
			return true
		}
	}
	return false
}

func classifyModel(id string, methods []string) string {
	l := strings.ToLower(id)
	if hasMethod(methods, "bidiGenerateContent") {
		return "live"
	}
	if strings.Contains(l, "tts") {
		return "tts"
	}
	if strings.HasPrefix(l, "gemini-4") {
		return "gemini-4"
	}
	if len(methods) == 0 && strings.Contains(l, "live") {
		return "live"
	}
	return "gemini"
}

func (g *GeminiProvider) ListModels(ctx context.Context) ([]ModelInfo, error) {
	g.mu.RLock()
	if len(g.modelsCache) > 0 && time.Since(g.modelsAt) < 5*time.Minute {
		cached := make([]ModelInfo, len(g.modelsCache))
		copy(cached, g.modelsCache)
		g.mu.RUnlock()
		return cached, nil
	}
	g.mu.RUnlock()

	curated := make(map[string]ModelInfo)
	for _, m := range curatedGeminiModels() {
		curated[m.ID] = m
	}

	seen := make(map[string]ModelInfo)
	fetchedLive := false

	if g.IsConfigured() {
		url := fmt.Sprintf("https://generativelanguage.googleapis.com/v1beta/models?key=%s&pageSize=1000", g.apiKey)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err == nil {
			client := &http.Client{Timeout: 10 * time.Second}
			resp, err := client.Do(req)
			if err == nil {
				defer resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					var payload struct {
						Models []struct {
							Name                       string   `json:"name"`
							DisplayName                string   `json:"displayName"`
							SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
						} `json:"models"`
					}
					if err := json.NewDecoder(resp.Body).Decode(&payload); err == nil {
						for _, m := range payload.Models {
							id := strings.TrimPrefix(m.Name, "models/")
							lowerID := strings.ToLower(id)
							if !strings.HasPrefix(lowerID, "gemini") && !strings.HasPrefix(lowerID, "gemma") {
								continue
							}
							if len(m.SupportedGenerationMethods) > 0 &&
								!hasMethod(m.SupportedGenerationMethods, "generateContent") &&
								!hasMethod(m.SupportedGenerationMethods, "bidiGenerateContent") {
								continue
							}
							display := strings.TrimSpace(m.DisplayName)
							if display == "" {
								display = id
							}
							if c, ok := curated[id]; ok && c.DisplayName != "" {
								display = c.DisplayName
							}
							seen[id] = ModelInfo{
								ID:          id,
								DisplayName: display,
								Category:    classifyModel(id, m.SupportedGenerationMethods),
								Methods:     m.SupportedGenerationMethods,
							}
						}
						fetchedLive = len(seen) > 0
					}
				}
			}
		}
	}

	if !fetchedLive {
		seen = curated
	}

	result := make([]ModelInfo, 0, len(seen))
	for _, m := range seen {
		result = append(result, m)
	}
	order := map[string]int{"gemini-4": 0, "live": 1, "tts": 2, "gemini": 3}
	sort.Slice(result, func(i, j int) bool {
		oi, oj := order[result[i].Category], order[result[j].Category]
		if oi != oj {
			return oi < oj
		}
		return result[i].ID < result[j].ID
	})

	g.mu.Lock()
	g.modelsCache = result
	g.modelsAt = time.Now()
	g.mu.Unlock()

	return result, nil
}

func wrapPCMAsWAV(pcm []byte, sampleRate, numChannels, bitsPerSample int) []byte {
	byteRate := sampleRate * numChannels * bitsPerSample / 8
	blockAlign := numChannels * bitsPerSample / 8
	dataSize := len(pcm)

	header := make([]byte, 44)
	copy(header[0:4], "RIFF")
	binary.LittleEndian.PutUint32(header[4:8], uint32(36+dataSize))
	copy(header[8:12], "WAVE")
	copy(header[12:16], "fmt ")
	binary.LittleEndian.PutUint32(header[16:20], 16) // PCM fmt chunk size
	binary.LittleEndian.PutUint16(header[20:22], 1)  // AudioFormat = 1 (PCM)
	binary.LittleEndian.PutUint16(header[22:24], uint16(numChannels))
	binary.LittleEndian.PutUint32(header[24:28], uint32(sampleRate))
	binary.LittleEndian.PutUint32(header[28:32], uint32(byteRate))
	binary.LittleEndian.PutUint16(header[32:34], uint16(blockAlign))
	binary.LittleEndian.PutUint16(header[34:36], uint16(bitsPerSample))
	copy(header[36:40], "data")
	binary.LittleEndian.PutUint32(header[40:44], uint32(dataSize))

	out := make([]byte, 44+dataSize)
	copy(out[0:44], header)
	copy(out[44:], pcm)
	return out
}
