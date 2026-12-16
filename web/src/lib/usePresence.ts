import { useEffect, useRef, useState } from 'react';
import { apiFetch, getServerDomain } from './api';
import { buildClientHelloEnvelope, buildHeartbeatEnvelope, decodeRealtimeEnvelope } from './realtime';

export interface Presence {
  authenticated: boolean;
  realtime: boolean;
  lastSync: number;
  now: number;
  online: number;
  typesVersion: number;
  permissionsVersion: number;
}

export const checkPresence = () => apiFetch<Presence>('/panel/auth/presence', { cache: 'no-store' });

export function usePresence(
  signedIn: boolean,
  refreshTypes: () => Promise<void>,
  refreshAuth: () => Promise<void>,
  refreshKpis: () => Promise<void>,
) {
  const [presence, setPresence] = useState<Presence | null>(null);
  const [wsConnected, setConnected] = useState(false);
  const [realtimeTick, tick] = useState(0);
  const version = useRef<Presence | null>(null);

  useEffect(() => {
    if (!signedIn) {
      version.current = null;
      setPresence(null);
      setConnected(false);
      return;
    }
    let disposed = false, live = false, checking = false, failures = 0;
    let timer = 0, flush = 0, lastFrame = 0, lastRefresh = 0, sequence = 0, retryAt = 0;
    let socket: WebSocket | undefined;
    const invalidate = () => {
      if (flush || disposed || document.hidden) return;
      flush = window.setTimeout(() => {
        flush = 0;
        if (document.hidden || disposed) return;
        tick(n => n + 1);
        if (Date.now() - lastRefresh > 30000) {
          lastRefresh = Date.now();
          void refreshKpis();
        }
      }, 240);
    };
    const close = () => {
      const current = socket;
      socket = undefined;
      live = false;
      setConnected(false);
      if (current?.readyState === WebSocket.CONNECTING) current.onopen = () => current.close();
      else current?.close();
    };
    const lost = () => {
      retryAt = Date.now() + Math.min(120000, 5000 * 2 ** failures++);
      close();
    };
    const connect = () => {
      if (socket || Date.now() < retryAt) return;
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        const ws = new WebSocket(scheme + '//' + location.host + '/api/v1/realtime/ws');
        socket = ws;
        lastFrame = Date.now();
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => ws.send(buildClientHelloEnvelope(getServerDomain()));
        ws.onmessage = event => {
          if (ws !== socket || disposed || !(event.data instanceof ArrayBuffer)) return;
          const decoded = decodeRealtimeEnvelope(event.data);
          lastFrame = Date.now();
          if (decoded.type === 'server_hello' || decoded.type === 'heartbeat') {
            live = true;
            failures = 0;
            setConnected(true);
          } else if (decoded.type === 'panel_invalidated' || decoded.type === 'ticket_changed') {
            invalidate();
          }
        };
        ws.onclose = () => { if (!disposed && ws === socket) lost(); };
      } catch { lost(); }
    };
    const poll = async () => {
      if (checking || disposed || document.hidden) return;
      checking = true;
      window.clearTimeout(timer);
      try {
        const next = await checkPresence();
        if (disposed || document.hidden) return;
        if (!next.authenticated) { close(); void refreshAuth(); return; }
        const previous = version.current;
        version.current = next;
        setPresence(next);
        if (previous && previous.typesVersion !== next.typesVersion) void refreshTypes();
        if (previous && previous.permissionsVersion !== next.permissionsVersion) void refreshAuth();
        if (previous && (!live || previous.online !== next.online)) invalidate();
        if (!next.realtime) close();
        else if (socket && Date.now() - lastFrame > 65000) lost();
        else if (socket?.readyState === WebSocket.OPEN) socket.send(buildHeartbeatEnvelope(++sequence));
        else connect();
      } catch { setPresence(null); close(); }
      finally {
        checking = false;
        if (!disposed && !document.hidden) timer = window.setTimeout(poll, live ? 25000 : 15000);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        window.clearTimeout(timer);
        close();
      } else {
        invalidate();
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(flush);
      document.removeEventListener('visibilitychange', onVisibility);
      close();
    };
  }, [signedIn, refreshTypes, refreshAuth, refreshKpis]);
  return { presence, wsConnected, realtimeTick };
}
