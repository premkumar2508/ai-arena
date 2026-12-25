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

func (n *Notifier) SendNewUserAlert(ctx context.Context, name, email, event string) error {
	if !n.Enabled() {
		log.Printf("email notify skipped (no RESEND_API_KEY or SMTP_USER/SMTP_PASS configured) for %s (%s)", email, event)
		return nil
	}

	if name == "" {
		name = "New User"
	}
	ts := time.Now().UTC().Format("2006-01-02 15:04:05 UTC")
	subject := fmt.Sprintf("AI ARENA: New user %s (%s)", event, email)
	body := fmt.Sprintf(
		"Hello!\n\nA user just %s on AI ARENA:\n\nName:  %s\nEmail: %s\nTime:  %s\n\n— AI ARENA",
		event, name, email, ts,
	)

	// Prefer Resend HTTPS API when configured (works on Render free tier even if SMTP ports are restricted)
	if n.cfg.ResendAPIKey != "" {
		return n.sendViaResend(ctx, subject, body)
	}
	return n.sendViaSMTP(subject, body)
}

func (n *Notifier) sendViaResend(ctx context.Context, subject, body string) error {
	payload := map[string]any{
		"from":    n.cfg.ResendFrom,
		"to":      []string{n.cfg.NotifyTo},
		"subject": subject,
		"text":    body,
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
