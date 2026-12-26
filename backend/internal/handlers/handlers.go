package handlers

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ai-arena/backend/internal/ai"
	"ai-arena/backend/internal/auth"
	"ai-arena/backend/internal/config"
	"ai-arena/backend/internal/crypto"
	"ai-arena/backend/internal/db"
	"ai-arena/backend/internal/models"
	"ai-arena/backend/internal/notify"
	"ai-arena/backend/internal/orchestrator"
	"ai-arena/backend/internal/ws"

	"github.com/gorilla/websocket"
)

type Server struct {
	cfg            *config.Config
	db             *db.Database
	provider       ai.Provider
	orch           *orchestrator.Orchestrator
	hub            *ws.Hub
	verifier       *auth.Verifier
	cipher         *crypto.Cipher
	notifier       *notify.Notifier
	upgrader       websocket.Upgrader
	autoResumeWake chan struct{}
}

func NewServer(cfg *config.Config, database *db.Database, provider ai.Provider, orch *orchestrator.Orchestrator, hub *ws.Hub, verifier *auth.Verifier, cipher *crypto.Cipher, notifier *notify.Notifier) *Server {
	return &Server{
		cfg:      cfg,
		db:       database,
		provider: provider,
		orch:     orch,
		hub:      hub,
		verifier: verifier,
		cipher:   cipher,
		notifier: notifier,
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool { return true },
		},
		autoResumeWake: make(chan struct{}, 1),
	}
}

func (s *Server) NotifyAutoResumeScheduled() {
	select {
	case s.autoResumeWake <- struct{}{}:
	default:
	}
}

func truncateError(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= max {
		return strings.TrimSpace(s)
	}
	return string(r[:max])
}

func (s *Server) ResolveProviderForUser(ctx context.Context, userID string) ai.Provider {
	geminiKey := s.cfg.GeminiAPIKey
	openRouterKey := s.cfg.OpenRouterAPIKey
	if userID != "" && s.cipher != nil {
		var encGemini, encOR string
		err := s.db.Pool.QueryRow(ctx, `
			SELECT COALESCE(encrypted_gemini_key, ''), COALESCE(encrypted_openrouter_key, '')
			FROM user_settings WHERE user_id = $1
		`, userID).Scan(&encGemini, &encOR)
		if err == nil {
			if encGemini != "" {
				if dec, dErr := s.cipher.Decrypt(encGemini); dErr == nil && strings.TrimSpace(dec) != "" {
					geminiKey = dec
				}
			}
			if encOR != "" {
				if dec, dErr := s.cipher.Decrypt(encOR); dErr == nil && strings.TrimSpace(dec) != "" {
					openRouterKey = dec
				}
			}
		}
	}
	return ai.NewRouterProvider(
		ai.NewGeminiProvider(geminiKey, s.cfg.GeminiModel, s.cfg.GeminiTTSModel),
		ai.NewOpenRouterProvider(openRouterKey, s.cfg.OpenRouterModel),
	)
}

func (s *Server) providerForRequest(r *http.Request) ai.Provider {
	if u := auth.UserFromContext(r.Context()); u != nil && u.ID != "" {
		return s.ResolveProviderForUser(r.Context(), u.ID)
	}
	return s.provider
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/status", s.handleStatus)
	mux.HandleFunc("GET /api/models", s.handleListModels)
	mux.HandleFunc("GET /api/admin/approve", s.handleAdminApprove)
	mux.HandleFunc("GET /api/admin/overview", s.requireAdmin(s.handleAdminOverview))
	mux.HandleFunc("POST /api/admin/users/status", s.requireAdmin(s.handleAdminSetUserStatus))
	mux.HandleFunc("POST /api/admin/send-daily-report", s.requireAdmin(s.handleSendDailyReport))
	mux.HandleFunc("GET /api/me", s.requireAuthOnly(s.handleMe))
	mux.HandleFunc("POST /api/auth/notify", s.requireAuthOnly(s.handleAuthNotify))
	mux.HandleFunc("GET /api/settings", s.requireAuth(s.handleGetSettings))
	mux.HandleFunc("PUT /api/settings/api-key", s.requireAuth(s.handleSaveAPIKey))
	mux.HandleFunc("DELETE /api/settings/api-key", s.requireAuth(s.handleDeleteAPIKey))
	mux.HandleFunc("PUT /api/settings/openrouter-key", s.requireAuth(s.handleSaveOpenRouterKey))
	mux.HandleFunc("DELETE /api/settings/openrouter-key", s.requireAuth(s.handleDeleteOpenRouterKey))
	mux.HandleFunc("POST /api/provider/validate", s.requireAuth(s.handleValidateProvider))
	mux.HandleFunc("POST /api/provider/validate-openrouter", s.requireAuth(s.handleValidateOpenRouter))
	mux.HandleFunc("POST /api/tts", s.requireAuth(s.handleTTS))

	mux.HandleFunc("GET /api/dashboard/stats", s.requireAuth(s.handleDashboardStats))
	mux.HandleFunc("GET /api/analytics", s.requireAuth(s.handleAnalytics))
	mux.HandleFunc("GET /api/rate-limits", s.requireAuth(s.handleRateLimits))
	mux.HandleFunc("PUT /api/admin/model-limits", s.requireAdmin(s.handleUpdateModelLimit))

	mux.HandleFunc("GET /api/agents", s.requireAuth(s.handleListAgents))
	mux.HandleFunc("POST /api/agents", s.requireAuth(s.handleCreateAgent))
	mux.HandleFunc("PUT /api/agents/{id}", s.requireAuth(s.handleUpdateAgent))
	mux.HandleFunc("DELETE /api/agents/{id}", s.requireAuth(s.handleDeleteAgent))

	mux.HandleFunc("GET /api/conversations", s.requireAuth(s.handleListConversations))
	mux.HandleFunc("POST /api/conversations", s.requireAuth(s.handleCreateConversation))
	mux.HandleFunc("GET /api/conversations/{id}", s.requireAuth(s.handleGetConversation))
	mux.HandleFunc("DELETE /api/conversations/{id}", s.requireAuth(s.handleDeleteConversation))
	mux.HandleFunc("POST /api/conversations/{id}/start", s.requireAuth(s.handleStartConversation))
	mux.HandleFunc("POST /api/conversations/{id}/pause", s.requireAuth(s.handlePauseConversation))
	mux.HandleFunc("POST /api/conversations/{id}/resume", s.requireAuth(s.handleStartConversation))
	mux.HandleFunc("POST /api/conversations/{id}/stop", s.requireAuth(s.handleStopConversation))
	mux.HandleFunc("POST /api/conversations/{id}/intervene", s.requireAuth(s.handleIntervene))
	mux.HandleFunc("GET /api/conversations/{id}/export", s.requireAuth(s.handleExportMarkdown))

	mux.HandleFunc("GET /ws", s.handleWebSocket)

	return s.withCORS(mux)
}

func (s *Server) authEnabled() bool {
	return s.verifier != nil && s.verifier.Enabled()
}

func (s *Server) getUserApprovalStatus(ctx context.Context, email string) string {
	if email == "" {
		return "pending"
	}
	if strings.EqualFold(email, strings.TrimSpace(s.cfg.NotifyEmail)) {
		return "approved"
	}
	var status string
	err := s.db.Pool.QueryRow(ctx, `SELECT approval_status FROM users WHERE LOWER(email) = LOWER($1)`, email).Scan(&status)
	if err != nil {
		return "pending"
	}
	if status == "" {
		return "pending"
	}
	return status
}

func (s *Server) requireAuthOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.authEnabled() {
			next(w, r)
			return
		}
		token := auth.ExtractBearerOrQuery(r)
		if token == "" {
			writeError(w, http.StatusUnauthorized, "Authentication required. Please sign in.")
			return
		}
		user, err := s.verifier.VerifyToken(r.Context(), token)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "Invalid or expired session token.")
			return
		}
		next(w, r.WithContext(auth.WithUser(r.Context(), user)))
	}
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuthOnly(func(w http.ResponseWriter, r *http.Request) {
		if !s.authEnabled() {
			next(w, r)
			return
		}
		u := auth.UserFromContext(r.Context())
		if u == nil {
			writeError(w, http.StatusUnauthorized, "Authentication required.")
			return
		}
		status := s.getUserApprovalStatus(r.Context(), u.Email)
		if status == "rejected" {
			writeError(w, http.StatusForbidden, "Your access request was declined by the administrator.")
			return
		}
		if status != "approved" {
			writeError(w, http.StatusForbidden, "Your account is waiting for admin approval.")
			return
		}
		next(w, r)
	})
}

func (s *Server) isAdminUser(u *auth.User) bool {
	if !s.authEnabled() {
		return true
	}
	return u != nil && strings.EqualFold(u.Email, strings.TrimSpace(s.cfg.NotifyEmail))
}

func (s *Server) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuthOnly(func(w http.ResponseWriter, r *http.Request) {
		if !s.isAdminUser(auth.UserFromContext(r.Context())) {
			writeError(w, http.StatusForbidden, "Admin access required")
			return
		}
		next(w, r)
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	approval := "approved"
	isAdmin := false
	if s.authEnabled() && u != nil {
		approval = s.getUserApprovalStatus(r.Context(), u.Email)
		isAdmin = s.isAdminUser(u)
	} else if !s.authEnabled() {
		isAdmin = true
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"auth_enabled":    s.authEnabled(),
		"user":            u,
		"approval_status": approval,
		"is_admin":        isAdmin,
	})
}

func (s *Server) userIDPtr(r *http.Request) *string {
	u := auth.UserFromContext(r.Context())
	if u == nil || u.ID == "" {
		return nil
	}
	return &u.ID
}

func (s *Server) ownsConversation(ctx context.Context, convID string, user *auth.User) bool {
	if !s.authEnabled() || user == nil {
		return true
	}
	var exists bool
	_ = s.db.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2)`, convID, user.ID).Scan(&exists)
	return exists
}

func (s *Server) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" {
			origin = "*"
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok",
		"time":   time.Now().UTC(),
	})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	dbOK := s.db != nil && s.db.Pool.Ping(r.Context()) == nil
	writeJSON(w, http.StatusOK, map[string]any{
		"database_connected": dbOK,
		"gemini_configured":  s.provider.IsConfigured(),
		"auth_enabled":       s.authEnabled(),
		"gemini_model":       s.provider.DefaultModel(),
		"gemini_tts_model":   s.provider.DefaultTTSModel(),
		"gemini_tts_models": []string{
			"gemini-4-live",
			"gemini-3.8-flash-tts",
		},
		"available_models": []string{
			"gemini-4-hydrogen",
			"gemini-4-neon",
			"gemini-4-carbon",
			"gemini-4-argon",
			"gemini-4-live",
			"gemini-3.5-flash-lite",
		},
		"gemini_voices": []string{
			"Puck", "Aoede", "Kore", "Zephyr", "Charon", "Fenrir",
			"Leda", "Orus", "Callirrhoe", "Autonoe", "Achird", "Sulafat",
			"Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Gacrux",
		},
	})
}

func (s *Server) handleTTS(w http.ResponseWriter, r *http.Request) {
	if !s.provider.IsConfigured() {
		writeError(w, http.StatusBadRequest, "GEMINI_API_KEY is not configured in backend/.env")
		return
	}
	var req struct {
		Text           string `json:"text"`
		Voice          string `json:"voice"`
		Model          string `json:"model"`
		ConversationID string `json:"conversation_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Text = strings.TrimSpace(req.Text)
	if req.Text == "" {
		writeError(w, http.StatusBadRequest, "text is required")
		return
	}
	if len(req.Text) > 2500 {
		req.Text = req.Text[:2500]
	}

	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()

	prov := s.providerForRequest(r)
	if !prov.IsConfigured() {
		writeError(w, http.StatusBadRequest, "GEMINI_API_KEY is not configured. Add your key in Settings.")
		return
	}
	res, err := prov.SynthesizeSpeech(ctx, req.Text, req.Voice, req.Model)
	uid := s.userIDPtr(r)
	if err != nil {
		var convPtr *string
		if req.ConversationID != "" {
			convPtr = &req.ConversationID
		}
		ttsModel := req.Model
		if ttsModel == "" {
			ttsModel = prov.DefaultTTSModel()
		}
		_, _ = s.db.Pool.Exec(context.Background(), `
			INSERT INTO api_usage (user_id, conversation_id, provider, model, status, error_message)
			VALUES ($1, $2, 'gemini', $3, 'error', $4)
		`, uid, convPtr, ttsModel, truncateError(err.Error(), 300))
		if l := strings.ToLower(err.Error()); strings.Contains(l, "429") || strings.Contains(l, "quota") || strings.Contains(l, "rate limit") || strings.Contains(l, "resource_exhausted") {
			uidStr := ""
			if uid != nil {
				uidStr = *uid
			}
			go s.AlertQuotaExceeded(uidStr, ttsModel, err.Error())
		}
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	var convPtr *string
	if req.ConversationID != "" {
		convPtr = &req.ConversationID
	}
	_, _ = s.db.Pool.Exec(context.Background(), `
		INSERT INTO api_usage (user_id, conversation_id, provider, model, input_tokens, output_tokens, latency_ms, status)
		VALUES ($1, $2, 'gemini', $3, $4, $5, $6, 'ok')
	`, uid, convPtr, res.Model, res.InputTokens, res.OutputTokens, res.LatencyMs)
	if uid != nil {
		go s.AlertQuotaExceeded(*uid, res.Model, "")
	}

	mime := res.MimeType
	if mime == "" {
		mime = "audio/wav"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Header().Set("X-TTS-Model", res.Model)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(res.Audio)
}

func (s *Server) handleListModels(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	prov := s.provider
	if s.authEnabled() {
		if token := auth.ExtractBearerOrQuery(r); token != "" {
			if u, err := s.verifier.VerifyToken(ctx, token); err == nil && u != nil {
				prov = s.ResolveProviderForUser(ctx, u.ID)
			}
		}
	}
	models, err := prov.ListModels(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"models":            models,
		"default_model":     prov.DefaultModel(),
		"default_tts_model": prov.DefaultTTSModel(),
	})
}

func (s *Server) handleValidateProvider(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	prov := s.providerForRequest(r)
	if err := prov.ValidateConnection(ctx); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid": true,
		"model": prov.DefaultModel(),
	})
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	userID := "local"
	if u != nil && u.ID != "" {
		userID = u.ID
	}
	var preview, orPreview, prefModel, prefTTS string
	err := s.db.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(key_preview, ''), COALESCE(openrouter_key_preview, ''), COALESCE(preferred_model, ''), COALESCE(preferred_tts_model, '')
		FROM user_settings WHERE user_id = $1
	`, userID).Scan(&preview, &orPreview, &prefModel, &prefTTS)
	hasCustom := err == nil && preview != ""
	hasCustomOR := err == nil && orPreview != ""
	writeJSON(w, http.StatusOK, map[string]any{
		"has_custom_key":            hasCustom,
		"key_preview":               preview,
		"has_custom_openrouter_key": hasCustomOR,
		"openrouter_key_preview":    orPreview,
		"openrouter_platform_ready": s.cfg.OpenRouterAPIKey != "",
		"preferred_model":           prefModel,
		"preferred_tts_model":       prefTTS,
		"platform_configured":       s.provider.IsConfigured(),
		"email_alerts_ready":        s.notifier != nil && s.notifier.Enabled(),
	})
}

func (s *Server) handleSaveAPIKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		APIKey string `json:"api_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	key := strings.TrimSpace(req.APIKey)
	if len(key) < 12 {
		writeError(w, http.StatusBadRequest, "Please enter a valid Gemini API key.")
		return
	}
	u := auth.UserFromContext(r.Context())
	userID := "local"
	if u != nil && u.ID != "" {
		userID = u.ID
	}
	encrypted, err := s.cipher.Encrypt(key)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Failed to encrypt API key.")
		return
	}
	preview := crypto.MaskAPIKey(key)
	_, err = s.db.Pool.Exec(r.Context(), `
		INSERT INTO user_settings (user_id, encrypted_gemini_key, key_preview, updated_at)
		VALUES ($1, $2, $3, NOW())
		ON CONFLICT (user_id)
		DO UPDATE SET encrypted_gemini_key = EXCLUDED.encrypted_gemini_key, key_preview = EXCLUDED.key_preview, updated_at = NOW()
	`, userID, encrypted, preview)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Failed to save API key.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"has_custom_key": true,
		"key_preview":    preview,
	})
}

func (s *Server) handleDeleteAPIKey(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	userID := "local"
	if u != nil && u.ID != "" {
		userID = u.ID
	}
	_, _ = s.db.Pool.Exec(r.Context(), `
		UPDATE user_settings SET encrypted_gemini_key = '', key_preview = '', updated_at = NOW() WHERE user_id = $1
	`, userID)
	writeJSON(w, http.StatusOK, map[string]any{
		"has_custom_key": false,
		"key_preview":    "",
	})
}

func (s *Server) handleSaveOpenRouterKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		APIKey string `json:"api_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	key := strings.TrimSpace(req.APIKey)
	if len(key) < 12 {
		writeError(w, http.StatusBadRequest, "Please enter a valid OpenRouter API key (sk-or-...).")
		return
	}
	u := auth.UserFromContext(r.Context())
	userID := "local"
	if u != nil && u.ID != "" {
		userID = u.ID
	}
	encrypted, err := s.cipher.Encrypt(key)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Failed to encrypt OpenRouter key.")
		return
	}
	preview := crypto.MaskAPIKey(key)
	_, err = s.db.Pool.Exec(r.Context(), `
		INSERT INTO user_settings (user_id, encrypted_openrouter_key, openrouter_key_preview, updated_at)
		VALUES ($1, $2, $3, NOW())
		ON CONFLICT (user_id)
		DO UPDATE SET encrypted_openrouter_key = EXCLUDED.encrypted_openrouter_key, openrouter_key_preview = EXCLUDED.openrouter_key_preview, updated_at = NOW()
	`, userID, encrypted, preview)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Failed to save OpenRouter key.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"has_custom_openrouter_key": true,
		"openrouter_key_preview":    preview,
	})
}

func (s *Server) handleDeleteOpenRouterKey(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	userID := "local"
	if u != nil && u.ID != "" {
		userID = u.ID
	}
	_, _ = s.db.Pool.Exec(r.Context(), `
		UPDATE user_settings SET encrypted_openrouter_key = '', openrouter_key_preview = '', updated_at = NOW() WHERE user_id = $1
	`, userID)
	writeJSON(w, http.StatusOK, map[string]any{
		"has_custom_openrouter_key": false,
		"openrouter_key_preview":    "",
	})
}

func (s *Server) handleValidateOpenRouter(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	prov := s.providerForRequest(r)
	rp, ok := prov.(*ai.RouterProvider)
	if !ok {
		writeError(w, http.StatusBadRequest, "OpenRouter router unavailable")
		return
	}
	if err := rp.ValidateOpenRouter(ctx); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid": true,
		"model": s.cfg.OpenRouterModel,
	})
}

func generateApprovalToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func requestBaseURL(r *http.Request) string {
	proto := r.Header.Get("X-Forwarded-Proto")
	if proto == "" {
		if r.TLS != nil {
			proto = "https"
		} else {
			proto = "http"
		}
	}
	return proto + "://" + r.Host
}

func (s *Server) handleAuthNotify(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	if u == nil || u.Email == "" {
		writeJSON(w, http.StatusOK, map[string]bool{"sent": false})
		return
	}
	var req struct {
		Event string `json:"event"` // "signed up" or "signed in"
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	event := strings.TrimSpace(req.Event)
	if event == "" {
		event = "signed up"
	}

	isAdmin := strings.EqualFold(u.Email, strings.TrimSpace(s.cfg.NotifyEmail))
	initialStatus := "pending"
	if isAdmin {
		initialStatus = "approved"
	}
	token := generateApprovalToken()

	tag, err := s.db.Pool.Exec(r.Context(), `
		INSERT INTO users (email, name, approval_status, approval_token)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (email) DO NOTHING
	`, u.Email, u.Name, initialStatus, token)
	isNew := err == nil && tag.RowsAffected() > 0

	var currentStatus, storedToken string
	_ = s.db.Pool.QueryRow(r.Context(), `
		SELECT approval_status, approval_token FROM users WHERE LOWER(email) = LOWER($1)
	`, u.Email).Scan(&currentStatus, &storedToken)

	if storedToken == "" && !isAdmin {
		storedToken = token
		_, _ = s.db.Pool.Exec(r.Context(), `UPDATE users SET approval_token = $1 WHERE LOWER(email) = LOWER($2)`, storedToken, u.Email)
	}

	if !isAdmin && (isNew || (currentStatus == "pending" && event == "signed up")) {
		base := requestBaseURL(r)
		approveURL := fmt.Sprintf("%s/api/admin/approve?token=%s&action=approve", base, storedToken)
		rejectURL := fmt.Sprintf("%s/api/admin/approve?token=%s&action=reject", base, storedToken)
		go func(name, email, ev, aURL, rURL string) {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			if err := s.notifier.SendNewUserAlert(ctx, name, email, ev, aURL, rURL); err != nil {
				fmt.Printf("new user email alert error: %v\n", err)
			}
		}(u.Name, u.Email, event, approveURL, rejectURL)
		writeJSON(w, http.StatusOK, map[string]any{
			"sent":            s.notifier.Enabled(),
			"is_new":          isNew,
			"approval_status": currentStatus,
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"sent":            false,
		"is_new":          isNew,
		"approval_status": currentStatus,
	})
}

func (s *Server) handleAdminApprove(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	action := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("action")))
	if token == "" || (action != "approve" && action != "reject") {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`<h2>Invalid approval link.</h2>`))
		return
	}
	newStatus := "approved"
	badgeColor := "#10b981"
	heading := "Access Approved"
	desc := "can now sign in and use AI ARENA."
	if action == "reject" {
		newStatus = "rejected"
		badgeColor = "#ef4444"
		heading = "Access Rejected"
		desc = "has been denied access to AI ARENA."
	}

	var email, name string
	err := s.db.Pool.QueryRow(r.Context(), `
		UPDATE users SET approval_status = $1 WHERE approval_token = $2
		RETURNING email, name
	`, newStatus, token).Scan(&email, &name)
	if err != nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`<h2>Approval link expired or not found.</h2>`))
		return
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	html := fmt.Sprintf(`<!doctype html><html><head><meta charset="utf-8"><title>%s — AI ARENA</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#080b12;color:#f1f5f9;font-family:Inter,Arial,sans-serif;">
  <div style="max-width:440px;padding:32px;background:#0f1420;border:1px solid rgba(148,163,184,0.2);border-radius:16px;text-align:center;">
    <div style="display:inline-block;padding:6px 14px;border-radius:999px;background:%s22;color:%s;font-size:12px;font-weight:600;margin-bottom:16px;">%s</div>
    <h1 style="margin:0 0 10px;font-size:22px;">%s</h1>
    <p style="margin:0;color:#94a3b8;font-size:14px;line-height:1.6;"><strong>%s</strong> (%s) %s</p>
  </div>
</body></html>`, heading, badgeColor, badgeColor, strings.ToUpper(newStatus), heading, name, email, desc)
	_, _ = w.Write([]byte(html))
}

func (s *Server) handleDashboardStats(w http.ResponseWriter, r *http.Request) {
	var stats models.DashboardStats
	ctx := r.Context()
	u := auth.UserFromContext(ctx)
	if s.authEnabled() && u != nil {
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE user_id = $1`, u.ID).Scan(&stats.TotalConversations)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE status = 'running' AND user_id = $1`, u.ID).Scan(&stats.RunningCount)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents WHERE is_preset = TRUE OR user_id = $1`, u.ID).Scan(&stats.ActiveAgents)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1`, u.ID).Scan(&stats.TotalMessages)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0) FROM api_usage WHERE user_id = $1`, u.ID).
			Scan(&stats.APIRequestsUsed, &stats.TotalInputTokens, &stats.TotalOutputTokens)
	} else {
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations`).Scan(&stats.TotalConversations)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE status = 'running'`).Scan(&stats.RunningCount)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents`).Scan(&stats.ActiveAgents)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM messages`).Scan(&stats.TotalMessages)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0) FROM api_usage`).
			Scan(&stats.APIRequestsUsed, &stats.TotalInputTokens, &stats.TotalOutputTokens)
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleAnalytics(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	u := auth.UserFromContext(ctx)
	var stats models.DashboardStats
	recent := []models.APIUsage{}
	if s.authEnabled() && u != nil {
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE user_id = $1`, u.ID).Scan(&stats.TotalConversations)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE status = 'running' AND user_id = $1`, u.ID).Scan(&stats.RunningCount)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents WHERE is_preset = TRUE OR user_id = $1`, u.ID).Scan(&stats.ActiveAgents)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1`, u.ID).Scan(&stats.TotalMessages)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0) FROM api_usage WHERE user_id = $1`, u.ID).
			Scan(&stats.APIRequestsUsed, &stats.TotalInputTokens, &stats.TotalOutputTokens)
		rows, err := s.db.Pool.Query(ctx, `
			SELECT id, conversation_id, agent_id, provider, model, input_tokens, output_tokens, latency_ms, status, error_message, created_at
			FROM api_usage WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50
		`, u.ID)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var item models.APIUsage
				if err := rows.Scan(&item.ID, &item.ConversationID, &item.AgentID, &item.Provider, &item.Model, &item.InputTokens, &item.OutputTokens, &item.LatencyMs, &item.Status, &item.ErrorMessage, &item.CreatedAt); err == nil {
					recent = append(recent, item)
				}
			}
		}
	} else {
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations`).Scan(&stats.TotalConversations)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM conversations WHERE status = 'running'`).Scan(&stats.RunningCount)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents`).Scan(&stats.ActiveAgents)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM messages`).Scan(&stats.TotalMessages)
		_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0) FROM api_usage`).
			Scan(&stats.APIRequestsUsed, &stats.TotalInputTokens, &stats.TotalOutputTokens)
		rows, err := s.db.Pool.Query(ctx, `
			SELECT id, conversation_id, agent_id, provider, model, input_tokens, output_tokens, latency_ms, status, error_message, created_at
			FROM api_usage ORDER BY created_at DESC LIMIT 50
		`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var item models.APIUsage
				if err := rows.Scan(&item.ID, &item.ConversationID, &item.AgentID, &item.Provider, &item.Model, &item.InputTokens, &item.OutputTokens, &item.LatencyMs, &item.Status, &item.ErrorMessage, &item.CreatedAt); err == nil {
					recent = append(recent, item)
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"summary":      stats,
		"recent_usage": recent,
		"model":        s.provider.DefaultModel(),
	})
}

func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	query := `
		SELECT id, user_id, name, role, avatar, accent_color, provider, model, personality, system_instructions, response_style, temperature, max_tokens, is_preset, created_at, updated_at
		FROM agents`
	var args []any
	if s.authEnabled() && u != nil {
		query += ` WHERE is_preset = TRUE OR user_id = $1`
		args = append(args, u.ID)
	}
	query += ` ORDER BY is_preset DESC, created_at ASC`

	rows, err := s.db.Pool.Query(r.Context(), query, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	agents := []models.Agent{}
	for rows.Next() {
		var a models.Agent
		if err := rows.Scan(
			&a.ID, &a.UserID, &a.Name, &a.Role, &a.Avatar, &a.AccentColor, &a.Provider, &a.Model,
			&a.Personality, &a.SystemInstructions, &a.ResponseStyle, &a.Temperature, &a.MaxTokens, &a.IsPreset, &a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		agents = append(agents, a)
	}
	writeJSON(w, http.StatusOK, agents)
}

func (s *Server) handleCreateAgent(w http.ResponseWriter, r *http.Request) {
	var req models.Agent
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.SystemInstructions = strings.TrimSpace(req.SystemInstructions)
	if req.Name == "" || req.SystemInstructions == "" {
		writeError(w, http.StatusBadRequest, "name and system_instructions are required")
		return
	}
	if req.Model == "" {
		req.Model = s.provider.DefaultModel()
	}
	if req.Provider == "" {
		req.Provider = "gemini"
	}
	if req.AccentColor == "" {
		req.AccentColor = "blue"
	}
	if req.ResponseStyle == "" {
		req.ResponseStyle = "analytical"
	}
	if req.Avatar == "" {
		req.Avatar = "bot"
	}
	if req.MaxTokens <= 0 {
		req.MaxTokens = 1024
	}

	uid := s.userIDPtr(r)
	req.UserID = uid
	err := s.db.Pool.QueryRow(r.Context(), `
		INSERT INTO agents (user_id, name, role, avatar, accent_color, provider, model, personality, system_instructions, response_style, temperature, max_tokens, is_preset)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,FALSE)
		RETURNING id, created_at, updated_at
	`, uid, req.Name, req.Role, req.Avatar, req.AccentColor, req.Provider, req.Model, req.Personality, req.SystemInstructions, req.ResponseStyle, req.Temperature, req.MaxTokens).
		Scan(&req.ID, &req.CreatedAt, &req.UpdatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, req)
}

func (s *Server) handleUpdateAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req models.Agent
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	u := auth.UserFromContext(r.Context())
	var err error
	if s.authEnabled() && u != nil {
		_, err = s.db.Pool.Exec(r.Context(), `
			UPDATE agents
			SET name=$1, role=$2, accent_color=$3, model=$4, personality=$5, system_instructions=$6, response_style=$7, temperature=$8, max_tokens=$9, updated_at=NOW()
			WHERE id=$10 AND (user_id=$11 OR is_preset=TRUE)
		`, req.Name, req.Role, req.AccentColor, req.Model, req.Personality, req.SystemInstructions, req.ResponseStyle, req.Temperature, req.MaxTokens, id, u.ID)
	} else {
		_, err = s.db.Pool.Exec(r.Context(), `
			UPDATE agents
			SET name=$1, role=$2, accent_color=$3, model=$4, personality=$5, system_instructions=$6, response_style=$7, temperature=$8, max_tokens=$9, updated_at=NOW()
			WHERE id=$10
		`, req.Name, req.Role, req.AccentColor, req.Model, req.Personality, req.SystemInstructions, req.ResponseStyle, req.Temperature, req.MaxTokens, id)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	req.ID = id
	writeJSON(w, http.StatusOK, req)
}

func (s *Server) handleDeleteAgent(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	u := auth.UserFromContext(r.Context())
	var err error
	if s.authEnabled() && u != nil {
		_, err = s.db.Pool.Exec(r.Context(), `DELETE FROM agents WHERE id = $1 AND user_id = $2 AND is_preset = FALSE`, id, u.ID)
	} else {
		_, err = s.db.Pool.Exec(r.Context(), `DELETE FROM agents WHERE id = $1`, id)
	}
	if err != nil {
		writeError(w, http.StatusConflict, "Cannot delete an agent that is used in an existing conversation.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleListConversations(w http.ResponseWriter, r *http.Request) {
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
	u := auth.UserFromContext(r.Context())
	query := `
		SELECT c.id, c.title, c.topic, c.mode, c.status, c.agent_a_id, c.agent_b_id, c.current_round, c.max_rounds, c.current_turn, c.summary, c.error_message, c.created_at, c.updated_at,
		       a.name, a.role, a.accent_color, a.model,
		       b.name, b.role, b.accent_color, b.model,
		       (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id),
		       (SELECT COALESCE(SUM(input_tokens), 0) FROM api_usage u WHERE u.conversation_id = c.id),
		       (SELECT COALESCE(SUM(output_tokens), 0) FROM api_usage u WHERE u.conversation_id = c.id),
		       (SELECT COUNT(*) FROM api_usage u WHERE u.conversation_id = c.id)
		FROM conversations c
		JOIN agents a ON a.id = c.agent_a_id
		JOIN agents b ON b.id = c.agent_b_id
	`
	var conditions []string
	var args []any
	if s.authEnabled() && u != nil {
		args = append(args, u.ID)
		conditions = append(conditions, fmt.Sprintf("c.user_id = $%d", len(args)))
	}
	if statusFilter != "" && statusFilter != "all" {
		args = append(args, statusFilter)
		conditions = append(conditions, fmt.Sprintf("c.status = $%d", len(args)))
	}
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}
	query += ` ORDER BY c.updated_at DESC`

	rows, err := s.db.Pool.Query(r.Context(), query, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer rows.Close()

	convs := []models.Conversation{}
	for rows.Next() {
		var c models.Conversation
		var a, b models.Agent
		if err := rows.Scan(
			&c.ID, &c.Title, &c.Topic, &c.Mode, &c.Status, &c.AgentAID, &c.AgentBID,
			&c.CurrentRound, &c.MaxRounds, &c.CurrentTurn, &c.Summary, &c.ErrorMessage, &c.CreatedAt, &c.UpdatedAt,
			&a.Name, &a.Role, &a.AccentColor, &a.Model,
			&b.Name, &b.Role, &b.AccentColor, &b.Model,
			&c.MessageCount, &c.InputTokens, &c.OutputTokens, &c.APIRequests,
		); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		a.ID = c.AgentAID
		b.ID = c.AgentBID
		c.AgentA = &a
		c.AgentB = &b
		convs = append(convs, c)
	}
	writeJSON(w, http.StatusOK, convs)
}

type createConversationRequest struct {
	Title               string `json:"title"`
	Topic               string `json:"topic"`
	Mode                string `json:"mode"`
	AgentAID            string `json:"agent_a_id"`
	AgentBID            string `json:"agent_b_id"`
	MaxRounds           int    `json:"max_rounds"`
	MaxOutputTokens     int    `json:"max_output_tokens"`
	ResponseTimeoutSec  int    `json:"response_timeout_sec"`
	AutoContinue        bool   `json:"auto_continue"`
	EnableSummary       bool   `json:"enable_summary"`
	StopOnAgreement     bool   `json:"stop_on_agreement"`
	AllowHumanIntervene bool   `json:"allow_human_intervene"`
	MaxRequests         int    `json:"max_requests"`
	AutoStart           bool   `json:"auto_start"`
}

func (s *Server) handleCreateConversation(w http.ResponseWriter, r *http.Request) {
	var req createConversationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	req.Topic = strings.TrimSpace(req.Topic)
	if len(req.Title) > 150 {
		req.Title = req.Title[:150]
	}
	if len(req.Topic) > 2000 {
		req.Topic = req.Topic[:2000]
	}
	if req.Mode == "" {
		req.Mode = "debate"
	}
	if req.Mode == "natural_chat" && req.Title == "" {
		req.Title = "Blind Human Chat"
	}
	if req.AgentAID == "" || req.AgentBID == "" || req.Title == "" || (req.Mode != "natural_chat" && req.Topic == "") {
		writeError(w, http.StatusBadRequest, "title, agents, and topic (unless mode is natural_chat) are required")
		return
	}
	if req.MaxRounds < 0 {
		req.MaxRounds = 0
	}
	if req.MaxRounds > 25 {
		req.MaxRounds = 25
	}
	if req.MaxOutputTokens <= 0 {
		req.MaxOutputTokens = 1024
	}
	if req.MaxOutputTokens < 64 {
		req.MaxOutputTokens = 64
	}
	if req.MaxOutputTokens > 4096 {
		req.MaxOutputTokens = 4096
	}
	if req.ResponseTimeoutSec <= 0 {
		req.ResponseTimeoutSec = 60
	}
	if req.ResponseTimeoutSec < 10 {
		req.ResponseTimeoutSec = 10
	}
	if req.ResponseTimeoutSec > 120 {
		req.ResponseTimeoutSec = 120
	}
	if req.MaxRounds == 0 {
		// Unlimited rounds mode: no artificial request cap; stops only on real quota/manual stop
		req.MaxRequests = 0
		req.AutoContinue = true
	} else {
		if req.MaxRequests <= 0 {
			req.MaxRequests = 30
		}
		if req.MaxRequests > 60 {
			req.MaxRequests = 60
		}
	}

	uid := s.userIDPtr(r)
	autoResumeEnabled := req.MaxRounds == 0
	var id string
	err := s.db.Pool.QueryRow(r.Context(), `
		INSERT INTO conversations (user_id, title, topic, mode, status, agent_a_id, agent_b_id, current_round, max_rounds, current_turn, auto_resume_enabled)
		VALUES ($1, $2, $3, $4, 'idle', $5, $6, 0, $7, 'A', $8)
		RETURNING id
	`, uid, req.Title, req.Topic, req.Mode, req.AgentAID, req.AgentBID, req.MaxRounds, autoResumeEnabled).Scan(&id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	_, _ = s.db.Pool.Exec(r.Context(), `
		INSERT INTO conversation_settings (conversation_id, max_rounds, max_output_tokens, response_timeout_sec, auto_continue, enable_summary, stop_on_agreement, allow_human_intervene, max_requests)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`, id, req.MaxRounds, req.MaxOutputTokens, req.ResponseTimeoutSec, req.AutoContinue, req.EnableSummary, req.StopOnAgreement, req.AllowHumanIntervene, req.MaxRequests)

	if req.AutoStart && s.providerForRequest(r).IsConfigured() {
		_ = s.orch.Start(id)
	}

	writeJSON(w, http.StatusCreated, map[string]string{"id": id})
}

func (s *Server) handleGetConversation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	ctx := r.Context()
	if !s.ownsConversation(ctx, id, auth.UserFromContext(ctx)) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	var c models.Conversation
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, title, topic, mode, status, agent_a_id, agent_b_id, current_round, max_rounds, current_turn, summary, error_message, auto_resume_enabled, auto_resume_after, created_at, updated_at
		FROM conversations WHERE id = $1
	`, id).Scan(
		&c.ID, &c.Title, &c.Topic, &c.Mode, &c.Status, &c.AgentAID, &c.AgentBID,
		&c.CurrentRound, &c.MaxRounds, &c.CurrentTurn, &c.Summary, &c.ErrorMessage, &c.AutoResumeEnabled, &c.AutoResumeAfter, &c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}

	c.AgentA = s.fetchAgent(ctx, c.AgentAID)
	c.AgentB = s.fetchAgent(ctx, c.AgentBID)

	var st models.ConversationSettings
	if err := s.db.Pool.QueryRow(ctx, `
		SELECT conversation_id, max_rounds, max_output_tokens, response_timeout_sec, auto_continue, enable_summary, stop_on_agreement, allow_human_intervene, max_requests
		FROM conversation_settings WHERE conversation_id = $1
	`, id).Scan(&st.ConversationID, &st.MaxRounds, &st.MaxOutputTokens, &st.ResponseTimeoutSec, &st.AutoContinue, &st.EnableSummary, &st.StopOnAgreement, &st.AllowHumanIntervene, &st.MaxRequests); err == nil {
		c.Settings = &st
	}

	_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM messages WHERE conversation_id = $1`, id).Scan(&c.MessageCount)
	_ = s.db.Pool.QueryRow(ctx, `SELECT COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), COUNT(*) FROM api_usage WHERE conversation_id = $1`, id).
		Scan(&c.InputTokens, &c.OutputTokens, &c.APIRequests)

	rows, err := s.db.Pool.Query(ctx, `
		SELECT id, conversation_id, agent_id, sender_role, sender_name, model, round_number, sequence_number, content, input_tokens, output_tokens, latency_ms, created_at
		FROM messages WHERE conversation_id = $1 ORDER BY sequence_number ASC
	`, id)
	messages := []models.Message{}
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var m models.Message
			if err := rows.Scan(&m.ID, &m.ConversationID, &m.AgentID, &m.SenderRole, &m.SenderName, &m.Model, &m.RoundNumber, &m.SequenceNumber, &m.Content, &m.InputTokens, &m.OutputTokens, &m.LatencyMs, &m.CreatedAt); err == nil {
				messages = append(messages, m)
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"conversation": c,
		"messages":     messages,
	})
}

func (s *Server) fetchAgent(ctx context.Context, id string) *models.Agent {
	var a models.Agent
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, name, role, avatar, accent_color, provider, model, personality, system_instructions, response_style, temperature, max_tokens, is_preset, created_at, updated_at
		FROM agents WHERE id = $1
	`, id).Scan(&a.ID, &a.Name, &a.Role, &a.Avatar, &a.AccentColor, &a.Provider, &a.Model, &a.Personality, &a.SystemInstructions, &a.ResponseStyle, &a.Temperature, &a.MaxTokens, &a.IsPreset, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return nil
	}
	return &a
}

func (s *Server) handleDeleteConversation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	_ = s.orch.Stop(id)
	_, err := s.db.Pool.Exec(r.Context(), `DELETE FROM conversations WHERE id = $1`, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleStartConversation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	if !s.providerForRequest(r).IsConfigured() {
		writeError(w, http.StatusBadRequest, "GEMINI_API_KEY is not configured. Add your key in Settings.")
		return
	}
	if err := s.orch.Start(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "running"})
}

func (s *Server) handlePauseConversation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	if err := s.orch.Pause(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "paused"})
}

func (s *Server) handleStopConversation(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	if err := s.orch.Stop(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "completed"})
}

func (s *Server) handleIntervene(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	var req struct {
		Content string `json:"content"`
		Target  string `json:"target"` // "both", "agent_a", "agent_b"
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Content) == "" {
		writeError(w, http.StatusBadRequest, "content is required")
		return
	}

	var seq int
	var round int
	_ = s.db.Pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(sequence_number), 0) + 1 FROM messages WHERE conversation_id = $1`, id).Scan(&seq)
	_ = s.db.Pool.QueryRow(r.Context(), `SELECT GREATEST(current_round, 1) FROM conversations WHERE id = $1`, id).Scan(&round)

	senderName := "Human Moderator"
	if req.Target == "agent_a" {
		senderName = "Human → Agent A"
	} else if req.Target == "agent_b" {
		senderName = "Human → Agent B"
	}

	var msg models.Message
	err := s.db.Pool.QueryRow(r.Context(), `
		INSERT INTO messages (conversation_id, sender_role, sender_name, round_number, sequence_number, content)
		VALUES ($1, 'human', $2, $3, $4, $5)
		RETURNING id, conversation_id, agent_id, sender_role, sender_name, model, round_number, sequence_number, content, input_tokens, output_tokens, latency_ms, created_at
	`, id, senderName, round, seq, strings.TrimSpace(req.Content)).Scan(
		&msg.ID, &msg.ConversationID, &msg.AgentID, &msg.SenderRole, &msg.SenderName, &msg.Model,
		&msg.RoundNumber, &msg.SequenceNumber, &msg.Content, &msg.InputTokens, &msg.OutputTokens, &msg.LatencyMs, &msg.CreatedAt,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if req.Target == "agent_a" {
		_, _ = s.db.Pool.Exec(r.Context(), `UPDATE conversations SET current_turn = 'A', updated_at = NOW() WHERE id = $1`, id)
	} else if req.Target == "agent_b" {
		_, _ = s.db.Pool.Exec(r.Context(), `UPDATE conversations SET current_turn = 'B', updated_at = NOW() WHERE id = $1`, id)
	}

	s.hub.Broadcast(ws.Event{
		Type:           "message_created",
		ConversationID: id,
		Payload:        msg,
	})
	writeJSON(w, http.StatusCreated, msg)
}

func (s *Server) handleExportMarkdown(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !s.ownsConversation(r.Context(), id, auth.UserFromContext(r.Context())) {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}
	var title, topic, mode, status, summary string
	if err := s.db.Pool.QueryRow(r.Context(), `SELECT title, topic, mode, status, summary FROM conversations WHERE id = $1`, id).
		Scan(&title, &topic, &mode, &status, &summary); err != nil {
		writeError(w, http.StatusNotFound, "conversation not found")
		return
	}

	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n**Topic:** %s\n**Mode:** %s\n**Status:** %s\n\n---\n\n", title, topic, mode, status)

	rows, err := s.db.Pool.Query(r.Context(), `
		SELECT sender_name, round_number, content, created_at FROM messages WHERE conversation_id = $1 ORDER BY sequence_number ASC
	`, id)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var name, content string
			var round int
			var ts time.Time
			if err := rows.Scan(&name, &round, &content, &ts); err == nil {
				fmt.Fprintf(&b, "### %s (Round %d)\n\n%s\n\n", name, round, content)
			}
		}
	}
	if summary != "" {
		fmt.Fprintf(&b, "---\n\n# AI-Generated Final Summary\n\n%s\n", summary)
	}

	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"ai-arena-%s.md\"", id[:8]))
	_, _ = w.Write([]byte(b.String()))
}

func (s *Server) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	convID := r.URL.Query().Get("conversation_id")
	if s.authEnabled() {
		token := auth.ExtractBearerOrQuery(r)
		user, err := s.verifier.VerifyToken(r.Context(), token)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "Unauthorized WebSocket connection")
			return
		}
		if convID != "" && !s.ownsConversation(r.Context(), convID, user) {
			writeError(w, http.StatusForbidden, "Forbidden")
			return
		}
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.hub.Register(conn, convID)
	defer s.hub.Unregister(conn)

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}
}

func (s *Server) SendDailyUsageReportNow(ctx context.Context) error {
	if s.notifier == nil || !s.notifier.Enabled() {
		return nil
	}
	limit := s.cfg.DailyRequestLimit
	if limit <= 0 {
		limit = 500
	}
	nowUTC := time.Now().UTC()
	dayStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)

	rows, err := s.db.Pool.Query(ctx, `
		SELECT COALESCE(NULLIF(u.user_id, ''), 'anonymous'),
		       u.model,
		       COUNT(*)::int,
		       COALESCE(SUM(u.input_tokens), 0)::int,
		       COALESCE(SUM(u.output_tokens), 0)::int
		FROM api_usage u
		WHERE u.created_at >= $1
		GROUP BY COALESCE(NULLIF(u.user_id, ''), 'anonymous'), u.model
		ORDER BY COUNT(*) DESC
	`, dayStart)
	if err != nil {
		return err
	}
	defer rows.Close()

	var report []notify.UserModelUsageRow
	for rows.Next() {
		var userID, model string
		var reqs, inTok, outTok int
		if err := rows.Scan(&userID, &model, &reqs, &inTok, &outTok); err != nil {
			continue
		}
		label := userID
		if userID != "anonymous" {
			var email, name string
			if err := s.db.Pool.QueryRow(ctx, `SELECT email, name FROM neon_auth."user" WHERE id = $1`, userID).Scan(&email, &name); err == nil && email != "" {
				if name != "" {
					label = fmt.Sprintf("%s (%s)", name, email)
				} else {
					label = email
				}
			}
		}
		pct := 0.0
		rem := 0
		modelLimit := s.getModelRPDLimit(ctx, model)
		if modelLimit > 0 {
			pct = (float64(reqs) / float64(modelLimit)) * 100
			rem = modelLimit - reqs
			if rem < 0 {
				rem = 0
			}
		}
		report = append(report, notify.UserModelUsageRow{
			UserLabel:    label,
			Model:        model,
			Requests:     reqs,
			InputTokens:  inTok,
			OutputTokens: outTok,
			DailyLimit:   modelLimit,
			PercentUsed:  pct,
			Remaining:    rem,
		})
	}

	return s.notifier.SendDailyUsageReport(ctx, dayStart.Format("2006-01-02"), report)
}

func (s *Server) handleSendDailyReport(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFromContext(r.Context())
	if s.authEnabled() && (u == nil || !strings.EqualFold(u.Email, strings.TrimSpace(s.cfg.NotifyEmail))) {
		writeError(w, http.StatusForbidden, "Admin only")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := s.SendDailyUsageReportNow(ctx); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"sent":  s.notifier.Enabled(),
		"to":    s.cfg.NotifyEmail,
		"limit": s.cfg.DailyRequestLimit,
	})
}

func (s *Server) StartDailyUsageReporter(ctx context.Context) {
	defer func() {
		if rec := recover(); rec != nil {
			fmt.Printf("daily reporter panic recovered: %v\n", rec)
		}
	}()
	hour := s.cfg.DailyReportHourUTC
	if hour < 0 || hour > 23 {
		hour = 14
	}
	for {
		now := time.Now().UTC()
		next := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, time.UTC)
		if !next.After(now) {
			next = next.Add(24 * time.Hour)
		}
		wait := time.Until(next)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
			rCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
			if err := s.SendDailyUsageReportNow(rCtx); err != nil {
				fmt.Printf("daily usage report error: %v\n", err)
			}
			cancel()
		}
	}
}

// StartAutoResumeScheduler sleeps without querying PostgreSQL while idle so Neon
// can scale to zero. It checks once on startup, wakes immediately when a
// conversation is scheduled for auto-resume, and sleeps until the earliest due time.
func (s *Server) StartAutoResumeScheduler(ctx context.Context) {
	defer func() {
		if rec := recover(); rec != nil {
			fmt.Printf("auto-resume scheduler panic recovered: %v\n", rec)
		}
	}()

	consecutiveErrs := 0
	for {
		s.resumeDueConversations(ctx)
		nextAt, err := s.nextAutoResumeTime(ctx)
		if err != nil {
			consecutiveErrs++
			fmt.Printf("auto-resume check error (%d/3): %v\n", consecutiveErrs, err)
			if consecutiveErrs < 3 {
				select {
				case <-ctx.Done():
					return
				case <-s.autoResumeWake:
				case <-time.After(10 * time.Second):
				}
				continue
			}
			// Back off silently until a new quota pause wakes us.
			consecutiveErrs = 0
		} else {
			consecutiveErrs = 0
		}

		if nextAt == nil {
			// Nothing pending: wait silently until a quota pause schedules a resume.
			select {
			case <-ctx.Done():
				return
			case <-s.autoResumeWake:
			}
			continue
		}

		wait := time.Until(*nextAt)
		if wait <= 0 {
			wait = 1 * time.Second
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-s.autoResumeWake:
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
		case <-timer.C:
		}
	}
}

func (s *Server) nextAutoResumeTime(ctx context.Context) (*time.Time, error) {
	var nextAt *time.Time
	err := s.db.Pool.QueryRow(ctx, `
		SELECT MIN(auto_resume_after)
		FROM conversations
		WHERE status = 'paused'
		  AND auto_resume_enabled = TRUE
		  AND auto_resume_after IS NOT NULL
	`).Scan(&nextAt)
	if err != nil {
		return nil, err
	}
	return nextAt, nil
}

func (s *Server) resumeDueConversations(ctx context.Context) {
	rows, err := s.db.Pool.Query(ctx, `
		SELECT c.id, c.title, a.model, b.model
		FROM conversations c
		JOIN agents a ON a.id = c.agent_a_id
		JOIN agents b ON b.id = c.agent_b_id
		WHERE c.status = 'paused'
		  AND c.auto_resume_enabled = TRUE
		  AND c.auto_resume_after IS NOT NULL
		  AND c.auto_resume_after <= NOW()
	`)
	if err != nil {
		return
	}
	type dueConv struct {
		id, title, modelA, modelB string
	}
	var list []dueConv
	for rows.Next() {
		var d dueConv
		if err := rows.Scan(&d.id, &d.title, &d.modelA, &d.modelB); err == nil {
			list = append(list, d)
		}
	}
	rows.Close()

	for _, d := range list {
		// Clear auto_resume_after first so we don't double-trigger on the next tick
		_, _ = s.db.Pool.Exec(ctx, `UPDATE conversations SET auto_resume_after = NULL WHERE id = $1`, d.id)

		// Send email BEFORE restarting the conversation
		if s.notifier != nil && s.notifier.Enabled() {
			eCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
			modelsLabel := fmt.Sprintf("%s vs %s", d.modelA, d.modelB)
			if err := s.notifier.SendAutoResumeAlert(eCtx, d.title, d.id, time.Now().UTC().Format("2006-01-02 15:04 UTC"), modelsLabel); err != nil {
				fmt.Printf("auto-resume email error [%s]: %v\n", d.id, err)
			}
			cancel()
		}

		// Restart the conversation autonomously
		if err := s.orch.Start(d.id); err != nil {
			fmt.Printf("auto-resume start error [%s]: %v\n", d.id, err)
		}
	}
}

// AlertQuotaExceeded emails the admin immediately if a user hits a Gemini 429/quota error
// (reason != "") OR exceeds DAILY_REQUEST_LIMIT for that model today (reason == "").
func (s *Server) AlertQuotaExceeded(userID, model, reason string) {
	if s.notifier == nil || !s.notifier.Enabled() {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	nowUTC := time.Now().UTC()
	dayStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)

	var usedToday int
	if userID != "" {
		_ = s.db.Pool.QueryRow(ctx, `
			SELECT COUNT(*)::int FROM api_usage WHERE user_id = $1 AND model = $2 AND created_at >= $3
		`, userID, model, dayStart).Scan(&usedToday)
	} else {
		_ = s.db.Pool.QueryRow(ctx, `
			SELECT COUNT(*)::int FROM api_usage WHERE model = $1 AND created_at >= $2
		`, model, dayStart).Scan(&usedToday)
	}

	limit := s.getModelRPDLimit(ctx, model)

	// If called after a successful request (empty reason), only alert when limit is reached/exceeded
	if reason == "" {
		if limit <= 0 || usedToday < limit {
			return
		}
		reason = fmt.Sprintf("Model daily limit reached (%d / %d RPD today)", usedToday, limit)
	}

	userLabel := "Unknown / Anonymous"
	if userID != "" {
		userLabel = userID
		var email, name string
		if err := s.db.Pool.QueryRow(ctx, `SELECT email, name FROM neon_auth."user" WHERE id = $1`, userID).Scan(&email, &name); err == nil && email != "" {
			if name != "" {
				userLabel = fmt.Sprintf("%s (%s)", name, email)
			} else {
				userLabel = email
			}
		}
	}

	if err := s.notifier.SendQuotaExceededAlert(ctx, userLabel, model, reason, usedToday, limit); err != nil {
		fmt.Printf("quota alert email error: %v\n", err)
	}
}

func (s *Server) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	nowUTC := time.Now().UTC()
	dayStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)
	limit := s.cfg.DailyRequestLimit
	if limit <= 0 {
		limit = 500
	}

	type adminUserRow struct {
		Email          string    `json:"email"`
		Name           string    `json:"name"`
		ApprovalStatus string    `json:"approval_status"`
		CreatedAt      time.Time `json:"created_at"`
		TotalRequests  int       `json:"total_requests"`
		RequestsToday  int       `json:"requests_today"`
		TokensToday    int       `json:"tokens_today"`
		Conversations  int       `json:"conversations"`
		HasCustomKey   bool      `json:"has_custom_key"`
		IsAdmin        bool      `json:"is_admin"`
	}

	rows, err := s.db.Pool.Query(ctx, `
		SELECT email, name, approval_status, created_at FROM users ORDER BY created_at DESC
	`)
	users := []adminUserRow{}
	pendingCount, approvedCount, rejectedCount := 0, 0, 0
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var u adminUserRow
			if err := rows.Scan(&u.Email, &u.Name, &u.ApprovalStatus, &u.CreatedAt); err != nil {
				continue
			}
			u.IsAdmin = strings.EqualFold(u.Email, strings.TrimSpace(s.cfg.NotifyEmail))
			switch u.ApprovalStatus {
			case "pending":
				pendingCount++
			case "rejected":
				rejectedCount++
			default:
				approvedCount++
			}
			// Join Neon Auth user id if present
			var authID string
			_ = s.db.Pool.QueryRow(ctx, `SELECT id FROM neon_auth."user" WHERE LOWER(email) = LOWER($1)`, u.Email).Scan(&authID)
			if authID != "" {
				_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*)::int FROM api_usage WHERE user_id = $1`, authID).Scan(&u.TotalRequests)
				_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*)::int, COALESCE(SUM(input_tokens + output_tokens), 0)::int FROM api_usage WHERE user_id = $1 AND created_at >= $2`, authID, dayStart).Scan(&u.RequestsToday, &u.TokensToday)
				_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*)::int FROM conversations WHERE user_id = $1`, authID).Scan(&u.Conversations)
				var preview string
				if err := s.db.Pool.QueryRow(ctx, `SELECT key_preview FROM user_settings WHERE user_id = $1`, authID).Scan(&preview); err == nil && preview != "" {
					u.HasCustomKey = true
				}
			}
			users = append(users, u)
		}
	}

	var totalReqsToday, totalToksToday int
	_ = s.db.Pool.QueryRow(ctx, `SELECT COUNT(*)::int, COALESCE(SUM(input_tokens + output_tokens), 0)::int FROM api_usage WHERE created_at >= $1`, dayStart).Scan(&totalReqsToday, &totalToksToday)

	type modelUsageRow struct {
		UserLabel   string  `json:"user_label"`
		Model       string  `json:"model"`
		Requests    int     `json:"requests"`
		Tokens      int     `json:"tokens"`
		DailyLimit  int     `json:"daily_limit"`
		PercentUsed float64 `json:"percent_used"`
		Remaining   int     `json:"remaining"`
	}
	modelRows := []modelUsageRow{}
	mRows, err := s.db.Pool.Query(ctx, `
		SELECT COALESCE(NULLIF(user_id, ''), 'anonymous'), model, COUNT(*)::int, COALESCE(SUM(input_tokens + output_tokens), 0)::int
		FROM api_usage WHERE created_at >= $1
		GROUP BY COALESCE(NULLIF(user_id, ''), 'anonymous'), model
		ORDER BY COUNT(*) DESC
	`, dayStart)
	if err == nil {
		defer mRows.Close()
		for mRows.Next() {
			var uid, model string
			var reqs, toks int
			if err := mRows.Scan(&uid, &model, &reqs, &toks); err != nil {
				continue
			}
			label := uid
			if uid != "anonymous" {
				var email, name string
				if err := s.db.Pool.QueryRow(ctx, `SELECT email, name FROM neon_auth."user" WHERE id = $1`, uid).Scan(&email, &name); err == nil && email != "" {
					label = email
					if name != "" {
						label = fmt.Sprintf("%s (%s)", name, email)
					}
				}
			}
			modelLimit := s.getModelRPDLimit(ctx, model)
			pct := 0.0
			rem := 0
			if modelLimit > 0 {
				pct = (float64(reqs) / float64(modelLimit)) * 100
				rem = modelLimit - reqs
				if rem < 0 {
					rem = 0
				}
			}
			modelRows = append(modelRows, modelUsageRow{
				UserLabel:   label,
				Model:       model,
				Requests:    reqs,
				Tokens:      toks,
				DailyLimit:  modelLimit,
				PercentUsed: pct,
				Remaining:   rem,
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"summary": map[string]any{
			"total_users":          len(users),
			"pending_users":        pendingCount,
			"approved_users":       approvedCount,
			"rejected_users":       rejectedCount,
			"requests_today":       totalReqsToday,
			"tokens_today":         totalToksToday,
			"daily_request_limit":  limit,
			"email_alerts_enabled": s.notifier != nil && s.notifier.Enabled(),
		},
		"users":           users,
		"today_by_model":  modelRows,
	})
}

func (s *Server) handleAdminSetUserStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email  string `json:"email"`
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Email = strings.TrimSpace(req.Email)
	req.Status = strings.ToLower(strings.TrimSpace(req.Status))
	if req.Email == "" || (req.Status != "approved" && req.Status != "rejected" && req.Status != "pending") {
		writeError(w, http.StatusBadRequest, "valid email and status (approved, rejected, pending) required")
		return
	}
	if strings.EqualFold(req.Email, strings.TrimSpace(s.cfg.NotifyEmail)) && req.Status != "approved" {
		writeError(w, http.StatusBadRequest, "Cannot revoke admin account")
		return
	}
	tag, err := s.db.Pool.Exec(r.Context(), `
		UPDATE users SET approval_status = $1 WHERE LOWER(email) = LOWER($2)
	`, req.Status, req.Email)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"email":           req.Email,
		"approval_status": req.Status,
	})
}

func (s *Server) getModelRPDLimit(ctx context.Context, model string) int {
	var rpd int
	err := s.db.Pool.QueryRow(ctx, `SELECT rpd_limit FROM model_limits WHERE model = $1`, model).Scan(&rpd)
	if err == nil {
		return rpd
	}
	if s.cfg.DailyRequestLimit > 0 {
		return s.cfg.DailyRequestLimit
	}
	return 500
}

func (s *Server) handleRateLimits(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	u := auth.UserFromContext(ctx)

	days := 28
	switch r.URL.Query().Get("days") {
	case "1":
		days = 1
	case "7":
		days = 7
	case "28":
		days = 28
	}
	nowUTC := time.Now().UTC()
	since := nowUTC.AddDate(0, 0, -days)
	if days == 1 {
		since = time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)
	}
	dayStart := time.Date(nowUTC.Year(), nowUTC.Month(), nowUTC.Day(), 0, 0, 0, 0, time.UTC)

	type rateLimitRow struct {
		Model       string `json:"model"`
		DisplayName string `json:"display_name"`
		Category    string `json:"category"`
		RPMLimit    int    `json:"rpm_limit"`
		TPMLimit    int    `json:"tpm_limit"`
		RPDLimit    int    `json:"rpd_limit"`
		PeakRPM     int    `json:"peak_rpm"`
		PeakTPM     int    `json:"peak_tpm"`
		RPDUsed     int    `json:"rpd_used"`
		TotalUsed   int    `json:"total_used"`
	}

	limitRows, err := s.db.Pool.Query(ctx, `
		SELECT model, display_name, category, rpm_limit, tpm_limit, rpd_limit
		FROM model_limits
		ORDER BY CASE WHEN rpd_limit < 0 THEN 0 WHEN rpd_limit > 0 THEN 1 ELSE 2 END, rpd_limit DESC, model ASC
	`)
	itemsMap := make(map[string]*rateLimitRow)
	order := []string{}
	if err == nil {
		defer limitRows.Close()
		for limitRows.Next() {
			var row rateLimitRow
			if err := limitRows.Scan(&row.Model, &row.DisplayName, &row.Category, &row.RPMLimit, &row.TPMLimit, &row.RPDLimit); err != nil {
				continue
			}
			itemsMap[row.Model] = &row
			order = append(order, row.Model)
		}
	}

	// Calculate peak RPM & peak TPM per model in window (1-minute buckets)
	var peakQuery string
	var peakArgs []any
	if s.authEnabled() && u != nil && !s.isAdminUser(u) {
		peakQuery = `
			SELECT model,
			       COALESCE(MAX(req_count), 0)::int,
			       COALESCE(MAX(tok_count), 0)::int
			FROM (
				SELECT model, date_trunc('minute', created_at) AS min_bucket,
				       COUNT(*)::int AS req_count,
				       COALESCE(SUM(input_tokens + output_tokens), 0)::int AS tok_count
				FROM api_usage
				WHERE created_at >= $1 AND user_id = $2
				GROUP BY model, min_bucket
			) t
			GROUP BY model`
		peakArgs = []any{since, u.ID}
	} else {
		peakQuery = `
			SELECT model,
			       COALESCE(MAX(req_count), 0)::int,
			       COALESCE(MAX(tok_count), 0)::int
			FROM (
				SELECT model, date_trunc('minute', created_at) AS min_bucket,
				       COUNT(*)::int AS req_count,
				       COALESCE(SUM(input_tokens + output_tokens), 0)::int AS tok_count
				FROM api_usage
				WHERE created_at >= $1
				GROUP BY model, min_bucket
			) t
			GROUP BY model`
		peakArgs = []any{since}
	}

	pRows, err := s.db.Pool.Query(ctx, peakQuery, peakArgs...)
	if err == nil {
		defer pRows.Close()
		for pRows.Next() {
			var m string
			var rpm, tpm int
			if err := pRows.Scan(&m, &rpm, &tpm); err != nil {
				continue
			}
			if _, ok := itemsMap[m]; !ok {
				itemsMap[m] = &rateLimitRow{
					Model:       m,
					DisplayName: m,
					Category:    "Other models",
					RPMLimit:    15,
					TPMLimit:    250000,
					RPDLimit:    s.cfg.DailyRequestLimit,
				}
				order = append(order, m)
			}
			itemsMap[m].PeakRPM = rpm
			itemsMap[m].PeakTPM = tpm
		}
	}

	// Calculate total used in window & today's RPD
	var rpdQuery string
	var rpdArgs []any
	if s.authEnabled() && u != nil && !s.isAdminUser(u) {
		rpdQuery = `
			SELECT model,
			       COUNT(*)::int,
			       COUNT(*) FILTER (WHERE created_at >= $2)::int
			FROM api_usage
			WHERE created_at >= $1 AND user_id = $3
			GROUP BY model`
		rpdArgs = []any{since, dayStart, u.ID}
	} else {
		rpdQuery = `
			SELECT model,
			       COUNT(*)::int,
			       COUNT(*) FILTER (WHERE created_at >= $2)::int
			FROM api_usage
			WHERE created_at >= $1
			GROUP BY model`
		rpdArgs = []any{since, dayStart}
	}

	dRows, err := s.db.Pool.Query(ctx, rpdQuery, rpdArgs...)
	if err == nil {
		defer dRows.Close()
		for dRows.Next() {
			var m string
			var totalUsed, rpdUsed int
			if err := dRows.Scan(&m, &totalUsed, &rpdUsed); err != nil {
				continue
			}
			if row, ok := itemsMap[m]; ok {
				row.TotalUsed = totalUsed
				row.RPDUsed = rpdUsed
			}
		}
	}

	result := make([]rateLimitRow, 0, len(order))
	for _, m := range order {
		result = append(result, *itemsMap[m])
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"days":     days,
		"is_admin": s.isAdminUser(u),
		"models":   result,
	})
}

func (s *Server) handleUpdateModelLimit(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Model    string `json:"model"`
		RPMLimit int    `json:"rpm_limit"`
		TPMLimit int    `json:"tpm_limit"`
		RPDLimit int    `json:"rpd_limit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Model) == "" {
		writeError(w, http.StatusBadRequest, "model is required")
		return
	}
	if req.RPMLimit < -1 || req.TPMLimit < -1 || req.RPDLimit < -1 {
		writeError(w, http.StatusBadRequest, "limits must be -1 (Unlimited) or >= 0")
		return
	}
	_, err := s.db.Pool.Exec(r.Context(), `
		INSERT INTO model_limits (model, display_name, category, rpm_limit, tpm_limit, rpd_limit, updated_at)
		VALUES ($1, $1, 'Custom', $2, $3, $4, NOW())
		ON CONFLICT (model)
		DO UPDATE SET rpm_limit = EXCLUDED.rpm_limit, tpm_limit = EXCLUDED.tpm_limit, rpd_limit = EXCLUDED.rpd_limit, updated_at = NOW()
	`, strings.TrimSpace(req.Model), req.RPMLimit, req.TPMLimit, req.RPDLimit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
}
