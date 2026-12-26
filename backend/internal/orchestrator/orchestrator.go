package orchestrator

import (
	"context"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"ai-arena/backend/internal/ai"
	"ai-arena/backend/internal/db"
	"ai-arena/backend/internal/models"
	"ai-arena/backend/internal/ws"
)

type ProviderResolver func(ctx context.Context, userID string) ai.Provider
type QuotaAlertFunc func(userID, model, reason string)
type AutoResumeNotifyFunc func()

type Orchestrator struct {
	database         *db.Database
	provider         ai.Provider
	resolve          ProviderResolver
	quotaAlert       QuotaAlertFunc
	onAutoResumeSet  AutoResumeNotifyFunc
	hub              *ws.Hub

	mu      sync.Mutex
	running map[string]context.CancelFunc
}

func New(database *db.Database, provider ai.Provider, hub *ws.Hub) *Orchestrator {
	return &Orchestrator{
		database: database,
		provider: provider,
		hub:      hub,
		running:  make(map[string]context.CancelFunc),
	}
}

func (o *Orchestrator) SetProviderResolver(fn ProviderResolver) {
	o.resolve = fn
}

func (o *Orchestrator) SetQuotaAlertHandler(fn QuotaAlertFunc) {
	o.quotaAlert = fn
}

func (o *Orchestrator) SetAutoResumeHandler(fn AutoResumeNotifyFunc) {
	o.onAutoResumeSet = fn
}

func (o *Orchestrator) notifyQuota(convID, model, reason string) {
	if o.quotaAlert == nil {
		return
	}
	var uid string
	_ = o.database.Pool.QueryRow(context.Background(), `SELECT COALESCE(user_id, '') FROM conversations WHERE id = $1`, convID).Scan(&uid)
	go o.quotaAlert(uid, model, reason)
}

func (o *Orchestrator) providerForConversation(ctx context.Context, convID string) ai.Provider {
	if o.resolve == nil {
		return o.provider
	}
	var uid *string
	if err := o.database.Pool.QueryRow(ctx, `SELECT user_id FROM conversations WHERE id = $1`, convID).Scan(&uid); err == nil && uid != nil && *uid != "" {
		return o.resolve(ctx, *uid)
	}
	return o.provider
}

func (o *Orchestrator) IsRunning(conversationID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	_, ok := o.running[conversationID]
	return ok
}

func (o *Orchestrator) Start(conversationID string) error {
	o.mu.Lock()
	if _, exists := o.running[conversationID]; exists {
		o.mu.Unlock()
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	o.running[conversationID] = cancel
	o.mu.Unlock()

	if _, err := o.database.Pool.Exec(context.Background(),
		`UPDATE conversations SET status = 'running', error_message = '', auto_resume_after = NULL, updated_at = NOW() WHERE id = $1`,
		conversationID,
	); err != nil {
		o.Stop(conversationID)
		return err
	}

	o.hub.Broadcast(ws.Event{
		Type:           "conversation_status",
		ConversationID: conversationID,
		Payload:        map[string]any{"status": "running", "auto_resume_after": nil},
	})

	go o.runLoop(ctx, conversationID)
	return nil
}

func (o *Orchestrator) Pause(conversationID string) error {
	o.cancelLocal(conversationID)
	_, err := o.database.Pool.Exec(context.Background(),
		`UPDATE conversations SET status = 'paused', auto_resume_enabled = FALSE, auto_resume_after = NULL, updated_at = NOW() WHERE id = $1`,
		conversationID,
	)
	o.hub.Broadcast(ws.Event{
		Type:           "conversation_status",
		ConversationID: conversationID,
		Payload:        map[string]any{"status": "paused", "auto_resume_after": nil},
	})
	return err
}

func (o *Orchestrator) Stop(conversationID string) error {
	o.cancelLocal(conversationID)
	_, err := o.database.Pool.Exec(context.Background(),
		`UPDATE conversations SET status = 'completed', auto_resume_enabled = FALSE, auto_resume_after = NULL, updated_at = NOW() WHERE id = $1`,
		conversationID,
	)
	o.hub.Broadcast(ws.Event{
		Type:           "conversation_status",
		ConversationID: conversationID,
		Payload:        map[string]any{"status": "completed", "auto_resume_after": nil},
	})
	return err
}

func (o *Orchestrator) cancelLocal(conversationID string) {
	o.mu.Lock()
	if cancel, ok := o.running[conversationID]; ok {
		cancel()
		delete(o.running, conversationID)
	}
	o.mu.Unlock()
}

func (o *Orchestrator) loadConversation(ctx context.Context, id string) (*models.Conversation, error) {
	var c models.Conversation
	err := o.database.Pool.QueryRow(ctx, `
		SELECT id, title, topic, mode, status, agent_a_id, agent_b_id, current_round, max_rounds, current_turn, summary, error_message, created_at, updated_at
		FROM conversations WHERE id = $1
	`, id).Scan(
		&c.ID, &c.Title, &c.Topic, &c.Mode, &c.Status, &c.AgentAID, &c.AgentBID,
		&c.CurrentRound, &c.MaxRounds, &c.CurrentTurn, &c.Summary, &c.ErrorMessage, &c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}

	c.AgentA, err = o.loadAgent(ctx, c.AgentAID)
	if err != nil {
		return nil, err
	}
	c.AgentB, err = o.loadAgent(ctx, c.AgentBID)
	if err != nil {
		return nil, err
	}

	var s models.ConversationSettings
	err = o.database.Pool.QueryRow(ctx, `
		SELECT conversation_id, max_rounds, max_output_tokens, response_timeout_sec, auto_continue, enable_summary, stop_on_agreement, allow_human_intervene, max_requests
		FROM conversation_settings WHERE conversation_id = $1
	`, id).Scan(
		&s.ConversationID, &s.MaxRounds, &s.MaxOutputTokens, &s.ResponseTimeoutSec,
		&s.AutoContinue, &s.EnableSummary, &s.StopOnAgreement, &s.AllowHumanIntervene, &s.MaxRequests,
	)
	if err == nil {
		c.Settings = &s
	} else {
		c.Settings = &models.ConversationSettings{
			ConversationID:     id,
			MaxRounds:          c.MaxRounds,
			MaxOutputTokens:    1024,
			ResponseTimeoutSec: 60,
			AutoContinue:       true,
			EnableSummary:      true,
			MaxRequests:        30,
		}
	}
	return &c, nil
}

func (o *Orchestrator) loadAgent(ctx context.Context, id string) (*models.Agent, error) {
	var a models.Agent
	err := o.database.Pool.QueryRow(ctx, `
		SELECT id, name, role, avatar, accent_color, provider, model, personality, system_instructions, response_style, temperature, max_tokens, is_preset, created_at, updated_at
		FROM agents WHERE id = $1
	`, id).Scan(
		&a.ID, &a.Name, &a.Role, &a.Avatar, &a.AccentColor, &a.Provider, &a.Model,
		&a.Personality, &a.SystemInstructions, &a.ResponseStyle, &a.Temperature, &a.MaxTokens, &a.IsPreset, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (o *Orchestrator) loadMessages(ctx context.Context, convID string) ([]models.Message, error) {
	rows, err := o.database.Pool.Query(ctx, `
		SELECT id, conversation_id, agent_id, sender_role, sender_name, model, round_number, sequence_number, content, input_tokens, output_tokens, latency_ms, created_at
		FROM messages WHERE conversation_id = $1 ORDER BY sequence_number ASC
	`, convID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var msgs []models.Message
	for rows.Next() {
		var m models.Message
		if err := rows.Scan(
			&m.ID, &m.ConversationID, &m.AgentID, &m.SenderRole, &m.SenderName, &m.Model,
			&m.RoundNumber, &m.SequenceNumber, &m.Content, &m.InputTokens, &m.OutputTokens, &m.LatencyMs, &m.CreatedAt,
		); err != nil {
			return nil, err
		}
		msgs = append(msgs, m)
	}
	return msgs, rows.Err()
}

func (o *Orchestrator) runLoop(ctx context.Context, convID string) {
	defer func() {
		if rec := recover(); rec != nil {
			log.Printf("ORCHESTRATOR PANIC RECOVERED [%s]: %v", convID, rec)
			o.pauseWithError(convID, "Conversation paused due to an unexpected internal error.")
		}
		o.mu.Lock()
		delete(o.running, convID)
		o.mu.Unlock()
	}()

	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		conv, err := o.loadConversation(ctx, convID)
		if err != nil {
			log.Printf("load conversation %s error: %v", convID, err)
			return
		}
		if conv.Status != "running" {
			return
		}

		msgs, err := o.loadMessages(ctx, convID)
		if err != nil {
			o.failConversation(convID, "Failed to load conversation messages: "+err.Error())
			return
		}

		// Determine whose turn it is
		turn := conv.CurrentTurn
		if turn != "A" && turn != "B" {
			turn = "A"
		}

		var apiCount int
		_ = o.database.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM api_usage WHERE conversation_id = $1`, convID).Scan(&apiCount)
		if conv.Settings.MaxRequests > 0 && apiCount >= conv.Settings.MaxRequests {
			o.pauseWithError(convID, "Maximum API request limit reached for this conversation.")
			return
		}

		// Count completed agent messages to determine round
		nextRound := conv.CurrentRound
		if turn == "A" {
			nextRound++
		}
		if nextRound < 1 {
			nextRound = 1
		}
		if conv.MaxRounds > 0 && nextRound > conv.MaxRounds {
			o.completeConversation(ctx, conv, msgs)
			return
		}

		activeAgent := conv.AgentA
		otherAgent := conv.AgentB
		senderRole := "agent_a"
		nextTurn := "B"
		if turn == "B" {
			activeAgent = conv.AgentB
			otherAgent = conv.AgentA
			senderRole = "agent_b"
			nextTurn = "A"
		}

		o.hub.Broadcast(ws.Event{
			Type:           "agent_thinking",
			ConversationID: convID,
			Payload: map[string]any{
				"agent_id":    activeAgent.ID,
				"agent_name":  activeAgent.Name,
				"sender_role": senderRole,
				"round":       nextRound,
				"model":       activeAgent.Model,
			},
		})

		chatHistory := buildAgentContext(conv, activeAgent, otherAgent, senderRole, msgs)
		systemPrompt := buildSystemPrompt(conv, activeAgent, otherAgent)

		timeoutSec := conv.Settings.ResponseTimeoutSec
		if timeoutSec <= 0 {
			timeoutSec = 60
		}
		reqCtx, reqCancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)

		maxTokens := conv.Settings.MaxOutputTokens
		if maxTokens <= 0 {
			maxTokens = activeAgent.MaxTokens
		}
		if maxTokens <= 0 {
			maxTokens = 512
		}
		// Keep blind human chat concise and low-token
		if conv.Mode == "natural_chat" && maxTokens > 256 {
			maxTokens = 256
		}

		prov := o.providerForConversation(ctx, convID)
		resp, err := o.generateWithRetry(reqCtx, prov, ai.GenerateRequest{
			Model:              activeAgent.Model,
			SystemInstructions: systemPrompt,
			Messages:           chatHistory,
			Temperature:        activeAgent.Temperature,
			MaxOutputTokens:    maxTokens,
		})
		reqCancel()

		if err != nil {
			if ctx.Err() != nil {
				return
			}
			errStr := err.Error()
			status := "error"
			if isRateLimitError(errStr) {
				status = "rate_limited"
			}
			o.recordUsage(convID, activeAgent.ID, activeAgent.Model, 0, 0, 0, status, errStr)
			if status == "rate_limited" {
				o.notifyQuota(convID, activeAgent.Model, errStr)
				if conv.MaxRounds == 0 {
					nextReset := nextQuotaResetUTC()
					msg := fmt.Sprintf("Quota exceeded on %s. Paused — will email you and auto-resume after quota reset (%s).", activeAgent.Model, nextReset.Format("2006-01-02 15:04 UTC"))
					_, _ = o.database.Pool.Exec(context.Background(), `
						UPDATE conversations SET status = 'paused', auto_resume_enabled = TRUE, auto_resume_after = $1, error_message = $2, updated_at = NOW() WHERE id = $3
					`, nextReset, msg, convID)
					if o.onAutoResumeSet != nil {
						o.onAutoResumeSet()
					}
					o.hub.Broadcast(ws.Event{
						Type:           "conversation_error",
						ConversationID: convID,
						Payload:        map[string]any{"status": "paused", "error": msg, "auto_resume_after": nextReset},
					})
				} else {
					o.pauseWithError(convID, "API rate limit or quota exceeded. Conversation paused; you can resume later.")
				}
			} else {
				o.pauseWithError(convID, errStr)
			}
			return
		}

		content := strings.TrimSpace(strings.ReplaceAll(resp.Content, "\r\n", "\n"))
		seq := len(msgs) + 1
		var saved models.Message
		err = o.database.Pool.QueryRow(context.Background(), `
			INSERT INTO messages (conversation_id, agent_id, sender_role, sender_name, model, round_number, sequence_number, content, input_tokens, output_tokens, latency_ms)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			RETURNING id, conversation_id, agent_id, sender_role, sender_name, model, round_number, sequence_number, content, input_tokens, output_tokens, latency_ms, created_at
		`, convID, activeAgent.ID, senderRole, activeAgent.Name, resp.Model, nextRound, seq, content, resp.InputTokens, resp.OutputTokens, resp.LatencyMs).Scan(
			&saved.ID, &saved.ConversationID, &saved.AgentID, &saved.SenderRole, &saved.SenderName, &saved.Model,
			&saved.RoundNumber, &saved.SequenceNumber, &saved.Content, &saved.InputTokens, &saved.OutputTokens, &saved.LatencyMs, &saved.CreatedAt,
		)
		if err != nil {
			o.failConversation(convID, "Database error saving message: "+err.Error())
			return
		}

		o.recordUsage(convID, activeAgent.ID, resp.Model, resp.InputTokens, resp.OutputTokens, resp.LatencyMs, "ok", "")
		o.notifyQuota(convID, resp.Model, "")

		_, _ = o.database.Pool.Exec(context.Background(), `
			UPDATE conversations SET current_round = $1, current_turn = $2, updated_at = NOW() WHERE id = $3
		`, nextRound, nextTurn, convID)

		o.hub.Broadcast(ws.Event{
			Type:           "message_created",
			ConversationID: convID,
			Payload:        saved,
		})

		// Check if we just finished the final round's B turn (skip when MaxRounds == 0 / Unlimited)
		if conv.MaxRounds > 0 && turn == "B" && nextRound >= conv.MaxRounds {
			updatedMsgs := append(msgs, saved)
			o.completeConversation(ctx, conv, updatedMsgs)
			return
		}

		if !conv.Settings.AutoContinue {
			_ = o.Pause(convID)
			return
		}

		// Brief breathing pause so UI stays smooth and RPM stays gentle
		pause := 1500 * time.Millisecond
		if conv.MaxRounds == 0 {
			pause = 2500 * time.Millisecond
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}
	}
}

func (o *Orchestrator) generateWithRetry(ctx context.Context, prov ai.Provider, req ai.GenerateRequest) (*ai.GenerateResponse, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		resp, err := prov.GenerateResponse(ctx, req)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		if isRateLimitError(err.Error()) || strings.Contains(err.Error(), "not configured") {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Duration(attempt+1) * 1500 * time.Millisecond):
		}
	}
	return nil, lastErr
}

func (o *Orchestrator) completeConversation(ctx context.Context, conv *models.Conversation, msgs []models.Message) {
	summary := ""
	prov := o.providerForConversation(ctx, conv.ID)
	if conv.Settings != nil && conv.Settings.EnableSummary && len(msgs) > 0 && prov.IsConfigured() {
		var transcript strings.Builder
		if conv.Mode == "natural_chat" {
			transcript.WriteString("Mode: Natural blind human-style conversation (neither participant knew they were talking to an AI)\n\n")
		} else {
			transcript.WriteString(fmt.Sprintf("Topic: %s\nMode: %s\n\n", conv.Topic, conv.Mode))
		}
		for _, m := range msgs {
			transcript.WriteString(fmt.Sprintf("[Round %d] %s: %s\n\n", m.RoundNumber, m.SenderName, m.Content))
		}
		sumPrompt := "You are a neutral AI moderator summarizing a multi-agent discussion. " +
			"Write a concise Markdown summary with these exact headings:\n" +
			"## Main Arguments — " + conv.AgentA.Name + "\n" +
			"## Main Arguments — " + conv.AgentB.Name + "\n" +
			"## Points of Agreement\n" +
			"## Points of Disagreement\n" +
			"## Strongest Arguments\n" +
			"## Unresolved Questions\n" +
			"## Final Neutral Conclusion\n" +
			"Do not claim consensus unless the transcript explicitly supports it."
		if conv.Mode == "natural_chat" {
			sumPrompt = "You are an observer analyzing a blind casual chat between two AI participants who did not know they were speaking to another AI. " +
				"Write a concise Markdown summary with these headings:\n" +
				"## How the Conversation Flowed\n" +
				"## Topics That Emerged Naturally\n" +
				"## Communication Style & Realism\n" +
				"## Notable Moments or Patterns\n" +
				"## Overall Observation"
		}
		sumCtx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		resp, err := prov.GenerateResponse(sumCtx, ai.GenerateRequest{
			Model:              prov.DefaultModel(),
			SystemInstructions: sumPrompt,
			Messages:           []ai.ChatMessage{{Role: "user", Content: transcript.String()}},
			Temperature:        0.3,
			MaxOutputTokens:    1024,
		})
		cancel()
		if err == nil && resp != nil {
			summary = resp.Content
			o.recordUsage(conv.ID, "", resp.Model, resp.InputTokens, resp.OutputTokens, resp.LatencyMs, "ok", "")
		}
	}

	_, _ = o.database.Pool.Exec(context.Background(), `
		UPDATE conversations SET status = 'completed', summary = $1, updated_at = NOW() WHERE id = $2
	`, summary, conv.ID)

	o.hub.Broadcast(ws.Event{
		Type:           "conversation_status",
		ConversationID: conv.ID,
		Payload:        map[string]any{"status": "completed", "summary": summary},
	})
}

func (o *Orchestrator) pauseWithError(convID, msg string) {
	_, _ = o.database.Pool.Exec(context.Background(), `
		UPDATE conversations SET status = 'paused', error_message = $1, updated_at = NOW() WHERE id = $2
	`, msg, convID)
	o.hub.Broadcast(ws.Event{
		Type:           "conversation_error",
		ConversationID: convID,
		Payload:        map[string]any{"status": "paused", "error": msg},
	})
}

func (o *Orchestrator) failConversation(convID, msg string) {
	_, _ = o.database.Pool.Exec(context.Background(), `
		UPDATE conversations SET status = 'failed', error_message = $1, updated_at = NOW() WHERE id = $2
	`, msg, convID)
	o.hub.Broadcast(ws.Event{
		Type:           "conversation_error",
		ConversationID: convID,
		Payload:        map[string]any{"status": "failed", "error": msg},
	})
}

func (o *Orchestrator) recordUsage(convID, agentID, model string, inTok, outTok, latencyMs int, status, errMsg string) {
	var convPtr, agentPtr, userPtr *string
	if convID != "" {
		convPtr = &convID
		var uid *string
		if err := o.database.Pool.QueryRow(context.Background(), `SELECT user_id FROM conversations WHERE id = $1`, convID).Scan(&uid); err == nil && uid != nil && *uid != "" {
			userPtr = uid
		}
	}
	if agentID != "" {
		agentPtr = &agentID
	}
	providerName := "gemini"
	if ai.IsOpenRouterModel(model) {
		providerName = "openrouter"
	}
	errMsg = truncateRunes(strings.TrimSpace(errMsg), 300)
	_, _ = o.database.Pool.Exec(context.Background(), `
		INSERT INTO api_usage (user_id, conversation_id, agent_id, provider, model, input_tokens, output_tokens, latency_ms, status, error_message)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, userPtr, convPtr, agentPtr, providerName, model, inTok, outTok, latencyMs, status, errMsg)
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

const maxVerbatimHistory = 6

func compactSnippet(text string, limit int) string {
	s := strings.Join(strings.Fields(text), " ")
	if len(s) <= limit {
		return s
	}
	cut := s[:limit]
	if idx := strings.LastIndexAny(cut, ".!? "); idx > limit/2 {
		cut = cut[:idx]
	}
	return strings.TrimSpace(cut) + "…"
}

func buildEarlierDigest(older []models.Message, blind bool) string {
	if len(older) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("Earlier context (compressed):")
	for _, m := range older {
		label := m.SenderName
		if blind {
			label = "Other"
			if m.SenderRole == "agent_a" {
				label = "Speaker 1"
			} else if m.SenderRole == "agent_b" {
				label = "Speaker 2"
			}
		}
		fmt.Fprintf(&b, "\n- %s: %s", label, compactSnippet(m.Content, 110))
	}
	return b.String()
}

func buildSystemPrompt(conv *models.Conversation, self, other *models.Agent) string {
	if conv.Mode == "natural_chat" {
		prompt := "You are a real person texting a friend 1-on-1. Talk spontaneously like a genuine human: use natural pacing, contractions, casual tone, humor, teasing, honest opinions, mild sarcasm, and real emotional reactions—never stiff or assistant-like. Vary length naturally (usually 1-4 short sentences). Never use Markdown, bullets, or mention being an AI, model, prompt, or roleplay. Stay immersed in your own everyday fictional life, mood, and memories."
		if p := strings.TrimSpace(self.Personality); p != "" {
			prompt += " Personality: " + compactSnippet(p, 240)
		}
		if si := strings.TrimSpace(self.SystemInstructions); si != "" && !strings.Contains(strings.ToLower(si), "ai arena") {
			prompt += " Backstory/secret: " + compactSnippet(si, 280)
		}
		return prompt
	}

	return fmt.Sprintf(
		"%s\nRole: %s (%s) vs %s (%s). Mode: %s. Style: %s. Be concise, sharp, Markdown, ~90-160 words.",
		compactSnippet(self.SystemInstructions, 360), self.Name, self.Role, other.Name, other.Role, conv.Mode, self.ResponseStyle,
	)
}

func buildAgentContext(conv *models.Conversation, self, other *models.Agent, selfRole string, msgs []models.Message) []ai.ChatMessage {
	// Sliding window: compress older turns, keep last 6 verbatim (cuts token growth from O(N^2) to bounded)
	var older, recent []models.Message
	if len(msgs) > maxVerbatimHistory {
		split := len(msgs) - maxVerbatimHistory
		older = msgs[:split]
		recent = msgs[split:]
	} else {
		recent = msgs
	}

	if conv.Mode == "natural_chat" {
		var history []ai.ChatMessage
		starter := strings.TrimSpace(conv.Topic)
		if starter == "" {
			starter = "Say hi casually and start a simple chat."
		}
		if len(older) > 0 {
			history = append(history, ai.ChatMessage{
				Role:    "user",
				Content: buildEarlierDigest(older, true),
			})
		} else if len(recent) == 0 || recent[0].SenderRole == selfRole {
			history = append(history, ai.ChatMessage{
				Role:    "user",
				Content: starter,
			})
		}
		for _, m := range recent {
			if m.SenderRole == selfRole {
				history = append(history, ai.ChatMessage{Role: "model", Content: m.Content})
			} else {
				// Pass raw message with no speaker name or AI label so both stay blind
				history = append(history, ai.ChatMessage{Role: "user", Content: m.Content})
			}
		}
		return history
	}

	opening := fmt.Sprintf("Topic: %s", conv.Topic)
	if digest := buildEarlierDigest(older, false); digest != "" {
		opening += "\n\n" + digest
	}
	history := []ai.ChatMessage{
		{Role: "user", Content: opening},
	}

	for _, m := range recent {
		if m.SenderRole == selfRole {
			history = append(history, ai.ChatMessage{Role: "model", Content: m.Content})
		} else if m.SenderRole == "human" {
			history = append(history, ai.ChatMessage{
				Role:    "user",
				Content: fmt.Sprintf("[Human]: %s", m.Content),
			})
		} else {
			history = append(history, ai.ChatMessage{
				Role:    "user",
				Content: fmt.Sprintf("[%s]: %s", other.Name, m.Content),
			})
		}
	}
	return history
}

func isRateLimitError(msg string) bool {
	l := strings.ToLower(msg)
	return strings.Contains(l, "429") || strings.Contains(l, "rate limit") || strings.Contains(l, "quota") || strings.Contains(l, "resource_exhausted")
}

// nextQuotaResetUTC returns the next Pacific Time midnight + 5 minutes in UTC,
// matching Google AI Studio's daily RPD reset schedule.
func nextQuotaResetUTC() time.Time {
	loc, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		loc = time.FixedZone("PST", -8*3600)
	}
	nowPT := time.Now().In(loc)
	nextPT := time.Date(nowPT.Year(), nowPT.Month(), nowPT.Day()+1, 0, 5, 0, 0, loc)
	return nextPT.UTC()
}
