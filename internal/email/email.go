package email

import (
	"crypto/tls"
	"errors"
	"fmt"
	"html"
	"log"
	"net"
	"net/smtp"
	"strings"
	"time"

	"modl-go/internal/config"
)

type Sender struct {
	cfg *config.Config
}

func NewSender(cfg *config.Config) *Sender {
	return &Sender{cfg: cfg}
}

func (s *Sender) IsConfigured() bool {
	return strings.TrimSpace(s.cfg.SMTPHost) != ""
}

func sanitizeHeader(v string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(v))
}

func (s *Sender) Send(to, subject, htmlBody string) error {
	cleanTo := sanitizeHeader(to)
	cleanSubject := sanitizeHeader(subject)
	if cleanTo == "" {
		return errors.New("recipient email is empty")
	}
	if !s.IsConfigured() {
		if s.cfg.DevelopmentMode {
			log.Printf("[EMAIL-FALLBACK] To=%s | Subject=%s | Body=%s", cleanTo, cleanSubject, stripTags(htmlBody))
		} else {
			log.Printf("[EMAIL-FALLBACK] SMTP not configured; suppressed email to=%s (enable MODL_DEVELOPMENT_MODE=true to print codes in dev logs)", cleanTo)
		}
		return nil
	}
	emailDomain := sanitizeHeader(s.cfg.EmailDomain)
	if emailDomain == "" {
		emailDomain = "localhost"
	}
	from := fmt.Sprintf("noreply@%s", emailDomain)
	if s.cfg.SMTPUsername != "" && strings.Contains(s.cfg.SMTPUsername, "@") {
		from = sanitizeHeader(s.cfg.SMTPUsername)
	}
	addr := net.JoinHostPort(s.cfg.SMTPHost, fmt.Sprintf("%d", s.cfg.SMTPPort))
	msg := strings.Join([]string{
		fmt.Sprintf("From: %s <%s>", emailDomain, from),
		fmt.Sprintf("To: %s", cleanTo),
		fmt.Sprintf("Subject: %s", cleanSubject),
		"MIME-Version: 1.0",
		"Content-Type: text/html; charset=UTF-8",
		"",
		htmlBody,
	}, "\r\n")

	var auth smtp.Auth
	if s.cfg.SMTPAuth && s.cfg.SMTPUsername != "" {
		auth = smtp.PlainAuth("", s.cfg.SMTPUsername, s.cfg.SMTPPassword, s.cfg.SMTPHost)
	}

	tlsCfg := &tls.Config{ServerName: s.cfg.SMTPHost, MinVersion: tls.VersionTLS12}
	var c *smtp.Client
	var err error
	if s.cfg.SMTPTLS && s.cfg.SMTPPort == 465 {
		dialer := &net.Dialer{Timeout: 10 * time.Second}
		conn, dialErr := tls.DialWithDialer(dialer, "tcp", addr, tlsCfg)
		if dialErr != nil {
			return dialErr
		}
		_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
		c, err = smtp.NewClient(conn, s.cfg.SMTPHost)
		if err != nil {
			_ = conn.Close()
			return err
		}
	} else {
		conn, dialErr := net.DialTimeout("tcp", addr, 10*time.Second)
		if dialErr != nil {
			return dialErr
		}
		_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
		c, err = smtp.NewClient(conn, s.cfg.SMTPHost)
		if err != nil {
			_ = conn.Close()
			return err
		}
	}
	defer c.Close()

	if s.cfg.SMTPTLS && s.cfg.SMTPPort != 465 {
		ok, _ := c.Extension("STARTTLS")
		if !ok {
			return errors.New("SMTP server does not support STARTTLS")
		}
		if err := c.StartTLS(tlsCfg); err != nil {
			return err
		}
	}
	if auth != nil {
		if err := c.Auth(auth); err != nil {
			return err
		}
	}
	if err := c.Mail(from); err != nil {
		return err
	}
	if err := c.Rcpt(cleanTo); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write([]byte(msg)); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return c.Quit()
}

func (s *Sender) SendAuthCode(to, serverName, code string) error {
	escServer := html.EscapeString(serverName)
	escCode := html.EscapeString(code)
	body := fmt.Sprintf("<p>Your login verification code for <b>%s</b> is:</p><h2>%s</h2><p>This code expires in 5 minutes.</p>", escServer, escCode)
	return s.Send(to, fmt.Sprintf("[%s] Verification code: %s", sanitizeHeader(serverName), sanitizeHeader(code)), body)
}

func (s *Sender) SendInvitation(to, serverName, inviteURL string) error {
	escServer := html.EscapeString(serverName)
	escURL := html.EscapeString(inviteURL)
	body := fmt.Sprintf("<p>You have been invited to join the staff team on <b>%s</b>.</p><p><a href=\"%s\">Accept Invitation</a></p>", escServer, escURL)
	return s.Send(to, fmt.Sprintf("[%s] Staff Invitation", sanitizeHeader(serverName)), body)
}

func (s *Sender) SendTicketVerification(to, serverName, code string) error {
	escServer := html.EscapeString(serverName)
	escCode := html.EscapeString(code)
	body := fmt.Sprintf("<p>Your ticket verification code for <b>%s</b> is:</p><h2>%s</h2>", escServer, escCode)
	return s.Send(to, fmt.Sprintf("[%s] Ticket Verification Code: %s", sanitizeHeader(serverName), sanitizeHeader(code)), body)
}

func stripTags(s string) string {
	var b strings.Builder
	inTag := false
	for _, r := range s {
		switch r {
		case '<':
			inTag = true
		case '>':
			inTag = false
			b.WriteByte(' ')
		default:
			if !inTag {
				b.WriteRune(r)
			}
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}
