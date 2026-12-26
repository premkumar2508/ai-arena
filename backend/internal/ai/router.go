package ai

import (
	"context"
	"strings"
)

// RouterProvider dispatches requests containing "/" (e.g. "deepseek/deepseek-r1:free")
// to OpenRouter, and everything else to Google Gemini.
type RouterProvider struct {
	gemini     *GeminiProvider
	openRouter *OpenRouterProvider
}

func NewRouterProvider(gemini *GeminiProvider, openRouter *OpenRouterProvider) *RouterProvider {
	return &RouterProvider{
		gemini:     gemini,
		openRouter: openRouter,
	}
}

func IsOpenRouterModel(model string) bool {
	return strings.Contains(model, "/")
}

func (r *RouterProvider) IsConfigured() bool {
	return (r.gemini != nil && r.gemini.IsConfigured()) ||
		(r.openRouter != nil && r.openRouter.IsConfigured())
}

func (r *RouterProvider) DefaultModel() string {
	if r.gemini != nil && r.gemini.IsConfigured() {
		return r.gemini.DefaultModel()
	}
	if r.openRouter != nil && r.openRouter.IsConfigured() {
		return r.openRouter.DefaultModel()
	}
	return r.gemini.DefaultModel()
}

func (r *RouterProvider) DefaultTTSModel() string {
	if r.gemini != nil {
		return r.gemini.DefaultTTSModel()
	}
	return "gemini-4-live"
}

func (r *RouterProvider) ValidateConnection(ctx context.Context) error {
	return r.gemini.ValidateConnection(ctx)
}

func (r *RouterProvider) ValidateOpenRouter(ctx context.Context) error {
	return r.openRouter.ValidateConnection(ctx)
}

func (r *RouterProvider) GenerateResponse(ctx context.Context, req GenerateRequest) (*GenerateResponse, error) {
	if IsOpenRouterModel(req.Model) && r.openRouter != nil {
		return r.openRouter.GenerateResponse(ctx, req)
	}
	return r.gemini.GenerateResponse(ctx, req)
}

func (r *RouterProvider) SynthesizeSpeech(ctx context.Context, text, voiceName, model string) (*SpeechResponse, error) {
	return r.gemini.SynthesizeSpeech(ctx, text, voiceName, model)
}

func (r *RouterProvider) ListModels(ctx context.Context) ([]ModelInfo, error) {
	var all []ModelInfo
	if r.gemini != nil {
		if gModels, err := r.gemini.ListModels(ctx); err == nil {
			all = append(all, gModels...)
		}
	}
	if r.openRouter != nil {
		if oModels, err := r.openRouter.ListModels(ctx); err == nil {
			all = append(all, oModels...)
		}
	}
	return all, nil
}
