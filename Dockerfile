# Stage 1: Build React 19 + TypeScript + Tailwind workstation SPA
FROM node:22-alpine AS web-builder
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npx tsc --noEmit && npx vite build --outDir /web-dist --emptyOutDir

# Stage 2: Build self-contained Go binary with embedded web bundle
FROM golang:1.27-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN rm -rf ./internal/webui/dist
COPY --from=web-builder /web-dist ./internal/webui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/modl-backend ./cmd/modl

# Stage 3: Minimal ARM64/AMD64 runtime (~35 MB image, ~15-30 MB RAM)
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata wget \
 && addgroup -g 10001 -S modl \
 && adduser -u 10001 -S -G modl -h /app modl \
 && mkdir -p /app/data/storage \
 && chown -R modl:modl /app
WORKDIR /app
COPY --from=builder /out/modl-backend /usr/local/bin/modl-backend

VOLUME ["/app/data"]
ENV PORT=8080 \
    MODL_DB_PATH=/app/data/modl.db \
    MODL_STORAGE_DIR=/app/data/storage \
    MODL_SINGLE_TENANT=true

USER modl
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/v1/health >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/local/bin/modl-backend"]
