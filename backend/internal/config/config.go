package config

import (
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	Port               string
	DatabaseURL        string
	GeminiAPIKey       string
	GeminiModel        string
	GeminiTTSModel     string
	OpenRouterAPIKey   string
	OpenRouterModel    string
	NeonAuthBaseURL    string
	NeonAuthJWKSURL    string
	EncryptionKey      string
	NotifyEmail        string
	SMTPHost           string
	SMTPPort           string
	SMTPUser           string
	SMTPPass           string
	ResendAPIKey       string
	ResendFrom         string
	DailyRequestLimit  int
	DailyReportHourUTC int
	CORSOrigin         string
}

func Load() *Config {
	_ = godotenv.Load()
	return &Config{
		Port:               getEnv("PORT", "8080"),
		DatabaseURL:        getEnv("DATABASE_URL", "postgres://postgres:postgrespassword@localhost:5432/ai_arena?sslmode=disable"),
		GeminiAPIKey:       strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		GeminiModel:        getEnv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
		GeminiTTSModel:     getEnv("GEMINI_TTS_MODEL", "gemini-4-live"),
		OpenRouterAPIKey:   strings.TrimSpace(os.Getenv("OPENROUTER_API_KEY")),
		OpenRouterModel:    getEnv("OPENROUTER_MODEL", "meta-llama/llama-3.3-70b-instruct:free"),
		NeonAuthBaseURL:    strings.TrimSpace(os.Getenv("NEON_AUTH_BASE_URL")),
		NeonAuthJWKSURL:    strings.TrimSpace(os.Getenv("NEON_AUTH_JWKS_URL")),
		EncryptionKey:      getEnv("ENCRYPTION_KEY", getEnv("NEON_AUTH_JWKS_URL", getEnv("GEMINI_API_KEY", "ai-arena-local-dev-secret"))),
		NotifyEmail:        getEnv("NOTIFY_EMAIL", "premai2504@gmail.com"),
		SMTPHost:           getEnv("SMTP_HOST", "smtp.gmail.com"),
		SMTPPort:           getEnv("SMTP_PORT", "587"),
		SMTPUser:           strings.TrimSpace(os.Getenv("SMTP_USER")),
		SMTPPass:           strings.TrimSpace(os.Getenv("SMTP_PASS")),
		ResendAPIKey:       strings.TrimSpace(os.Getenv("RESEND_API_KEY")),
		ResendFrom:         getEnv("RESEND_FROM", "AI ARENA <onboarding@resend.dev>"),
		DailyRequestLimit:  getEnvInt("DAILY_REQUEST_LIMIT", 500),
		DailyReportHourUTC: getEnvInt("DAILY_REPORT_HOUR_UTC", 14),
		CORSOrigin:         getEnv("CORS_ORIGIN", "http://localhost:3000"),
	}
}

func (c *Config) HasGeminiKey() bool {
	return c.GeminiAPIKey != "" && c.GeminiAPIKey != "your_gemini_api_key_here"
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			return n
		}
	}
	return fallback
}
