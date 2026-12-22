package httpx

import (
	"net/http"
	"strconv"
	"sync"
	"time"
)

type tokenBucket struct {
	tokens   float64
	lastSeen time.Time
}

type RateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*tokenBucket
	rate    float64
	burst   float64
	maxKeys int
	sweptAt time.Time
}

func NewRateLimiter(perMinute float64, burst int) *RateLimiter {
	if perMinute <= 0 {
		perMinute = 60
	}
	if burst < 1 {
		burst = 1
	}
	return &RateLimiter{
		buckets: make(map[string]*tokenBucket),
		rate:    perMinute / 60.0,
		burst:   float64(burst),
		maxKeys: 8192,
		sweptAt: time.Now(),
	}
}

func (rl *RateLimiter) Allow(key string) (bool, int) {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()

	if now.Sub(rl.sweptAt) > 2*time.Minute || len(rl.buckets) > rl.maxKeys {
		cutoff := now.Add(-10 * time.Minute)
		for k, b := range rl.buckets {
			if b.lastSeen.Before(cutoff) {
				delete(rl.buckets, k)
			}
		}
		if len(rl.buckets) > rl.maxKeys {
			clear(rl.buckets)
		}
		rl.sweptAt = now
	}

	b, ok := rl.buckets[key]
	if !ok {
		b = &tokenBucket{tokens: rl.burst, lastSeen: now}
		rl.buckets[key] = b
	} else {
		elapsed := now.Sub(b.lastSeen).Seconds()
		if elapsed > 0 {
			b.tokens += elapsed * rl.rate
			if b.tokens > rl.burst {
				b.tokens = rl.burst
			}
		}
		b.lastSeen = now
	}

	if b.tokens >= 1.0 {
		b.tokens -= 1.0
		return true, 0
	}
	retrySec := int((1.0-b.tokens)/rl.rate) + 1
	if retrySec < 1 {
		retrySec = 1
	}
	return false, retrySec
}

func RateLimitMiddleware(enabled bool, rl *RateLimiter, scope string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !enabled || rl == nil {
				next.ServeHTTP(w, r)
				return
			}
			key := scope + ":" + GetClientIP(r)
			ok, retryAfter := rl.Allow(key)
			if !ok {
				w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
				WriteErrorCode(w, r, http.StatusTooManyRequests, "RATE_LIMITED", "Too many requests, please try again later")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
