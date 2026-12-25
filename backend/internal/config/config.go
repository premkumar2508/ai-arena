package config

import (
	"os"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	Port         string
	DatabaseURL  string
	GeminiAPIKey    string
	GeminiModel     string
	GeminiTTSModel  string
	NeonAuthBaseURL string
	NeonAuthJWKSURL string
	CORSOrigin      string
}

func Load() *Config {
	_ = godotenv.Load()
	return &Config{
		Port:         getEnv("PORT", "8080"),
		DatabaseURL:  getEnv("DATABASE_URL", "postgres://postgres:postgrespassword@localhost:5432/ai_arena?sslmode=disable"),
		GeminiAPIKey:    strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		GeminiModel:     getEnv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
		GeminiTTSModel:  getEnv("GEMINI_TTS_MODEL", "gemini-4-live"),
		NeonAuthBaseURL: strings.TrimSpace(os.Getenv("NEON_AUTH_BASE_URL")),
		NeonAuthJWKSURL: strings.TrimSpace(os.Getenv("NEON_AUTH_JWKS_URL")),
		CORSOrigin:      getEnv("CORS_ORIGIN", "http://localhost:3000"),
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
