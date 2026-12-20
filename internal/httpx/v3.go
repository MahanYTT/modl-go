package httpx

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"modl-go/internal/config"
	"modl-go/internal/models"
)

// ModlServerVersion matches the Modl v3.0.0-rc.1 plugin protocol contract.
const ModlServerVersion = "3.0.0-rc.1"

const (
	HeaderPluginVersion = "X-Modl-Plugin-Version"
	HeaderServerVersion = "X-Modl-Server-Version"
	HeaderCompatibility = "X-Modl-Compatibility"
	HeaderBootID        = "X-Modl-Boot-Id"
	HeaderPlatform      = "X-Modl-Platform"
	HeaderSessionKey    = "X-Modl-Session-Key"
)

// IsV3Plugin returns true when the request carries a Modl 3.x plugin header.
func IsV3Plugin(r *http.Request) bool {
	if r == nil {
		return false
	}
	v := strings.TrimSpace(r.Header.Get(HeaderPluginVersion))
	return strings.HasPrefix(v, "3.")
}

// PluginCompatible mirrors Modl v3 ReleaseVersion.compatibleWith:
// - empty version (legacy v2.3.2 plugins during transition): allowed
// - prerelease server (e.g. 3.0.0-rc.1): requires exact match for 3.x plugins
// - release server (e.g. 3.0.1): requires matching MAJOR.MINOR
func PluginCompatible(pluginVersion string) bool {
	pv := strings.TrimSpace(pluginVersion)
	if pv == "" {
		return true
	}
	sv := ModlServerVersion
	if strings.Contains(sv, "-") || strings.Contains(pv, "-") {
		return strings.EqualFold(pv, sv)
	}
	pParts := strings.Split(pv, ".")
	sParts := strings.Split(sv, ".")
	if len(pParts) < 2 || len(sParts) < 2 {
		return pv == sv
	}
	return pParts[0] == sParts[0] && pParts[1] == sParts[1]
}

// V3CompatHeadersMiddleware attaches X-Modl-Server-Version to Minecraft API responses
// and enforces compatibility for 3.x plugins that send mismatched prerelease/major.minor versions.
func V3CompatHeadersMiddleware() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set(HeaderServerVersion, ModlServerVersion)
			pv := strings.TrimSpace(r.Header.Get(HeaderPluginVersion))
			if pv != "" && strings.HasPrefix(pv, "3.") {
				if !PluginCompatible(pv) {
					w.Header().Set(HeaderCompatibility, "mismatch")
					WriteError(w, r, http.StatusConflict, "Plugin version "+pv+" is not compatible with server version "+ModlServerVersion)
					return
				}
				w.Header().Set(HeaderCompatibility, "compatible")
			}
			next.ServeHTTP(w, r)
		})
	}
}

// PanelOrigin resolves the public panel base URL for a server.
// When CustomDomain is empty or a bare slug without a dot (e.g. "smp" in single-tenant mode),
// it falls back to cfg.ModlDomain so links in /modl panel, /report, and /modl status are valid URLs.
func PanelOrigin(srv *models.Server, cfg *config.Config) string {
	dom := ""
	if srv != nil {
		if d := strings.TrimSpace(srv.CustomDomainOverride); d != "" {
			dom = d
		} else {
			dom = strings.TrimSpace(srv.CustomDomain)
		}
	}
	isBareSlug := dom != "" &&
		!strings.Contains(dom, ".") &&
		!strings.HasPrefix(dom, "localhost") &&
		!strings.HasPrefix(dom, "http://") &&
		!strings.HasPrefix(dom, "https://")
	if cfg != nil {
		if md := strings.TrimSpace(cfg.ModlDomain); md != "" && (dom == "" || isBareSlug) {
			dom = md
		}
	}
	if dom == "" {
		return "https://localhost"
	}
	dom = strings.TrimRight(dom, "/")
	if strings.HasPrefix(dom, "http://") || strings.HasPrefix(dom, "https://") {
		return dom
	}
	if strings.HasPrefix(dom, "localhost") || strings.HasPrefix(dom, "127.0.0.1") {
		return "http://" + dom
	}
	return "https://" + dom
}

// MaxBodyBytesMiddleware caps incoming HTTP request bodies (v3 RequestBodyLimitFilter = 16 MiB).
func MaxBodyBytesMiddleware(maxBytes int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil && maxBytes > 0 {
				r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// AuthRateLimiter implements an in-memory sliding-window rate limiter for panel auth endpoints.
type AuthRateLimiter struct {
	mu      sync.Mutex
	window  time.Duration
	limit   int
	buckets map[string][]time.Time
}

func NewAuthRateLimiter(limit int, window time.Duration) *AuthRateLimiter {
	return &AuthRateLimiter{
		window:  window,
		limit:   limit,
		buckets: make(map[string][]time.Time),
	}
}

func (l *AuthRateLimiter) Allow(key string) bool {
	if l == nil || l.limit <= 0 {
		return true
	}
	k := strings.ToLower(strings.TrimSpace(key))
	if k == "" {
		return true
	}
	now := time.Now()
	cutoff := now.Add(-l.window)

	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.buckets) > 4096 {
		for bk, ts := range l.buckets {
			if len(ts) == 0 || ts[len(ts)-1].Before(cutoff) {
				delete(l.buckets, bk)
			}
		}
	}

	ts := l.buckets[k]
	kept := ts[:0]
	for _, t := range ts {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= l.limit {
		l.buckets[k] = kept
		return false
	}
	l.buckets[k] = append(kept, now)
	return true
}
