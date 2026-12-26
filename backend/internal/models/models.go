package models

import "time"

type Agent struct {
	ID                 string    `json:"id"`
	UserID             *string   `json:"user_id,omitempty"`
	Name               string    `json:"name"`
	Role               string    `json:"role"`
	Avatar             string    `json:"avatar"`
	AccentColor        string    `json:"accent_color"`
	Provider           string    `json:"provider"`
	Model              string    `json:"model"`
	Personality        string    `json:"personality"`
	SystemInstructions string    `json:"system_instructions"`
	ResponseStyle      string    `json:"response_style"`
	Temperature        float64   `json:"temperature"`
	MaxTokens          int       `json:"max_tokens"`
	IsPreset           bool      `json:"is_preset"`
	CreatedAt          time.Time `json:"created_at"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type ConversationSettings struct {
	ConversationID       string `json:"conversation_id"`
	MaxRounds            int    `json:"max_rounds"`
	MaxOutputTokens      int    `json:"max_output_tokens"`
	ResponseTimeoutSec   int    `json:"response_timeout_sec"`
	AutoContinue         bool   `json:"auto_continue"`
	EnableSummary        bool   `json:"enable_summary"`
	StopOnAgreement      bool   `json:"stop_on_agreement"`
	AllowHumanIntervene  bool   `json:"allow_human_intervene"`
	MaxRequests          int    `json:"max_requests"`
}

type Conversation struct {
	ID           string                `json:"id"`
	Title        string                `json:"title"`
	Topic        string                `json:"topic"`
	Mode         string                `json:"mode"`
	Status       string                `json:"status"` // running, paused, completed, failed, idle
	AgentAID     string                `json:"agent_a_id"`
	AgentBID     string                `json:"agent_b_id"`
	AgentA       *Agent                `json:"agent_a,omitempty"`
	AgentB       *Agent                `json:"agent_b,omitempty"`
	CurrentRound      int                   `json:"current_round"`
	MaxRounds         int                   `json:"max_rounds"`
	CurrentTurn       string                `json:"current_turn"` // "A", "B", or ""
	Summary           string                `json:"summary,omitempty"`
	ErrorMessage      string                `json:"error_message,omitempty"`
	AutoResumeEnabled bool                  `json:"auto_resume_enabled"`
	AutoResumeAfter   *time.Time            `json:"auto_resume_after,omitempty"`
	MessageCount int                   `json:"message_count"`
	InputTokens  int                   `json:"input_tokens"`
	OutputTokens int                   `json:"output_tokens"`
	APIRequests  int                   `json:"api_requests"`
	Settings     *ConversationSettings `json:"settings,omitempty"`
	CreatedAt    time.Time             `json:"created_at"`
	UpdatedAt    time.Time             `json:"updated_at"`
}

type Message struct {
	ID             string    `json:"id"`
	ConversationID string    `json:"conversation_id"`
	AgentID        *string   `json:"agent_id,omitempty"`
	SenderRole     string    `json:"sender_role"` // agent_a, agent_b, human, system
	SenderName     string    `json:"sender_name"`
	Model          string    `json:"model,omitempty"`
	RoundNumber    int       `json:"round_number"`
	SequenceNumber int       `json:"sequence_number"`
	Content        string    `json:"content"`
	InputTokens    int       `json:"input_tokens"`
	OutputTokens   int       `json:"output_tokens"`
	LatencyMs      int       `json:"latency_ms"`
	CreatedAt      time.Time `json:"created_at"`
}

type APIUsage struct {
	ID             string    `json:"id"`
	ConversationID *string   `json:"conversation_id,omitempty"`
	AgentID        *string   `json:"agent_id,omitempty"`
	Provider       string    `json:"provider"`
	Model          string    `json:"model"`
	InputTokens    int       `json:"input_tokens"`
	OutputTokens   int       `json:"output_tokens"`
	LatencyMs      int       `json:"latency_ms"`
	Status         string    `json:"status"` // ok, error, rate_limited
	ErrorMessage   string    `json:"error_message,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
}

type ConversationEvent struct {
	ID             string    `json:"id"`
	ConversationID string    `json:"conversation_id"`
	EventType      string    `json:"event_type"`
	Payload        string    `json:"payload"`
	CreatedAt      time.Time `json:"created_at"`
}

type DashboardStats struct {
	TotalConversations int `json:"total_conversations"`
	RunningCount       int `json:"running_count"`
	ActiveAgents       int `json:"active_agents"`
	TotalMessages      int `json:"total_messages"`
	APIRequestsUsed    int `json:"api_requests_used"`
	TotalInputTokens   int `json:"total_input_tokens"`
	TotalOutputTokens  int `json:"total_output_tokens"`
}
