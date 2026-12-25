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
	cfg EmailConfig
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
	return &Notifier{cfg: cfg}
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
