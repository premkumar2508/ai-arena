package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"ai-arena/backend/internal/ai"
	"ai-arena/backend/internal/auth"
	"ai-arena/backend/internal/config"
	"ai-arena/backend/internal/crypto"
	"ai-arena/backend/internal/db"
	"ai-arena/backend/internal/handlers"
	"ai-arena/backend/internal/middleware"
	"ai-arena/backend/internal/notify"
	"ai-arena/backend/internal/orchestrator"
	"ai-arena/backend/internal/ws"
)

func main() {
	cfg := config.Load()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	database, err := db.Connect(ctx, cfg.DatabaseURL)
	cancel()
	if err != nil {
		log.Fatalf("database connection failed: %v", err)
	}
	defer database.Close()

	geminiProv := ai.NewGeminiProvider(cfg.GeminiAPIKey, cfg.GeminiModel, cfg.GeminiTTSModel)
	openRouterProv := ai.NewOpenRouterProvider(cfg.OpenRouterAPIKey, cfg.OpenRouterModel)
	provider := ai.NewRouterProvider(geminiProv, openRouterProv)
	if !geminiProv.IsConfigured() {
		log.Println("WARNING: GEMINI_API_KEY is not set in backend/.env.")
	} else {
		log.Printf("Gemini provider configured (text: %s, tts: %s)", geminiProv.DefaultModel(), geminiProv.DefaultTTSModel())
	}
	if openRouterProv.IsConfigured() {
		log.Printf("OpenRouter provider configured (default: %s)", openRouterProv.DefaultModel())
	} else {
		log.Println("INFO: OPENROUTER_API_KEY not set (users can still add their own key in Settings).")
	}

	hub := ws.NewHub()
	orch := orchestrator.New(database, provider, hub)
	verifier := auth.NewVerifier(cfg.NeonAuthJWKSURL, cfg.NeonAuthBaseURL)
	if verifier.Enabled() {
		log.Printf("Neon Auth JWT verification enabled (JWKS: %s)", cfg.NeonAuthJWKSURL)
	} else {
		log.Println("WARNING: NEON_AUTH_JWKS_URL is not set. Running without auth enforcement.")
	}
	cipher := crypto.NewCipher(cfg.EncryptionKey)
	notifier := notify.NewNotifier(notify.EmailConfig{
		NotifyTo:     cfg.NotifyEmail,
		SMTPHost:     cfg.SMTPHost,
		SMTPPort:     cfg.SMTPPort,
		SMTPUser:     cfg.SMTPUser,
		SMTPPass:     cfg.SMTPPass,
		ResendAPIKey: cfg.ResendAPIKey,
		ResendFrom:   cfg.ResendFrom,
	})
	if notifier.Enabled() {
		log.Printf("New user email alerts enabled -> %s", cfg.NotifyEmail)
	} else {
		log.Printf("INFO: Email alerts disabled (set RESEND_API_KEY or SMTP_USER/SMTP_PASS for %s)", cfg.NotifyEmail)
	}

	server := handlers.NewServer(cfg, database, provider, orch, hub, verifier, cipher, notifier)
	orch.SetProviderResolver(server.ResolveProviderForUser)
	orch.SetQuotaAlertHandler(server.AlertQuotaExceeded)
	orch.SetAutoResumeHandler(server.NotifyAutoResumeScheduled)

	handler := middleware.Recover(
		middleware.SecurityHeaders(
			middleware.MaxBodySize(1 << 20)(
				middleware.RateLimit(120, 25)(
					server.Routes(),
				),
			),
		),
	)

	httpServer := &http.Server{
		Addr:           ":" + cfg.Port,
		Handler:        handler,
		ReadTimeout:    30 * time.Second,
		WriteTimeout:   60 * time.Second,
		IdleTimeout:    120 * time.Second,
		MaxHeaderBytes: 1 << 20,
	}

	reportCtx, reportCancel := context.WithCancel(context.Background())
	defer reportCancel()
	go server.StartAutoResumeScheduler(reportCtx)
	if notifier.Enabled() {
		go server.StartDailyUsageReporter(reportCtx)
		log.Printf("Daily usage report scheduled at %02d:00 UTC -> %s (limit %d req/day)", cfg.DailyReportHourUTC, cfg.NotifyEmail, cfg.DailyRequestLimit)
	}

	go func() {
		log.Printf("AI ARENA backend listening on http://localhost:%s", cfg.Port)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	reportCancel()

	log.Println("Shutting down backend...")
	shutCtx, shutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutCancel()
	_ = httpServer.Shutdown(shutCtx)
}
