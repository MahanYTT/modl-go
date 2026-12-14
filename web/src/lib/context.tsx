import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { apiFetch, getServerDomain } from './api';
import {
  buildClientHelloEnvelope,
  buildHeartbeatEnvelope,
  decodeRealtimeEnvelope,
} from './realtime';
import type {
  AuthUser,
  CommandCenterResponse,
  PublicSettings,
  PunishmentType,
} from './types';

export type InspectorTab =
  | 'overview'
  | 'punish'
  | 'history'
  | 'logs'
  | 'notes'
  | 'tickets'
  | 'names';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone?: 'success' | 'error' | 'info';
}

interface InspectorState {
  uuid: string | null;
  tab: InspectorTab;
  attachTicketId?: string;
  preselectOrdinal?: number;
  prefillReason?: string;
}

interface WorkstationContextValue {
  loading: boolean;
  user: AuthUser | null;
  publicSettings: PublicSettings | null;
  punishmentTypes: PunishmentType[];
  liveKpis: CommandCenterResponse['kpis'] | null;
  wsConnected: boolean;
  realtimeTick: number;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  inspector: InspectorState;
  openInspector: (
    uuid: string,
    tab?: InspectorTab,
    opts?: { attachTicketId?: string; preselectOrdinal?: number; prefillReason?: string },
  ) => void;
  closeInspector: () => void;
  hasPermission: (perm: string) => boolean;
  refreshAuth: () => Promise<void>;
  refreshPunishmentTypes: () => Promise<void>;
  refreshLiveKpis: () => Promise<void>;
  logout: () => Promise<void>;
  toast: (t: Omit<ToastItem, 'id'>) => void;
}

const WorkstationContext = createContext<WorkstationContextValue | null>(null);

export function WorkstationProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [publicSettings, setPublicSettings] = useState<PublicSettings | null>(null);
  const [punishmentTypes, setPunishmentTypes] = useState<PunishmentType[]>([]);
  const [liveKpis, setLiveKpis] = useState<CommandCenterResponse['kpis'] | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorState>({
    uuid: null,
    tab: 'overview',
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toast = useCallback((item: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { ...item, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 4200);
  }, []);

  const refreshPublicSettings = useCallback(async () => {
    try {
      const s = await apiFetch<PublicSettings>('/v1/public/settings');
      setPublicSettings(s);
      if (s?.serverDisplayName) {
        document.title = `${s.serverDisplayName} · Modl Workstation`;
      }
    } catch {
      setPublicSettings({
        serverExists: false,
        serverDisplayName: 'OrbitalSMP',
        defaultLanguage: 'en',
      });
    }
  }, []);

  const refreshPunishmentTypes = useCallback(async () => {
    try {
      const res = await apiFetch<{ punishmentTypes?: PunishmentType[] }>(
        '/v1/panel/settings/punishment-types',
      );
      if (Array.isArray(res?.punishmentTypes)) {
        const normalized = res.punishmentTypes
          .map((pt) => ({
            ...pt,
            id: Number(pt.id ?? pt.ordinal ?? 0),
            ordinal: Number(pt.ordinal ?? pt.id ?? 0),
            isCustomizable: Boolean(pt.customizable ?? pt.isCustomizable),
          }))
          .sort((a, b) => a.ordinal - b.ordinal);
        setPunishmentTypes(normalized);
      }
    } catch {
      // ignore if user lacks permission
    }
  }, []);

  const refreshLiveKpis = useCallback(async () => {
    try {
      const res = await apiFetch<CommandCenterResponse>(
        '/v1/panel/dashboard/command-center?period=24h',
      );
      if (res?.kpis) {
        setLiveKpis(res.kpis);
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    await refreshPublicSettings();
    try {
      const me = await apiFetch<any>('/v1/panel/auth/me');
      if (!me?.email) {
        setUser(null);
        return;
      }
      let perms: string[] = [];
      let isSuper = me.role === 'Super Admin' || me.role === 'super-admin';
      let mcUuid = '';
      let mcUser = me.minecraftUsername || '';
      await Promise.all([
        apiFetch<any>('/v1/panel/auth/permissions')
          .then((permResp) => {
            if (Array.isArray(permResp?.permissions)) {
              perms = permResp.permissions;
            }
          })
          .catch(() => {}),
        apiFetch<any>('/v1/panel/auth/security-status')
          .then((sec) => {
            if (sec?.isSuperAdmin) isSuper = true;
            if (sec?.minecraftUuid) mcUuid = sec.minecraftUuid;
            if (sec?.minecraftUsername) mcUser = sec.minecraftUsername;
          })
          .catch(() => {}),
      ]);
      setUser({
        authenticated: true,
        email: me.email,
        username: me.username || me.email.split('@')[0] || 'Staff',
        role: me.role || 'Staff',
        id: me.id,
        minecraftUuid: mcUuid || undefined,
        minecraftUsername: mcUser || undefined,
        language: me.language || 'en',
        dateFormat: me.dateFormat || 'YYYY-MM-DD',
        permissions: perms,
        isSuperAdmin: isSuper,
      });
    } catch {
      setUser(null);
    }
  }, [refreshPublicSettings]);

  useEffect(() => {
    let active = true;
    (async () => {
      await refreshAuth();
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshAuth]);

  useEffect(() => {
    if (!user?.authenticated) return;
    refreshPunishmentTypes();
    refreshLiveKpis();
    const interval = window.setInterval(() => {
      refreshLiveKpis();
    }, 20000);
    return () => window.clearInterval(interval);
  }, [user?.authenticated, refreshPunishmentTypes, refreshLiveKpis]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (user?.authenticated) {
          setPaletteOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user?.authenticated]);

  // Native binary Protobuf WebSocket connection (/v1/realtime/ws)
  const seqRef = useRef(1);
  useEffect(() => {
    if (!user?.authenticated) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let hbTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/v1/realtime/ws`;
      try {
        ws = new WebSocket(url);
        ws.binaryType = 'arraybuffer';
      } catch {
        reconnectTimer = window.setTimeout(connect, 4000);
        return;
      }

      ws.onopen = () => {
        if (!ws || disposed) return;
        ws.send(buildClientHelloEnvelope(getServerDomain()));
        hbTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(buildHeartbeatEnvelope(seqRef.current++));
          }
        }, 25000);
      };

      ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const decoded = decodeRealtimeEnvelope(ev.data);
        if (decoded.type === 'server_hello' || decoded.type === 'heartbeat') {
          setWsConnected(true);
        } else if (
          decoded.type === 'panel_invalidated' ||
          decoded.type === 'ticket_changed'
        ) {
          setWsConnected(true);
          setRealtimeTick((t) => t + 1);
          refreshLiveKpis();
          if (decoded.resource === 7) {
            // PANEL_RESOURCE_PUNISHMENT_TYPES
            refreshPunishmentTypes();
          }
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (hbTimer) window.clearInterval(hbTimer);
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 3500);
        }
      };

      ws.onerror = () => {
        setWsConnected(false);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (hbTimer) window.clearInterval(hbTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [user?.authenticated, refreshLiveKpis, refreshPunishmentTypes]);

  const hasPermission = useCallback(
    (perm: string) => {
      if (!user?.authenticated) return false;
      if (user.isSuperAdmin) return true;
      if (user.permissions.includes('*') || user.permissions.includes(perm)) return true;
      return user.permissions.some((p) => perm.startsWith(`${p}.`));
    },
    [user],
  );

  const openInspector = useCallback(
    (
      uuid: string,
      tab: InspectorTab = 'overview',
      opts?: { attachTicketId?: string; preselectOrdinal?: number; prefillReason?: string },
    ) => {
      if (!uuid) return;
      setInspector({
        uuid,
        tab,
        attachTicketId: opts?.attachTicketId,
        preselectOrdinal: opts?.preselectOrdinal,
        prefillReason: opts?.prefillReason,
      });
    },
    [],
  );

  const closeInspector = useCallback(() => {
    setInspector((prev) => ({ ...prev, uuid: null }));
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/v1/panel/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setUser(null);
    toast({ title: 'Signed out', tone: 'info' });
  }, [toast]);

  const value = useMemo<WorkstationContextValue>(
    () => ({
      loading,
      user,
      publicSettings,
      punishmentTypes,
      liveKpis,
      wsConnected,
      realtimeTick,
      paletteOpen,
      setPaletteOpen,
      inspector,
      openInspector,
      closeInspector,
      hasPermission,
      refreshAuth,
      refreshPunishmentTypes,
      refreshLiveKpis,
      logout,
      toast,
    }),
    [
      loading,
      user,
      publicSettings,
      punishmentTypes,
      liveKpis,
      wsConnected,
      realtimeTick,
      paletteOpen,
      inspector,
      openInspector,
      closeInspector,
      hasPermission,
      refreshAuth,
      refreshPunishmentTypes,
      refreshLiveKpis,
      logout,
      toast,
    ],
  );

  return (
    <WorkstationContext.Provider value={value}>
      {children}
      {/* Floating Glass Toasts */}
      <div className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 pointer-events-none max-w-sm w-full px-4 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto glass-surface-elevated rounded-2xl px-4 py-3 flex items-start gap-3 animate-panel-in"
          >
            {t.tone === 'error' ? (
              <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            ) : t.tone === 'info' ? (
              <Info className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-[#f4f5f7]">{t.title}</p>
              {t.description && (
                <p className="mt-0.5 text-[11px] text-[#a1a8b8] leading-snug break-words">
                  {t.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-[#6c7486] hover:text-white transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </WorkstationContext.Provider>
  );
}

export function useWorkstation(): WorkstationContextValue {
  const ctx = useContext(WorkstationContext);
  if (!ctx) throw new Error('useWorkstation must be used within WorkstationProvider');
  return ctx;
}
