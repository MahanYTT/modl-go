# modl-go (Self-Hosted Single-Binary Backend & Workstation UI)

A lightweight, RAM-efficient Go + SQLite self-hosted implementation of the [modl.gg](https://github.com/modl-gg) Minecraft moderation platform, combining the REST/Protobuf APIs, Realtime WebSockets, and a full React 19 + TypeScript + Tailwind moderation workstation UI (`web/`) into a single binary.

## Credits & Attribution

Original platform architecture, protocol schemas, and Minecraft plugin integration belong to the **modl.gg** team:

- **Original Organization:** [github.com/modl-gg](https://github.com/modl-gg)
- **Original Java/Spring Boot Backend:** [modl-gg/backend](https://github.com/modl-gg/backend)
- **Original Web Panel:** [modl-gg/panel](https://github.com/modl-gg/panel)
- **Protobuf Contracts:** [modl-gg/proto](https://github.com/modl-gg/proto)
- **Minecraft Plugin:** [modl-gg/minecraft](https://github.com/modl-gg/minecraft)

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [`LICENSE`](./LICENSE) — in compliance with the upstream `modl-gg` repositories.

---

## Why `modl-go`?

Designed for self-hosting on a single VPS or Raspberry Pi ARM64 alongside your Minecraft server without MongoDB, Redis, Backblaze B2, or heavy JVM memory overhead:

- **100% API compatible** with `modl-plugin-lite` / `modl-gg/minecraft` (`v1` JSON, `v2` startup/sync, `v3` binary Protobuf, and `/v1/realtime/ws` WebSockets).
- **Clean `web/` Workstation Source Tree** — React 19 + TypeScript + Vite + Tailwind CSS v4 + Lucide Icons built directly into `internal/webui/dist/` and embedded in the Go binary (`Cmd+K` spotlight, split-pane ticket triage with AI Verdict analysis, 7-tab slide-over player inspector, live ticking punishment ledger, monospace regex log terminal, and interactive 9×6 `/punish` Chest GUI editor).
- **SQLite (WAL mode)** replaces MongoDB — zero external database required.
- **Local filesystem storage** replaces Backblaze B2 / S3 for uploaded media, server icons, and ticket/punishment evidence.
- **Flexible Authentication** — supports Password sign-in, WebAuthn Passkeys, and Email OTP (with console log fallback when `SMTP_HOST` is omitted).
- **Built-in AI Moderation** — supports OpenAI, Anthropic, or Gemini credentials configured in Settings (or `GEMINI_API_KEY`), with deterministic heuristic triage fallback when no external key is configured.

### Measured Benchmark vs. Upstream (`backend` + MongoDB)

Measured side-by-side under an identical concurrent load (10 workers: 300 logins, 180 punishments, 300 server syncs):

| Metric | `modl-go` (Go + SQLite) | Upstream (Java 21 + MongoDB) |
| :--- | :--- | :--- |
| **Cold Boot Time** | **0.75 s** | 7.06 s (~9.4x slower) |
| **Idle RAM** | **21.3 MB** | 741.6 MB (~34.8x higher) |
| **Peak Load RAM** | **33.5 MB** | 813.0 MB (~24.3x higher) |
| **Player Login** | **210.2 req/s** (47ms avg) | 113.8 req/s (87ms avg) |
| **Punishment Create** | **152.9 req/s** (65ms avg) | 122.4 req/s (81ms avg) |
| **Server Sync** | **204.6 req/s** (48ms avg) | 201.9 req/s (48ms avg) |

---

## Quick Start (Binary)

```bash
# Optional: rebuild embedded frontend assets from web/
cd web && npm ci && npm run build && cd ..

# Build single self-contained binary
go build -ldflags="-s -w" -o modl-backend ./cmd/modl

# Run (auto-provisions your server & owner account on first boot)
MODL_BOOTSTRAP_SERVER_NAME="OrbitalSMP" \
MODL_BOOTSTRAP_DOMAIN="localhost" \
MODL_BOOTSTRAP_ADMIN_EMAIL="admin@example.com" \
MODL_BOOTSTRAP_ADMIN_PASSWORD="change-me-now" \
./modl-backend
```

Check the startup log for your generated `api_key=...` (or set `MODL_BOOTSTRAP_API_KEY` yourself) to configure `modl-plugin-lite`, then open `http://localhost:8080` in your browser and sign in with your password, passkey, or 6-digit OTP code.

## Quick Start (Docker Compose — 3-Stage Build, ARM64 & AMD64 Ready)

```bash
docker compose up -d --build
docker compose logs -f modl
```

Persistent SQLite database and uploaded files are stored in the `modl_data` volume (`/app/data`).

## Frontend Development (`web/`)

```bash
cd web
npm install
npm run dev      # Vite dev server with proxy to :8080
npm run build    # Typechecks & builds directly into ../internal/webui/dist/
```

## Environment Variables

See [`.env.example`](./.env.example) for all configuration options.

## Running Tests

```bash
go test ./...
```
