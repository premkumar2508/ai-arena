package auth

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

type contextKey string

const userContextKey contextKey = "auth_user"

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

func WithUser(ctx context.Context, u *User) context.Context {
	return context.WithValue(ctx, userContextKey, u)
}

func UserFromContext(ctx context.Context) *User {
	u, _ := ctx.Value(userContextKey).(*User)
	return u
}

type jwk struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	Kid string `json:"kid"`
	X   string `json:"x"`
	Alg string `json:"alg"`
}

type jwksResponse struct {
	Keys []jwk `json:"keys"`
}

type Verifier struct {
	jwksURL string
	baseURL string

	mu       sync.RWMutex
	keys     map[string]ed25519.PublicKey
	fetchedAt time.Time
}

func NewVerifier(jwksURL, baseURL string) *Verifier {
	return &Verifier{
		jwksURL: strings.TrimSpace(jwksURL),
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		keys:    make(map[string]ed25519.PublicKey),
	}
}

func (v *Verifier) Enabled() bool {
	return v != nil && v.jwksURL != ""
}

func (v *Verifier) refreshKeys(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch JWKS: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("JWKS endpoint returned status %d", resp.StatusCode)
	}

	var payload jwksResponse
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return fmt.Errorf("decode JWKS: %w", err)
	}

	parsed := make(map[string]ed25519.PublicKey)
	for _, k := range payload.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" || k.X == "" {
			continue
		}
		raw, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil || len(raw) != ed25519.PublicKeySize {
			continue
		}
		kid := k.Kid
		if kid == "" {
			kid = "default"
		}
		parsed[kid] = ed25519.PublicKey(raw)
	}
	if len(parsed) == 0 {
		return errors.New("no valid Ed25519 keys found in JWKS")
	}

	v.mu.Lock()
	v.keys = parsed
	v.fetchedAt = time.Now()
	v.mu.Unlock()
	return nil
}

func (v *Verifier) getKey(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	if kid == "" {
		kid = "default"
	}
	v.mu.RLock()
	age := time.Since(v.fetchedAt)
	key, ok := v.keys[kid]
	anyKey := firstKey(v.keys)
	v.mu.RUnlock()

	if ok && age < 10*time.Minute {
		return key, nil
	}
	if err := v.refreshKeys(ctx); err != nil {
		if ok {
			return key, nil
		}
		if anyKey != nil {
			return anyKey, nil
		}
		return nil, err
	}

	v.mu.RLock()
	defer v.mu.RUnlock()
	if k, found := v.keys[kid]; found {
		return k, nil
	}
	if k := firstKey(v.keys); k != nil {
		return k, nil
	}
	return nil, fmt.Errorf("signing key %q not found", kid)
}

func firstKey(m map[string]ed25519.PublicKey) ed25519.PublicKey {
	for _, k := range m {
		return k
	}
	return nil
}

func (v *Verifier) VerifyToken(ctx context.Context, token string) (*User, error) {
	if !v.Enabled() {
		return nil, errors.New("auth verifier not enabled")
	}
	token = strings.TrimSpace(token)
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("invalid JWT format")
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, errors.New("invalid JWT header encoding")
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		return nil, errors.New("invalid JWT header JSON")
	}
	if header.Alg != "EdDSA" {
		return nil, fmt.Errorf("unsupported JWT algorithm: %s", header.Alg)
	}

	pubKey, err := v.getKey(ctx, header.Kid)
	if err != nil {
		return nil, err
	}

	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, errors.New("invalid JWT signature encoding")
	}
	signingInput := []byte(parts[0] + "." + parts[1])
	if !ed25519.Verify(pubKey, signingInput, sig) {
		return nil, errors.New("invalid JWT signature")
	}

	claimsBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, errors.New("invalid JWT payload encoding")
	}
	var claims struct {
		Sub   string `json:"sub"`
		Email string `json:"email"`
		Name  string `json:"name"`
		Exp   int64  `json:"exp"`
		Iss   string `json:"iss"`
	}
	if err := json.Unmarshal(claimsBytes, &claims); err != nil {
		return nil, errors.New("invalid JWT payload JSON")
	}

	if claims.Exp > 0 && time.Now().Unix() > claims.Exp {
		return nil, errors.New("JWT token expired")
	}
	if claims.Sub == "" {
		return nil, errors.New("JWT missing sub claim")
	}

	return &User{
		ID:    claims.Sub,
		Email: claims.Email,
		Name:  claims.Name,
	}, nil
}

func ExtractBearerOrQuery(r *http.Request) string {
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(authHeader), "bearer ") {
		return strings.TrimSpace(authHeader[7:])
	}
	return strings.TrimSpace(r.URL.Query().Get("token"))
}
