package realtime

import (
	"context"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	modlv1 "modl-go/gen/modl/v1"
	modlv3 "modl-go/gen/modlv3/v1"
	"modl-go/internal/config"
	"modl-go/internal/httpx"
	"modl-go/internal/models"

	"github.com/gorilla/websocket"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const ProtocolVersion = 1

const (
	wsCloseAuthFailed      = int(modlv3.RealtimeCloseCode_REALTIME_CLOSE_CODE_AUTHENTICATION_FAILED)
	wsCloseVersionMismatch = int(modlv3.RealtimeCloseCode_REALTIME_CLOSE_CODE_VERSION_MISMATCH)
	wsCloseProtocolError   = int(modlv3.RealtimeCloseCode_REALTIME_CLOSE_CODE_PROTOCOL_VIOLATION)
)

type ServerFeatureSnapshot struct {
	PluginVersion        string
	ServerRole           modlv3.ServerRole
	ReplaysSupported     bool
	ReplaysActive        bool
	AnticheatActive      bool
	DetectedAnticheats   []string
	ReplayMemoryBudgetMb uint32
	ConnectedAtMs        int64
}

type connection struct {
	id            string
	ws            *websocket.Conn
	mu            sync.Mutex
	serverID      string
	clientKind    modlv3.ClientKind
	serverRole    modlv3.ServerRole
	pluginVersion string
	isV3          bool
	email         string
	topics        map[modlv3.Topic]bool
	closed        bool
}

func (c *connection) sendRaw(b []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return websocket.ErrCloseSent
	}
	_ = c.ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return c.ws.WriteMessage(websocket.BinaryMessage, b)
}

func (c *connection) sendEnvelope(env *modlv1.RealtimeEnvelope) error {
	if env.ProtocolVersion == 0 {
		env.ProtocolVersion = ProtocolVersion
	}
	if env.Timestamp == nil {
		env.Timestamp = timestamppb.Now()
	}
	if env.EventId == "" {
		env.EventId = httpx.NewID()
	}
	b, err := proto.Marshal(env)
	if err != nil {
		return err
	}
	return c.sendRaw(b)
}

func (c *connection) sendEnvelopeV3(env *modlv3.RealtimeEnvelope) error {
	if env.ProtocolVersion == 0 {
		env.ProtocolVersion = ProtocolVersion
	}
	if env.Timestamp == nil {
		env.Timestamp = timestamppb.Now()
	}
	if env.EventId == "" {
		env.EventId = httpx.NewID()
	}
	b, err := proto.Marshal(env)
	if err != nil {
		return err
	}
	return c.sendRaw(b)
}

func (c *connection) close(code int, reason string) {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.closed = true
	_ = c.ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason), time.Now().Add(2*time.Second))
	_ = c.ws.Close()
	c.mu.Unlock()
}

type Hub struct {
	cfg      *config.Config
	servers  models.ServerResolver
	sessions models.SessionResolver
	perms    models.PermissionChecker

	mu       sync.RWMutex
	conns    map[string]*connection
	features map[string]ServerFeatureSnapshot
}

func NewHub(cfg *config.Config, servers models.ServerResolver, sessions models.SessionResolver, perms models.PermissionChecker) *Hub {
	return &Hub{
		cfg:      cfg,
		servers:  servers,
		sessions: sessions,
		perms:    perms,
		conns:    make(map[string]*connection),
		features: make(map[string]ServerFeatureSnapshot),
	}
}

// ConnectedPluginCount returns the number of active Minecraft plugin WebSocket connections for a server.
func (h *Hub) ConnectedPluginCount(serverID string) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	n := 0
	for _, c := range h.conns {
		if c.serverID == serverID && c.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
			n++
		}
	}
	return n
}

// LatestFeatures returns the latest feature snapshot reported by a connected v3 plugin.
func (h *Hub) LatestFeatures(serverID string) (ServerFeatureSnapshot, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	snap, ok := h.features[serverID]
	return snap, ok
}

func (h *Hub) checkOrigin(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	// Non-browser clients (Minecraft Java plugin) do not send a browser Origin header.
	if origin == "" {
		return true
	}
	if h.cfg != nil {
		return httpx.IsOriginAllowed(h.cfg, r, origin)
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Hostname(), strings.Split(r.Host, ":")[0])
}

func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request) {
	if !h.cfg.RealtimeEnabled {
		http.Error(w, "Realtime disabled", http.StatusServiceUnavailable)
		return
	}
	up := websocket.Upgrader{
		ReadBufferSize:  65536,
		WriteBufferSize: 65536,
		CheckOrigin:     h.checkOrigin,
	}
	ws, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ws.SetReadLimit(1 << 20) // 1 MiB for v3 network moderation/presence snapshots

	conn := &connection{
		id:     httpx.NewID(),
		ws:     ws,
		topics: make(map[modlv3.Topic]bool),
	}
	defer h.removeConn(conn)

	// Handshake timeout: expect ClientHello as first binary message
	_ = ws.SetReadDeadline(time.Now().Add(10 * time.Second))
	msgType, payload, err := ws.ReadMessage()
	if err != nil || msgType != websocket.BinaryMessage {
		conn.close(wsCloseProtocolError, "Expected ClientHello")
		return
	}
	var envV3 modlv3.RealtimeEnvelope
	if err := proto.Unmarshal(payload, &envV3); err != nil {
		conn.close(websocket.CloseUnsupportedData, "Invalid protobuf")
		return
	}
	hello := envV3.GetClientHello()
	if hello == nil {
		conn.close(wsCloseProtocolError, "First message must be ClientHello")
		return
	}

	// Also read legacy v2 tenant_id (tag 5) for existing Orbital Control panel clients
	var legacyTenantID string
	var envV1 modlv1.RealtimeEnvelope
	if proto.Unmarshal(payload, &envV1) == nil && envV1.GetClientHello() != nil && envV1.GetClientHello().TenantId != nil {
		legacyTenantID = *envV1.GetClientHello().TenantId
	}

	pluginVer := strings.TrimSpace(hello.GetPluginVersion())
	if pluginVer == "" {
		pluginVer = strings.TrimSpace(r.Header.Get(httpx.HeaderPluginVersion))
	}
	isV3 := strings.HasPrefix(pluginVer, "3.") || hello.GetServerRole() != modlv3.ServerRole_SERVER_ROLE_UNSPECIFIED

	// Enforce version compatibility for v3 plugins (mirroring Modl v3 RealtimeWebSocketHandler)
	if hello.ClientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN && pluginVer != "" && strings.HasPrefix(pluginVer, "3.") && !httpx.PluginCompatible(pluginVer) {
		sv := httpx.ModlServerVersion
		_ = conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
			Payload: &modlv3.RealtimeEnvelope_Error{
				Error: &modlv3.Error{
					Code:          modlv3.ErrorCode_ERROR_CODE_VERSION_MISMATCH,
					Message:       "Plugin version " + pluginVer + " is not compatible with server version " + sv,
					ServerVersion: &sv,
				},
			},
		})
		conn.close(wsCloseVersionMismatch, "Version mismatch")
		return
	}

	srv, email, authErr := h.authenticate(r, hello, legacyTenantID)
	if authErr != nil {
		_ = conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
			Payload: &modlv3.RealtimeEnvelope_Error{
				Error: &modlv3.Error{
					Code:    modlv3.ErrorCode_ERROR_CODE_UNAUTHORIZED,
					Message: authErr.Error(),
				},
			},
		})
		closeCode := websocket.ClosePolicyViolation
		if isV3 {
			closeCode = wsCloseAuthFailed
		}
		conn.close(closeCode, authErr.Error())
		return
	}

	conn.serverID = srv.ID
	conn.clientKind = hello.ClientKind
	conn.serverRole = hello.GetServerRole()
	if conn.serverRole == modlv3.ServerRole_SERVER_ROLE_UNSPECIFIED && conn.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
		conn.serverRole = modlv3.ServerRole_SERVER_ROLE_CORE
	}
	conn.pluginVersion = pluginVer
	conn.isV3 = isV3
	conn.email = email

	var accepted []modlv3.Topic
	for _, t := range hello.SupportedTopics {
		if h.canSubscribe(r.Context(), srv, conn, t) {
			conn.topics[t] = true
			accepted = append(accepted, t)
		}
	}

	h.addConn(conn)
	if conn.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
		h.mu.Lock()
		snap := h.features[srv.ID]
		snap.PluginVersion = pluginVer
		snap.ServerRole = conn.serverRole
		snap.ConnectedAtMs = httpx.NowMs()
		h.features[srv.ID] = snap
		h.mu.Unlock()
	}

	nowStr := time.Now().UTC().Format(time.RFC3339)
	_ = conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_ServerHello{
			ServerHello: &modlv3.ServerHello{
				ProtocolVersion: ProtocolVersion,
				ConnectionId:    conn.id,
				AcceptedTopics:  accepted,
				ServerTime:      &nowStr,
			},
		},
	})

	// Per Modl v3 spec: immediately push FeatureSettingsEvent on welcome so anticheat
	// hooks activate while keeping replay recording off (0 MB overhead) by default.
	if conn.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN && conn.topics[modlv3.Topic_TOPIC_MINECRAFT_FEATURE_SETTINGS] {
		h.pushFeatureSettings(conn)
	}

	stopHeartbeat := make(chan struct{})
	defer close(stopHeartbeat)
	go h.heartbeatLoop(conn, stopHeartbeat)

	for {
		_ = ws.SetReadDeadline(time.Now().Add(75 * time.Second))
		mt, data, err := ws.ReadMessage()
		if err != nil {
			return
		}
		if mt != websocket.BinaryMessage {
			continue
		}
		var in modlv3.RealtimeEnvelope
		if err := proto.Unmarshal(data, &in); err != nil {
			continue
		}
		switch p := in.Payload.(type) {
		case *modlv3.RealtimeEnvelope_Heartbeat:
			_ = conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
				Payload: &modlv3.RealtimeEnvelope_Heartbeat{
					Heartbeat: &modlv3.Heartbeat{Sequence: p.Heartbeat.Sequence},
				},
			})
		case *modlv3.RealtimeEnvelope_Subscribe:
			pushFeatures := false
			for _, t := range p.Subscribe.Topics {
				if h.canSubscribe(r.Context(), srv, conn, t) {
					conn.mu.Lock()
					conn.topics[t] = true
					conn.mu.Unlock()
					if t == modlv3.Topic_TOPIC_MINECRAFT_FEATURE_SETTINGS {
						pushFeatures = true
					}
				}
			}
			if pushFeatures && conn.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
				h.pushFeatureSettings(conn)
			}
		case *modlv3.RealtimeEnvelope_Unsubscribe:
			for _, t := range p.Unsubscribe.Topics {
				conn.mu.Lock()
				delete(conn.topics, t)
				conn.mu.Unlock()
			}
		case *modlv3.RealtimeEnvelope_FeatureStatus:
			if fs := p.FeatureStatus; fs != nil {
				h.mu.Lock()
				snap := h.features[srv.ID]
				snap.ReplaysSupported = fs.GetReplaysSupported()
				snap.ReplaysActive = fs.GetReplaysActive()
				snap.AnticheatActive = fs.GetAnticheatIntegrationActive()
				snap.DetectedAnticheats = append([]string(nil), fs.GetDetectedAnticheats()...)
				snap.ReplayMemoryBudgetMb = fs.GetReplayMemoryBudgetMb()
				h.features[srv.ID] = snap
				h.mu.Unlock()
			}
		case *modlv3.RealtimeEnvelope_ModerationState:
			// Relay core moderation state to any behind-proxy member servers on the same network
			if conn.serverRole == modlv3.ServerRole_SERVER_ROLE_CORE {
				h.relayToPlugins(srv.ID, conn.id, modlv3.Topic_TOPIC_NETWORK_MODERATION, &in)
			}
		case *modlv3.RealtimeEnvelope_MemberAction:
			if conn.serverRole == modlv3.ServerRole_SERVER_ROLE_MEMBER {
				h.relayToPlugins(srv.ID, conn.id, modlv3.Topic_TOPIC_NETWORK_MEMBER_ACTIONS, &in)
			}
		case *modlv3.RealtimeEnvelope_MemberActionResult:
			if conn.serverRole == modlv3.ServerRole_SERVER_ROLE_CORE {
				h.relayToPlugins(srv.ID, conn.id, modlv3.Topic_TOPIC_NETWORK_MODERATION, &in)
			}
		case *modlv3.RealtimeEnvelope_StatWipePush:
			if conn.serverRole == modlv3.ServerRole_SERVER_ROLE_CORE {
				h.relayToPlugins(srv.ID, conn.id, modlv3.Topic_TOPIC_MINECRAFT_STAT_WIPES, &in)
			}
		}
	}
}

func (h *Hub) pushFeatureSettings(conn *connection) {
	_ = conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_FeatureSettings{
			FeatureSettings: &modlv3.FeatureSettingsEvent{
				Replays: &modlv3.ReplaySettings{
					Enabled:               false,
					RecordEveryPlayer:     false,
					RecordOnAnticheatFlag: false,
					AnticheatIntegration:  true,
					WindowSeconds:         60,
					RadiusBlocks:          48,
					MemoryBudgetMb:        64,
					AnticheatName:         "Vulcan",
				},
				Version: 1,
			},
		},
	})
}

func (h *Hub) relayToPlugins(serverID, excludeConnID string, topic modlv3.Topic, env *modlv3.RealtimeEnvelope) {
	h.mu.RLock()
	var targets []*connection
	for _, c := range h.conns {
		if c.serverID != serverID || c.id == excludeConnID || c.clientKind != modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
			continue
		}
		c.mu.Lock()
		sub := c.topics[topic]
		c.mu.Unlock()
		if sub {
			targets = append(targets, c)
		}
	}
	h.mu.RUnlock()
	for _, c := range targets {
		_ = c.sendEnvelopeV3(env)
	}
}

func (h *Hub) heartbeatLoop(conn *connection, stop <-chan struct{}) {
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	var seq uint64
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			seq++
			if err := conn.sendEnvelopeV3(&modlv3.RealtimeEnvelope{
				Payload: &modlv3.RealtimeEnvelope_Heartbeat{
					Heartbeat: &modlv3.Heartbeat{Sequence: seq},
				},
			}); err != nil {
				return
			}
		}
	}
}

func (h *Hub) authenticate(r *http.Request, hello *modlv3.ClientHello, legacyTenantID string) (*models.Server, string, error) {
	if hello.ClientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
		apiKey := strings.TrimSpace(r.Header.Get("X-API-Key"))
		if apiKey == "" {
			return nil, "", httpError("Missing X-API-Key")
		}
		srv, err := h.servers.GetByAPIKey(r.Context(), apiKey)
		if err != nil || srv == nil {
			return nil, "", httpError("Invalid API key")
		}
		return srv, "", nil
	}
	if hello.ClientKind == modlv3.ClientKind_CLIENT_KIND_PANEL {
		domain := httpx.NormalizeServerDomain(legacyTenantID)
		if domain == "" {
			domain = httpx.NormalizeServerDomain(r.Header.Get("X-Server-Domain"))
		}
		if domain == "" {
			domain = httpx.NormalizeServerDomain(r.Host)
		}
		var srv *models.Server
		var err error
		if domain != "" {
			srv, err = h.servers.GetByDomain(r.Context(), domain)
		}
		if (srv == nil || err != nil) && h.cfg.SingleTenant {
			srv, err = h.servers.GetDefault(r.Context())
		}
		if err != nil || srv == nil {
			return nil, "", httpError("Invalid tenant host")
		}
		for _, c := range r.Cookies() {
			if c.Name == h.cfg.SessionCookieName && strings.TrimSpace(c.Value) != "" {
				sess, err := h.sessions.FindAndRefresh(r.Context(), srv.ID, c.Value)
				if err == nil && sess != nil {
					return srv, sess.Email, nil
				}
			}
		}
		return nil, "", httpError("Missing panel session")
	}
	return nil, "", httpError("Unsupported client kind")
}

type httpError string

func (e httpError) Error() string { return string(e) }

func (h *Hub) canSubscribe(ctx context.Context, srv *models.Server, conn *connection, t modlv3.Topic) bool {
	if t == modlv3.Topic_TOPIC_UNSPECIFIED {
		return false
	}
	if conn.clientKind == modlv3.ClientKind_CLIENT_KIND_MINECRAFT_PLUGIN {
		switch t {
		case modlv3.Topic_TOPIC_MINECRAFT_PERMISSIONS,
			modlv3.Topic_TOPIC_MINECRAFT_PUNISHMENT_TYPES,
			modlv3.Topic_TOPIC_MINECRAFT_STAFF_NOTIFICATIONS,
			modlv3.Topic(13), // legacy v2 TOPIC_MINECRAFT_PRESENCE
			modlv3.Topic_TOPIC_MINECRAFT_PUNISHMENTS,
			modlv3.Topic_TOPIC_MINECRAFT_PLAYER_NOTIFICATIONS,
			modlv3.Topic_TOPIC_MINECRAFT_STAFF_2FA,
			modlv3.Topic(17), // legacy v2 TOPIC_MINECRAFT_MIGRATION_TASKS
			modlv3.Topic_TOPIC_MINECRAFT_STAT_WIPES,
			modlv3.Topic_TOPIC_NETWORK_MODERATION,
			modlv3.Topic_TOPIC_NETWORK_MEMBER_ACTIONS,
			modlv3.Topic_TOPIC_NETWORK_REPLAY_CAPTURE,
			modlv3.Topic_TOPIC_NETWORK_ROSTER,
			modlv3.Topic_TOPIC_MINECRAFT_FEATURE_SETTINGS:
			return true
		}
		return false
	}
	if conn.clientKind == modlv3.ClientKind_CLIENT_KIND_PANEL {
		if h.perms.IsSuperAdmin(srv, conn.email) {
			return true
		}
		roleID := h.perms.PanelRoleID(ctx, srv, conn.email)
		switch t {
		case modlv3.Topic_TOPIC_PANEL_TICKETS, modlv3.Topic(2), // legacy ASSIGNED_TICKETS
			modlv3.Topic_TOPIC_PANEL_NOTIFICATIONS, modlv3.Topic_TOPIC_PANEL_APPEALS:
			return h.perms.HasPermission(ctx, srv, roleID, "ticket.view.all")
		case modlv3.Topic(3): // legacy MIGRATIONS
			return h.perms.HasPermission(ctx, srv, roleID, "admin.settings.view.migration")
		case modlv3.Topic_TOPIC_PANEL_PLAYERS, modlv3.Topic_TOPIC_PANEL_PUNISHMENTS:
			return h.perms.HasPermission(ctx, srv, roleID, "punishment.modify")
		case modlv3.Topic_TOPIC_PANEL_STAFF:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.staff.manage.members")
		case modlv3.Topic_TOPIC_PANEL_ROLES:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.staff.manage.roles")
		case modlv3.Topic_TOPIC_PANEL_PUNISHMENT_TYPES:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.settings.view.punishments")
		case modlv3.Topic_TOPIC_PANEL_KNOWLEDGEBASE, modlv3.Topic_TOPIC_PANEL_HOMEPAGE:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.settings.view.content")
		case modlv3.Topic_TOPIC_PANEL_SETTINGS:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.settings.view")
		case modlv3.Topic_TOPIC_PANEL_AUDIT:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.audit.view.logs")
		case modlv3.Topic_TOPIC_PANEL_DASHBOARD:
			return h.perms.HasPermission(ctx, srv, roleID, "admin.audit.view.dashboard")
		}
	}
	return false
}

func (h *Hub) addConn(c *connection) {
	h.mu.Lock()
	h.conns[c.id] = c
	h.mu.Unlock()
}

func (h *Hub) removeConn(c *connection) {
	h.mu.Lock()
	delete(h.conns, c.id)
	h.mu.Unlock()
	c.close(websocket.CloseNormalClosure, "")
}

func (h *Hub) DisconnectEmail(serverID, email string) {
	target := strings.ToLower(strings.TrimSpace(email))
	if target == "" {
		return
	}
	h.mu.RLock()
	var toClose []*connection
	for _, c := range h.conns {
		if c.serverID == serverID && c.clientKind == modlv3.ClientKind_CLIENT_KIND_PANEL && strings.EqualFold(c.email, target) {
			toClose = append(toClose, c)
		}
	}
	h.mu.RUnlock()
	for _, c := range toClose {
		c.close(websocket.ClosePolicyViolation, "Session revoked")
	}
}

func (h *Hub) CloseAll() {
	h.mu.Lock()
	all := make([]*connection, 0, len(h.conns))
	for _, c := range h.conns {
		all = append(all, c)
	}
	clear(h.conns)
	h.mu.Unlock()
	for _, c := range all {
		c.close(websocket.CloseGoingAway, "Server shutting down")
	}
}

func (h *Hub) ActiveConnections() int {
	h.mu.RLock()
	n := len(h.conns)
	h.mu.RUnlock()
	return n
}

func (h *Hub) PushPunishmentTypesInvalidated(serverID, typeID string) {
	h.PublishPunishmentTypeInvalidated(serverID, typeID)
}

func (h *Hub) Publish(serverID string, topic modlv1.Topic, env *modlv1.RealtimeEnvelope) {
	t3 := modlv3.Topic(topic)
	h.mu.RLock()
	var targets []*connection
	for _, c := range h.conns {
		if c.serverID != serverID {
			continue
		}
		c.mu.Lock()
		sub := c.topics[t3]
		c.mu.Unlock()
		if sub {
			targets = append(targets, c)
		}
	}
	h.mu.RUnlock()

	for _, c := range targets {
		if err := c.sendEnvelope(env); err != nil {
			log.Printf("realtime send error conn=%s: %v", c.id, err)
		}
	}
}

func (h *Hub) InvalidatePanel(serverID string, resource modlv1.PanelResource, resourceID string) {
	topic := panelResourceTopic(resource)
	if topic == modlv1.Topic_TOPIC_UNSPECIFIED {
		return
	}
	ev := &modlv1.PanelInvalidatedEvent{
		Resource: resource,
		TenantId: &serverID,
	}
	if resourceID != "" {
		ev.ResourceId = &resourceID
	}
	h.Publish(serverID, topic, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_PanelInvalidated{PanelInvalidated: ev},
	})
	if resource == modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES {
		h.PublishPunishmentTypeInvalidated(serverID, resourceID)
	}
}

func (h *Hub) PublishV3(serverID string, topic modlv3.Topic, env *modlv3.RealtimeEnvelope) {
	h.mu.RLock()
	var targets []*connection
	for _, c := range h.conns {
		if c.serverID != serverID {
			continue
		}
		c.mu.Lock()
		sub := c.topics[topic]
		c.mu.Unlock()
		if sub {
			targets = append(targets, c)
		}
	}
	h.mu.RUnlock()

	for _, c := range targets {
		if err := c.sendEnvelopeV3(env); err != nil {
			log.Printf("realtime send v3 error conn=%s: %v", c.id, err)
		}
	}
}

func (h *Hub) PublishPermissionInvalidated(serverID, staffID, mcUUID string) {
	ev := &modlv3.PermissionInvalidatedEvent{}
	if staffID != "" {
		ev.StaffId = &staffID
	}
	if mcUUID != "" {
		ev.MinecraftUuid = &mcUUID
	}
	h.PublishV3(serverID, modlv3.Topic_TOPIC_MINECRAFT_PERMISSIONS, &modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_PermissionInvalidated{PermissionInvalidated: ev},
	})
}

func (h *Hub) PublishPunishmentTypeInvalidated(serverID, typeID string) {
	ev := &modlv3.PunishmentTypeInvalidatedEvent{}
	if typeID != "" {
		ev.PunishmentTypeId = &typeID
	}
	h.PublishV3(serverID, modlv3.Topic_TOPIC_MINECRAFT_PUNISHMENT_TYPES, &modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_PunishmentTypeInvalidated{PunishmentTypeInvalidated: ev},
	})
}

func (h *Hub) PushPunishmentsV3(serverID string, pending []*modlv3.SyncPendingPunishment, modified []*modlv3.SyncModifiedPunishment) {
	h.PublishV3(serverID, modlv3.Topic_TOPIC_MINECRAFT_PUNISHMENTS, &modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_PunishmentPush{
			PunishmentPush: &modlv3.PunishmentPushEvent{
				Pending:  pending,
				Modified: modified,
			},
		},
	})
}

func (h *Hub) PushPunishments(serverID string, pending []*modlv1.SyncPendingPunishment, modified []*modlv1.SyncModifiedPunishment) {
	h.Publish(serverID, modlv1.Topic_TOPIC_MINECRAFT_PUNISHMENTS, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_PunishmentPush{
			PunishmentPush: &modlv1.PunishmentPushEvent{
				Pending:  pending,
				Modified: modified,
			},
		},
	})
}

func (h *Hub) PushPlayerNotifications(serverID string, notifications []*modlv1.SyncPlayerNotification) {
	h.Publish(serverID, modlv1.Topic_TOPIC_MINECRAFT_PLAYER_NOTIFICATIONS, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_PlayerNotificationPush{
			PlayerNotificationPush: &modlv1.PlayerNotificationPushEvent{
				Notifications: notifications,
			},
		},
	})
}

func (h *Hub) PushStaffNotifications(serverID string, notifications []*modlv1.SyncStaffNotification) {
	h.Publish(serverID, modlv1.Topic_TOPIC_MINECRAFT_STAFF_NOTIFICATIONS, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_StaffNotificationPush{
			StaffNotificationPush: &modlv1.StaffNotificationPushEvent{
				Notifications: notifications,
			},
		},
	})
}

func (h *Hub) PushStaff2FA(serverID string, verifications []*modlv1.SyncStaff2FaVerification) {
	h.Publish(serverID, modlv1.Topic_TOPIC_MINECRAFT_STAFF_2FA, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_Staff_2FaPush{
			Staff_2FaPush: &modlv1.Staff2FaPushEvent{
				Verifications: verifications,
			},
		},
	})
}

func (h *Hub) PushStaff2FAV3(serverID string, verifications []*modlv3.SyncStaff2FaVerification) {
	h.PublishV3(serverID, modlv3.Topic_TOPIC_MINECRAFT_STAFF_2FA, &modlv3.RealtimeEnvelope{
		Payload: &modlv3.RealtimeEnvelope_Staff_2FaPush{
			Staff_2FaPush: &modlv3.Staff2FaPushEvent{
				Verifications: verifications,
			},
		},
	})
}

func (h *Hub) PushMigrationTask(serverID string, task *modlv1.SyncMigrationTask) {
	h.Publish(serverID, modlv1.Topic_TOPIC_MINECRAFT_MIGRATION_TASKS, &modlv1.RealtimeEnvelope{
		Payload: &modlv1.RealtimeEnvelope_MigrationTaskPush{
			MigrationTaskPush: &modlv1.MigrationTaskPushEvent{Task: task},
		},
	})
}

func panelResourceTopic(r modlv1.PanelResource) modlv1.Topic {
	switch r {
	case modlv1.PanelResource_PANEL_RESOURCE_PLAYERS:
		return modlv1.Topic_TOPIC_PANEL_PLAYERS
	case modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENTS:
		return modlv1.Topic_TOPIC_PANEL_PUNISHMENTS
	case modlv1.PanelResource_PANEL_RESOURCE_STAFF:
		return modlv1.Topic_TOPIC_PANEL_STAFF
	case modlv1.PanelResource_PANEL_RESOURCE_ROLES:
		return modlv1.Topic_TOPIC_PANEL_ROLES
	case modlv1.PanelResource_PANEL_RESOURCE_SETTINGS:
		return modlv1.Topic_TOPIC_PANEL_SETTINGS
	case modlv1.PanelResource_PANEL_RESOURCE_PUNISHMENT_TYPES:
		return modlv1.Topic_TOPIC_PANEL_PUNISHMENT_TYPES
	case modlv1.PanelResource_PANEL_RESOURCE_KNOWLEDGEBASE:
		return modlv1.Topic_TOPIC_PANEL_KNOWLEDGEBASE
	case modlv1.PanelResource_PANEL_RESOURCE_AUDIT:
		return modlv1.Topic_TOPIC_PANEL_AUDIT
	case modlv1.PanelResource_PANEL_RESOURCE_HOMEPAGE:
		return modlv1.Topic_TOPIC_PANEL_HOMEPAGE
	case modlv1.PanelResource_PANEL_RESOURCE_APPEALS:
		return modlv1.Topic_TOPIC_PANEL_APPEALS
	case modlv1.PanelResource_PANEL_RESOURCE_TICKETS:
		return modlv1.Topic_TOPIC_PANEL_TICKETS
	case modlv1.PanelResource_PANEL_RESOURCE_DASHBOARD:
		return modlv1.Topic_TOPIC_PANEL_DASHBOARD
	case modlv1.PanelResource_PANEL_RESOURCE_NOTIFICATIONS:
		return modlv1.Topic_TOPIC_PANEL_NOTIFICATIONS
	default:
		return modlv1.Topic_TOPIC_UNSPECIFIED
	}
}
