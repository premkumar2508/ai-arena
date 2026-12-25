package ai

import "context"

type ChatMessage struct {
	Role    string // "user" or "model"
	Content string
}

type GenerateRequest struct {
	Model              string
	SystemInstructions string
	Messages           []ChatMessage
	Temperature        float64
	MaxOutputTokens    int
}

type GenerateResponse struct {
	Content      string
	InputTokens  int
	OutputTokens int
	LatencyMs    int
	Model        string
}

type SpeechResponse struct {
	Audio        []byte
	MimeType     string
	Model        string
	LatencyMs    int
	InputTokens  int
	OutputTokens int
}

type ModelInfo struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"display_name"`
	Category    string   `json:"category"` // "gemini-4", "tts", "live", "gemini"
	Methods     []string `json:"methods,omitempty"`
}

type Provider interface {
	GenerateResponse(ctx context.Context, req GenerateRequest) (*GenerateResponse, error)
	SynthesizeSpeech(ctx context.Context, text, voiceName, model string) (*SpeechResponse, error)
	ListModels(ctx context.Context) ([]ModelInfo, error)
	ValidateConnection(ctx context.Context) error
	DefaultModel() string
	DefaultTTSModel() string
	IsConfigured() bool
}
