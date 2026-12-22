package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata"

	"modl-go/internal/ai"
	"modl-go/internal/config"
	"modl-go/internal/db"
	"modl-go/internal/email"
	"modl-go/internal/httpx"
	"modl-go/internal/models"
	"modl-go/internal/modules/analytics"
	"modl-go/internal/modules/appeal"
	"modl-go/internal/modules/audit"
	"modl-go/internal/modules/auth"
	"modl-go/internal/modules/dashboard"
	"modl-go/internal/modules/health"
	"modl-go/internal/modules/homepage"
	"modl-go/internal/modules/knowledgebase"
	modllog "modl-go/internal/modules/log"
	"modl-go/internal/modules/media"
	"modl-go/internal/modules/migration"
	"modl-go/internal/modules/player"
	"modl-go/internal/modules/role"
	"modl-go/internal/modules/server"
	"modl-go/internal/modules/settings"
	"modl-go/internal/modules/staff"
	"modl-go/internal/modules/stubs"
	"modl-go/internal/modules/ticket"
	"modl-go/internal/realtime"
	"modl-go/internal/storage"
	"modl-go/internal/webui"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func buildServerHandler(cfg *config.Config) (http.Handler, func(), error) {
	startedAt := time.Now().UTC()
	database, err := db.Open(cfg.DBPath)
	if err != nil {
		return nil, nil, err
	}

	rootCtx, rootCancel := context.WithCancel(context.Background())

	if cfg.AuthCodeHashSecretEphemeral {
		cfg.AuthCodeHashSecret = db.EnsurePersistedSecret(rootCtx, database, "auth_code_hash_secret", cfg.AuthCodeHashSecret)
		cfg.AuthCodeHashSecretEphemeral = false
		if !cfg.DevelopmentMode {
			log.Printf("[CONFIG] MODL_AUTH_CODE_HASH_SECRET not set; persisted generated secret in SQLite system_meta")
		}
	}

	store, err := storage.NewLocalStore(database, cfg.StorageDir)
	if err != nil {
		rootCancel()
		_ = database.Close()
		return nil, nil, err
	}

	mailer := email.NewSender(cfg)
	aiClient := ai.NewClient(cfg)

	roleH := role.NewHandler(database, nil)
	serverH := server.NewHandler(database, cfg, mailer, roleH)
	authH := auth.NewHandler(database, cfg, mailer, roleH)
	serverH.SetSessionCreator(authH)

	hub := realtime.NewHub(cfg, serverH, authH, roleH)
	roleH.SetHub(hub)
	authH.SetHub(hub)

	staffH := staff.NewHandler(database, cfg, mailer, hub, roleH)
	settingsH := settings.NewHandler(database, cfg, hub, roleH, store)
	playerH := player.NewHandler(database, cfg, hub, roleH)
	ticketH := ticket.NewHandler(database, cfg, mailer, hub, roleH, aiClient)
	appealH := appeal.NewHandler(database, cfg, mailer, hub, roleH, ticketH)

	kbSvc := knowledgebase.NewService(database)
	kbH := knowledgebase.NewHandler(kbSvc, hub)
	hpSvc := homepage.NewService(database, kbSvc)
	hpH := homepage.NewHandler(hpSvc, hub)
	mediaSvc := media.NewService(database, store, cfg)
	mediaH := media.NewHandler(mediaSvc)

	dashH := dashboard.NewHandler(database, roleH)
	analyticsH := analytics.NewHandler(database, roleH)
	auditH := audit.NewHandler(database, hub, roleH)
	logH := modllog.NewHandler(database, roleH)
	migH := migration.NewHandler(database, cfg, hub, roleH)
	healthH := health.NewHandler()
	healthH.SetDB(database)
	stubsH := stubs.NewHandler()
	stubsH.Configure(database, roleH)

	if bootSrv, err := serverH.BootstrapIfConfigured(rootCtx); err != nil {
		log.Printf("bootstrap warning: %v", err)
	} else if bootSrv != nil {
		_, _ = roleH.EnsureDefaultRoles(rootCtx, bootSrv.ID)
	}

	apiRouter := buildAPIRouter(
		cfg, database, startedAt, serverH, authH, roleH, staffH, settingsH,
		playerH, ticketH, appealH, kbH, hpH, mediaH,
		dashH, analyticsH, auditH, logH, migH, healthH, stubsH, hub,
	)

	spa := webui.Handler(cfg.PanelDistDir)

	root := chi.NewRouter()
	root.Use(middleware.RequestID)
	root.Use(middleware.Recoverer)
	root.Use(httpx.SecurityHeaders(cfg))
	root.Use(httpx.ClientIPMiddleware(cfg))
	root.Use(httpx.CORSMiddleware(cfg))

	// Serve API at both /v1|/v2|/v3 (Minecraft plugin & direct API) and /api/v1|/api/v2|/api/v3 (panel SPA default)
	root.Mount("/api", http.StripPrefix("/api", apiRouter))
	root.HandleFunc("/v1", apiRouter.ServeHTTP)
	root.HandleFunc("/v1/*", apiRouter.ServeHTTP)
	root.HandleFunc("/v2/*", apiRouter.ServeHTTP)
	root.HandleFunc("/v3/*", apiRouter.ServeHTTP)
	root.HandleFunc("/actuator/*", apiRouter.ServeHTTP)

	// Embedded panel SPA fallback for everything else
	root.NotFound(spa.ServeHTTP)

	var bgWG sync.WaitGroup
	bgWG.Add(1)
	go func() {
		defer bgWG.Done()
		cleanupTicker := time.NewTicker(15 * time.Minute)
		metricTicker := time.NewTicker(5 * time.Minute)
		defer cleanupTicker.Stop()
		defer metricTicker.Stop()
		for {
			select {
			case <-rootCtx.Done():
				return
			case <-cleanupTicker.C:
				db.CleanupExpired(rootCtx, database, httpx.NowMs())
				mediaSvc.CleanupExpiredPending(rootCtx)
			case <-metricTicker.C:
				db.RecordMetricSnapshots(rootCtx, database, httpx.NowMs())
			}
		}
	}()

	cleanup := func() {
		rootCancel()
		hub.CloseAll()
		bgWG.Wait()
		_ = database.Close()
	}
	return root, cleanup, nil
}

func main() {
	cfg := config.Load()

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "healthcheck":
			runHealthcheck(cfg)
			return
		case "backup":
			dest := ""
			if len(os.Args) > 2 {
				dest = os.Args[2]
			}
			runBackupCLI(cfg, dest)
			return
		case "serve":
			// fall through to daemon startup
		}
	}

	root, cleanup, err := buildServerHandler(cfg)
	if err != nil {
		log.Fatalf("failed to initialize server: %v", err)
	}
	defer cleanup()

	listenAddr := cfg.Port
	if !strings.Contains(listenAddr, ":") {
		listenAddr = ":" + listenAddr
	}
	httpSrv := &http.Server{
		Addr:              listenAddr,
		Handler:           root,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	go func() {
		log.Printf("modl-go listening on %s (sqlite=%s, storage=%s, single_tenant=%v)",
			listenAddr, cfg.DBPath, cfg.StorageDir, cfg.SingleTenant)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutCtx)
	log.Println("modl-go shutdown complete")
}

func runHealthcheck(cfg *config.Config) {
	port := strings.TrimPrefix(cfg.Port, ":")
	if port == "" {
		port = "8080"
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/v1/health")
	if err != nil || resp.StatusCode != http.StatusOK {
		os.Exit(1)
	}
	_ = resp.Body.Close()
}

func runBackupCLI(cfg *config.Config, dest string) {
	if strings.TrimSpace(dest) == "" {
		dest = filepath.Join(cfg.StorageDir, "backups", fmt.Sprintf("modl-backup-%s.db", time.Now().UTC().Format("20060102-150405")))
	}
	database, err := db.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("open db: %v", err)
	}
	defer database.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if err := db.BackupTo(ctx, database, dest); err != nil {
		log.Fatalf("backup failed: %v", err)
	}
	log.Printf("SQLite backup written to %s", dest)
}

func buildAPIRouter(
	cfg *config.Config,
	database *sql.DB,
	startedAt time.Time,
	serverH *server.Handler,
	authH *auth.Handler,
	roleH *role.Handler,
	staffH *staff.Handler,
	settingsH *settings.Handler,
	playerH *player.Handler,
	ticketH *ticket.Handler,
	appealH *appeal.Handler,
	kbH *knowledgebase.Handler,
	hpH *homepage.Handler,
	mediaH *media.Handler,
	dashH *dashboard.Handler,
	analyticsH *analytics.Handler,
	auditH *audit.Handler,
	logH *modllog.Handler,
	migH *migration.Handler,
	healthH *health.Handler,
	stubsH *stubs.Handler,
	hub *realtime.Hub,
) http.Handler {
	r := chi.NewRouter()
	r.Use(httpx.OriginCSRFMiddleware(cfg))

	// Never fall through to SPA HTML for unknown API endpoints.
	r.NotFound(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "Endpoint not found")
	})

	authLimiter := httpx.NewRateLimiter(30, 15)
	publicWriteLimiter := httpx.NewRateLimiter(60, 30)

	// Health & Realtime WebSocket
	healthH.RegisterRoutes(r)
	r.Get("/v1/realtime/ws", hub.ServeWS)

	// Panel-facing routes (/v1/panel/*)
	r.Route("/v1/panel", func(r chi.Router) {
		r.Use(httpx.ServerHeaderMiddleware(cfg, serverH))
		r.Use(httpx.SessionAuthMiddleware(cfg, authH))

		r.Route("/auth", func(r chi.Router) {
			r.Use(httpx.RateLimitMiddleware(cfg.RateLimitEnabled, authLimiter, "auth"))
			authH.RegisterPanelAuthRoutes(r)
		})

		serverH.RegisterPanelRoutes(r)
		roleH.RegisterPanelRoutes(r)
		staffH.RegisterPanelRoutes(r)
		settingsH.RegisterPanelRoutes(r)
		playerH.RegisterPanelRoutes(r)
		ticketH.RegisterPanelRoutes(r)
		appealH.RegisterPanelRoutes(r)
		r.Route("/knowledgebase", func(r chi.Router) { kbH.RegisterPanel(r, roleH) })
		r.Route("/homepage-cards", func(r chi.Router) { hpH.RegisterPanel(r, roleH) })
		r.Route("/media", func(r chi.Router) { mediaH.RegisterPanelMedia(r, roleH) })
		r.Route("/storage", func(r chi.Router) { mediaH.RegisterPanelStorage(r, roleH) })
		dashH.RegisterPanelRoutes(r)
		analyticsH.RegisterPanelRoutes(r)
		auditH.RegisterPanelRoutes(r)
		logH.RegisterPanelRoutes(r)
		migH.RegisterPanelRoutes(r)
		stubsH.RegisterPanelRoutes(r)

		// Self-hosted SuperAdmin operational endpoints
		r.Route("/admin", func(r chi.Router) {
			r.Use(httpx.RequirePanelPolicy(roleH, models.AccessPolicy{Rule: models.RuleSuperAdmin}))
			r.Get("/system-info", func(w http.ResponseWriter, r *http.Request) {
				var dbSize, walSize int64
				if fi, err := os.Stat(cfg.DBPath); err == nil {
					dbSize = fi.Size()
				}
				if fi, err := os.Stat(cfg.DBPath + "-wal"); err == nil {
					walSize = fi.Size()
				}
				var mem runtime.MemStats
				runtime.ReadMemStats(&mem)
				httpx.WriteJSON(w, http.StatusOK, map[string]any{
					"uptimeSeconds":        int64(time.Since(startedAt).Seconds()),
					"dbSizeBytes":          dbSize,
					"walSizeBytes":         walSize,
					"activeWebSockets":     hub.ActiveConnections(),
					"goroutines":           runtime.NumGoroutine(),
					"heapAllocBytes":       mem.HeapAlloc,
					"singleTenant":         cfg.SingleTenant,
					"realtimeEnabled":      cfg.RealtimeEnabled,
					"smtpConfigured":       strings.TrimSpace(cfg.SMTPHost) != "",
					"geminiConfigured":     strings.TrimSpace(cfg.GeminiAPIKey) != "",
				})
			})
			r.Post("/backup", func(w http.ResponseWriter, r *http.Request) {
				backupName := fmt.Sprintf("modl-backup-%s.db", time.Now().UTC().Format("20060102-150405"))
				destPath := filepath.Join(cfg.StorageDir, "backups", backupName)
				if err := db.BackupTo(r.Context(), database, destPath); err != nil {
					httpx.WriteError(w, r, http.StatusInternalServerError, "Failed to create SQLite backup")
					return
				}
				var size int64
				if fi, err := os.Stat(destPath); err == nil {
					size = fi.Size()
				}
				httpx.WriteJSON(w, http.StatusOK, map[string]any{
					"success":   true,
					"fileName":  backupName,
					"sizeBytes": size,
				})
			})
		})
	})

	// Public-facing routes (/v1/public/*)
	r.Route("/v1/public", func(r chi.Router) {
		r.Use(httpx.ServerHeaderMiddleware(cfg, serverH))
		r.Use(httpx.SessionAuthMiddleware(cfg, authH))
		r.Use(httpx.RateLimitMiddleware(cfg.RateLimitEnabled, publicWriteLimiter, "public"))

		serverH.RegisterPublicRoutes(r)
		staffH.RegisterPublicRoutes(r)
		settingsH.RegisterPublicRoutes(r)
		playerH.RegisterPublicRoutes(r)
		ticketH.RegisterPublicRoutes(r)
		appealH.RegisterPublicRoutes(r)
		stubsH.RegisterPublicRoutes(r)
		r.Route("/knowledgebase", kbH.RegisterPublic)
		r.Route("/homepage-cards", hpH.RegisterPublic)
		r.Route("/media", mediaH.RegisterPublicMedia)
		r.Route("/evidence-upload", mediaH.RegisterEvidenceUpload)
	})

	// Compatibility alias for /v1/media/* -> public media
	r.Route("/v1/media", func(r chi.Router) {
		r.Use(httpx.ServerHeaderMiddleware(cfg, serverH))
		mediaH.RegisterPublicMedia(r)
	})

	// Minecraft V1 routes (/v1/minecraft/*)
	r.Route("/v1/minecraft", func(r chi.Router) {
		r.Use(httpx.ApiKeyMiddleware(serverH))

		roleH.RegisterMinecraftV1Routes(r)
		staffH.RegisterMinecraftV1Routes(r)
		settingsH.RegisterMinecraftV1Routes(r)
		playerH.RegisterMinecraftV1Routes(r)
		ticketH.RegisterMinecraftV1Routes(r)
		dashH.RegisterMinecraftV1Routes(r)
		migH.RegisterMinecraftV1Routes(r)
		stubsH.RegisterMinecraftV1Routes(r)
	})

	// Minecraft V2 routes (/v2/minecraft/*)
	r.Route("/v2/minecraft", func(r chi.Router) {
		r.Use(httpx.ApiKeyMiddleware(serverH))
		playerH.RegisterMinecraftV2Routes(r)
	})

	// Minecraft V3 Protobuf routes (/v3/minecraft/*)
	r.Route("/v3/minecraft", func(r chi.Router) {
		r.Use(httpx.ApiKeyMiddleware(serverH))

		roleH.RegisterMinecraftV3Routes(r)
		staffH.RegisterMinecraftV3Routes(r)
		settingsH.RegisterMinecraftV3Routes(r)
		playerH.RegisterMinecraftV3Routes(r)
		ticketH.RegisterMinecraftV3Routes(r)
		dashH.RegisterMinecraftV3Routes(r)
	})

	return r
}
