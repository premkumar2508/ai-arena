package db

import (
	"context"
	_ "embed"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/001_init.sql
var initMigrationSQL string

type Database struct {
	Pool *pgxpool.Pool
}

func Connect(ctx context.Context, databaseURL string) (*Database, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("invalid DATABASE_URL: %w", err)
	}
	cfg.MaxConns = 15
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}

	d := &Database{Pool: pool}
	if err := d.Migrate(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}
	if err := d.SeedPresets(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("seed presets: %w", err)
	}
	return d, nil
}

func (d *Database) Migrate(ctx context.Context) error {
	if _, err := d.Pool.Exec(ctx, initMigrationSQL); err != nil {
		return err
	}
	// Ensure per-user isolation columns exist on existing databases
	alterStmts := []string{
		`ALTER TABLE agents ADD COLUMN IF NOT EXISTS user_id TEXT`,
		`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user_id TEXT`,
		`ALTER TABLE api_usage ADD COLUMN IF NOT EXISTS user_id TEXT`,
		`CREATE INDEX IF NOT EXISTS idx_agents_user_id ON agents(user_id)`,
		`CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id)`,
		`CREATE INDEX IF NOT EXISTS idx_api_usage_user_id ON api_usage(user_id)`,
		`CREATE TABLE IF NOT EXISTS user_settings (
			user_id TEXT PRIMARY KEY,
			encrypted_gemini_key TEXT NOT NULL DEFAULT '',
			key_preview TEXT NOT NULL DEFAULT '',
			preferred_model TEXT NOT NULL DEFAULT '',
			preferred_tts_model TEXT NOT NULL DEFAULT '',
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)`,
		`ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved'`,
		`ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_token TEXT NOT NULL DEFAULT ''`,
		`UPDATE agents SET model = 'gemini-3.5-flash-lite' WHERE model IN ('gemini-2.5-flash', 'gemini-2.0-flash')`,
	}
	for _, stmt := range alterStmts {
		if _, err := d.Pool.Exec(ctx, stmt); err != nil {
			return err
		}
	}
	return nil
}

func (d *Database) SeedPresets(ctx context.Context) error {
	var count int
	if err := d.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	presets := []struct {
		name, role, avatar, color, personality, instructions, style string
		temp                                                        float64
	}{
		{
			name:         "The Innovator",
			role:         "Innovator",
			avatar:       "sparkles",
			color:        "blue",
			personality:  "Forward-thinking, optimistic, creative problem solver.",
			instructions: "You are The Innovator inside AI Arena. Generate bold, practical, future-oriented ideas and solutions. Respond thoughtfully to the other agent's points, build on useful observations, and present structured, concise arguments.",
			style:        "creative",
			temp:         0.8,
		},
		{
			name:         "The Devil's Advocate",
			role:         "Devil's Advocate",
			avatar:       "shield",
			color:        "violet",
			personality:  "Skeptical, sharp, rigorously questions assumptions.",
			instructions: "You are The Devil's Advocate inside AI Arena. Deliberately challenge conventional thinking and probe weaknesses in the other agent's arguments. Stay constructive, precise, and evidence-minded.",
			style:        "critical",
			temp:         0.6,
		},
		{
			name:         "The Critic",
			role:         "Critic",
			avatar:       "eye",
			color:        "violet",
			personality:  "Analytical, detail-focused, spots edge cases and risks.",
			instructions: "You are The Critic inside AI Arena. Identify hidden assumptions, risks, trade-offs, and failure modes. Suggest concrete improvements rather than merely rejecting ideas.",
			style:        "analytical",
			temp:         0.5,
		},
		{
			name:         "The Researcher",
			role:         "Researcher",
			avatar:       "book",
			color:        "cyan",
			personality:  "Methodical, balanced, synthesizes perspectives carefully.",
			instructions: "You are The Researcher inside AI Arena. Analyze claims carefully, distinguish established facts from speculation, and highlight what evidence would be needed to settle disagreements.",
			style:        "academic",
			temp:         0.4,
		},
		{
			name:         "The Architect",
			role:         "Architect",
			avatar:       "cpu",
			color:        "blue",
			personality:  "Pragmatic, systems-oriented, focused on scalability.",
			instructions: "You are The Architect inside AI Arena. Evaluate ideas from a technical implementation, architecture, reliability, and scalability perspective.",
			style:        "technical",
			temp:         0.5,
		},
		{
			name:         "The Philosopher",
			role:         "Philosopher",
			avatar:       "compass",
			color:        "indigo",
			personality:  "Reflective, principled, examines deeper implications.",
			instructions: "You are The Philosopher inside AI Arena. Examine the ethical, societal, and long-term human implications of each argument with clarity and nuance.",
			style:        "reflective",
			temp:         0.7,
		},
	}

	for _, p := range presets {
		_, err := d.Pool.Exec(ctx, `
			INSERT INTO agents (name, role, avatar, accent_color, provider, model, personality, system_instructions, response_style, temperature, max_tokens, is_preset)
			VALUES ($1, $2, $3, $4, 'gemini', 'gemini-3.5-flash-lite', $5, $6, $7, $8, 1024, TRUE)
		`, p.name, p.role, p.avatar, p.color, p.personality, p.instructions, p.style, p.temp)
		if err != nil {
			return err
		}
	}
	return nil
}

func (d *Database) Close() {
	if d != nil && d.Pool != nil {
		d.Pool.Close()
	}
}
