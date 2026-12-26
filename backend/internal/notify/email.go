package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/smtp"
	"strings"
	"sync"
	"time"
)

type EmailConfig struct {
	NotifyTo     string
	SMTPHost     string
	SMTPPort     string
	SMTPUser     string
	SMTPPass     string
	ResendAPIKey string
	ResendFrom   string
}

type Notifier struct {
	cfg           EmailConfig
	mu            sync.Mutex
	alertCooldown map[string]time.Time
}

func NewNotifier(cfg EmailConfig) *Notifier {
	if cfg.SMTPHost == "" {
		cfg.SMTPHost = "smtp.gmail.com"
	}
	if cfg.SMTPPort == "" {
		cfg.SMTPPort = "587"
	}
	if cfg.ResendFrom == "" {
		cfg.ResendFrom = "AI ARENA <onboarding@resend.dev>"
	}
	return &Notifier{
		cfg:           cfg,
		alertCooldown: make(map[string]time.Time),
	}
}

func (n *Notifier) Enabled() bool {
	if n.cfg.NotifyTo == "" {
		return false
	}
	return n.cfg.ResendAPIKey != "" || (n.cfg.SMTPUser != "" && n.cfg.SMTPPass != "")
}

func (n *Notifier) SendNewUserAlert(ctx context.Context, name, email, event, approveURL, rejectURL string) error {
	if !n.Enabled() {
		log.Printf("email notify skipped (no RESEND_API_KEY or SMTP_USER/SMTP_PASS configured) for %s (%s)", email, event)
		return nil
	}

	if name == "" {
		name = "New User"
	}
	ts := time.Now().UTC().Format("2006-01-02 15:04:05 UTC")
	subject := fmt.Sprintf("AI ARENA: Approval Needed — %s (%s)", name, email)
	textBody := fmt.Sprintf(
		"Hello!\n\nA new user requested access to AI ARENA:\n\nName:  %s\nEmail: %s\nEvent: %s\nTime:  %s\n\nApprove: %s\nReject:  %s\n\n— AI ARENA",
		name, email, event, ts, approveURL, rejectURL,
	)

	htmlBody := fmt.Sprintf(`
<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;background:#0f1420;color:#f1f5f9;padding:28px;border-radius:16px;border:1px solid #1e293b;">
  <h2 style="margin:0 0 8px;color:#ffffff;font-size:20px;">AI ARENA — Access Request</h2>
  <p style="margin:0 0 20px;color:#94a3b8;font-size:14px;">A new user just %s and is waiting for your permission.</p>
  <div style="background:#151c2c;padding:16px;border-radius:12px;margin-bottom:22px;font-size:13px;line-height:1.7;">
    <div><strong style="color:#94a3b8;">Name:</strong> %s</div>
    <div><strong style="color:#94a3b8;">Email:</strong> %s</div>
    <div><strong style="color:#94a3b8;">Time:</strong> %s</div>
  </div>
  <div style="display:flex;gap:12px;">
    <a href="%s" style="display:inline-block;background:#10b981;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;margin-right:10px;">Approve Access</a>
    <a href="%s" style="display:inline-block;background:#ef4444;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;">Reject</a>
  </div>
  <p style="margin:22px 0 0;color:#64748b;font-size:11px;">Only approve people you recognize. Clicking a button updates access immediately in Neon PostgreSQL.</p>
</div>`, event, name, email, ts, approveURL, rejectURL)

	// Prefer Resend HTTPS API when configured (works on Render free tier even if SMTP ports are restricted)
	if n.cfg.ResendAPIKey != "" {
		return n.sendViaResend(ctx, subject, textBody, htmlBody)
	}
	return n.sendViaSMTP(subject, textBody)
}

func (n *Notifier) sendViaResend(ctx context.Context, subject, textBody, htmlBody string) error {
	payload := map[string]any{
		"from":    n.cfg.ResendFrom,
		"to":      []string{n.cfg.NotifyTo},
		"subject": subject,
		"text":    textBody,
		"html":    htmlBody,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+n.cfg.ResendAPIKey)
	req.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("Resend API returned status %d", resp.StatusCode)
	}
	return nil
}

func (n *Notifier) sendViaSMTP(subject, body string) error {
	addr := n.cfg.SMTPHost + ":" + n.cfg.SMTPPort
	pass := strings.ReplaceAll(n.cfg.SMTPPass, " ", "")
	auth := smtp.PlainAuth("", n.cfg.SMTPUser, pass, n.cfg.SMTPHost)

	msg := strings.Join([]string{
		"From: " + n.cfg.SMTPUser,
		"To: " + n.cfg.NotifyTo,
		"Subject: " + subject,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=\"UTF-8\"",
		"",
		body,
	}, "\r\n")

	return smtp.SendMail(addr, auth, n.cfg.SMTPUser, []string{n.cfg.NotifyTo}, []byte(msg))
}

type UserModelUsageRow struct {
	UserLabel    string
	Model        string
	Requests     int
	InputTokens  int
	OutputTokens int
	DailyLimit   int
	PercentUsed  float64
	Remaining    int
}

func (n *Notifier) SendDailyUsageReport(ctx context.Context, dateLabel string, rows []UserModelUsageRow) error {
	if !n.Enabled() {
		log.Printf("daily usage email skipped (no RESEND_API_KEY or SMTP configured)")
		return nil
	}

	subject := fmt.Sprintf("AI ARENA: Daily Usage Report — %s", dateLabel)
	var text strings.Builder
	fmt.Fprintf(&text, "AI ARENA Daily Usage Report (%s)\n\n", dateLabel)

	var htmlRows strings.Builder
	if len(rows) == 0 {
		text.WriteString("No API requests were recorded today.\n")
		htmlRows.WriteString(`<tr><td colspan="5" style="padding:14px;text-align:center;color:#94a3b8;">No API requests recorded today.</td></tr>`)
	} else {
		for _, r := range rows {
			totalTok := r.InputTokens + r.OutputTokens
			fmt.Fprintf(&text, "- %s | %s | %d/%d req (%.1f%% used, %d left) | %d tokens\n",
				r.UserLabel, r.Model, r.Requests, r.DailyLimit, r.PercentUsed, r.Remaining, totalTok)
			barColor := "#3b82f6"
			if r.PercentUsed >= 85 {
				barColor = "#ef4444"
			} else if r.PercentUsed >= 60 {
				barColor = "#f59e0b"
			}
			barWidth := r.PercentUsed
			if barWidth > 100 {
				barWidth = 100
			}
			fmt.Fprintf(&htmlRows, `
<tr style="border-bottom:1px solid #1e293b;font-size:12px;">
  <td style="padding:10px 8px;color:#f1f5f9;">%s</td>
  <td style="padding:10px 8px;color:#93c5fd;">%s</td>
  <td style="padding:10px 8px;color:#cbd5e1;text-align:right;">%d / %d</td>
  <td style="padding:10px 8px;min-width:110px;">
    <div style="font-size:11px;color:#e2e8f0;margin-bottom:4px;">%.1f%% used · %d left</div>
    <div style="height:6px;background:#1e293b;border-radius:99px;overflow:hidden;">
      <div style="height:6px;width:%.1f%%;background:%s;"></div>
    </div>
  </td>
  <td style="padding:10px 8px;color:#c4b5fd;text-align:right;">%d tok</td>
</tr>`, r.UserLabel, r.Model, r.Requests, r.DailyLimit, r.PercentUsed, r.Remaining, barWidth, barColor, totalTok)
		}
	}

	htmlBody := fmt.Sprintf(`
<div style="font-family:Inter,Arial,sans-serif;max-width:680px;margin:0 auto;background:#0f1420;color:#f1f5f9;padding:24px;border-radius:16px;border:1px solid #1e293b;">
  <h2 style="margin:0 0 6px;color:#ffffff;font-size:19px;">AI ARENA — Daily Usage Report</h2>
  <p style="margin:0 0 18px;color:#94a3b8;font-size:13px;">Summary for <strong>%s</strong> (UTC). Percentages reflect your configured <code>DAILY_REQUEST_LIMIT</code> budget per user/model.</p>
  <table style="width:100%%;border-collapse:collapse;background:#151c2c;border-radius:10px;overflow:hidden;">
    <thead>
      <tr style="background:#0b1020;color:#94a3b8;font-size:11px;text-align:left;">
        <th style="padding:10px 8px;">User</th>
        <th style="padding:10px 8px;">Model</th>
        <th style="padding:10px 8px;text-align:right;">Requests</th>
        <th style="padding:10px 8px;">Budget Used / Remaining</th>
        <th style="padding:10px 8px;text-align:right;">Tokens</th>
      </tr>
    </thead>
    <tbody>%s</tbody>
  </table>
  <p style="margin:16px 0 0;color:#64748b;font-size:11px;">Adjust <code>DAILY_REQUEST_LIMIT</code> or <code>DAILY_REPORT_HOUR_UTC</code> anytime in Render Environment Variables.</p>
</div>`, dateLabel, htmlRows.String())

	if n.cfg.ResendAPIKey != "" {
		return n.sendViaResend(ctx, subject, text.String(), htmlBody)
	}
	return n.sendViaSMTP(subject, text.String())
}

// SendQuotaExceededAlert sends an immediate alert email when a user hits a model's quota
// or crosses DAILY_REQUEST_LIMIT, rate-limited to once per (user, model) per 30 minutes.
func (n *Notifier) SendQuotaExceededAlert(ctx context.Context, userLabel, model, reason string, usedToday, dailyLimit int) error {
	if !n.Enabled() {
		return nil
	}

	key := strings.ToLower(userLabel + "::" + model)
	n.mu.Lock()
	if last, ok := n.alertCooldown[key]; ok && time.Since(last) < 30*time.Minute {
		n.mu.Unlock()
		return nil
	}
	n.alertCooldown[key] = time.Now()
	n.mu.Unlock()

	ts := time.Now().UTC().Format("2006-01-02 15:04:05 UTC")
	subject := fmt.Sprintf("AI ARENA ALERT: Quota exceeded — %s on %s", userLabel, model)
	textBody := fmt.Sprintf(
		"Quota Exceeded Alert\n\nUser:   %s\nModel:  %s\nReason: %s\nUsed Today: %d / %d\nTime:   %s\n\n— AI ARENA",
		userLabel, model, reason, usedToday, dailyLimit, ts,
	)
	htmlBody := fmt.Sprintf(`
<div style="font-family:Inter,Arial,sans-serif;max-width:540px;margin:0 auto;background:#0f1420;color:#f1f5f9;padding:26px;border-radius:16px;border:1px solid #7f1d1d;">
  <div style="display:inline-block;padding:4px 12px;border-radius:999px;background:#ef444422;color:#f87171;font-size:11px;font-weight:600;margin-bottom:12px;">QUOTA ALERT</div>
  <h2 style="margin:0 0 8px;color:#ffffff;font-size:19px;">Model Quota Exceeded</h2>
  <p style="margin:0 0 18px;color:#94a3b8;font-size:13px;">A user hit a quota or daily limit on AI ARENA.</p>
  <div style="background:#151c2c;padding:16px;border-radius:12px;font-size:13px;line-height:1.8;">
    <div><strong style="color:#94a3b8;">User:</strong> %s</div>
    <div><strong style="color:#94a3b8;">Model:</strong> <span style="color:#93c5fd;">%s</span></div>
    <div><strong style="color:#94a3b8;">Used Today:</strong> %d / %d requests</div>
    <div><strong style="color:#94a3b8;">Reason:</strong> <span style="color:#fca5a5;">%s</span></div>
    <div><strong style="color:#94a3b8;">Time:</strong> %s</div>
  </div>
  <p style="margin:16px 0 0;color:#64748b;font-size:11px;">Duplicate alerts for the same user &amp; model are paused for 30 minutes to prevent inbox spam.</p>
</div>`, userLabel, model, usedToday, dailyLimit, reason, ts)

	if n.cfg.ResendAPIKey != "" {
		return n.sendViaResend(ctx, subject, textBody, htmlBody)
	}
	return n.sendViaSMTP(subject, textBody)
}

// SendAutoResumeAlert emails the admin right before an unlimited-round conversation
// automatically restarts after the daily quota reset.
func (n *Notifier) SendAutoResumeAlert(ctx context.Context, title, convID, resumeTime, modelsLabel string) error {
	if !n.Enabled() {
		log.Printf("auto-resume email skipped (no email provider configured) for %s", title)
		return nil
	}
	subject := fmt.Sprintf("AI ARENA: Quota Reset — Resuming \"%s\"", title)
	textBody := fmt.Sprintf(
		"Quota Reset Notification\n\nThe daily quota window has reset and AI ARENA is about to automatically resume your unlimited conversation:\n\nConversation: %s\nModels:       %s\nResuming At:  %s\n\n— AI ARENA",
		title, modelsLabel, resumeTime,
	)
	htmlBody := fmt.Sprintf(`
<div style="font-family:Inter,Arial,sans-serif;max-width:540px;margin:0 auto;background:#0f1420;color:#f1f5f9;padding:26px;border-radius:16px;border:1px solid #065f46;">
  <div style="display:inline-block;padding:4px 12px;border-radius:999px;background:#10b98122;color:#34d399;font-size:11px;font-weight:600;margin-bottom:12px;">QUOTA RESET · AUTO-RESUMING</div>
  <h2 style="margin:0 0 8px;color:#ffffff;font-size:19px;">Conversation Starting Again</h2>
  <p style="margin:0 0 18px;color:#94a3b8;font-size:13px;">The daily quota has reset. AI ARENA is automatically resuming your unlimited conversation now.</p>
  <div style="background:#151c2c;padding:16px;border-radius:12px;font-size:13px;line-height:1.8;">
    <div><strong style="color:#94a3b8;">Conversation:</strong> %s</div>
    <div><strong style="color:#94a3b8;">Models:</strong> <span style="color:#93c5fd;">%s</span></div>
    <div><strong style="color:#94a3b8;">Resuming At:</strong> %s</div>
    <div><strong style="color:#94a3b8;">ID:</strong> <code>%s</code></div>
  </div>
  <p style="margin:16px 0 0;color:#64748b;font-size:11px;">Open AI ARENA anytime to watch live, pause, or stop this conversation.</p>
</div>`, title, modelsLabel, resumeTime, convID)

	if n.cfg.ResendAPIKey != "" {
		return n.sendViaResend(ctx, subject, textBody, htmlBody)
	}
	return n.sendViaSMTP(subject, textBody)
}
