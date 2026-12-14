export function toMs(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val < 100_000_000_000 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 100_000_000_000 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === 'object' && 'seconds' in (val as Record<string, unknown>)) {
    const sec = Number((val as Record<string, unknown>).seconds || 0);
    return sec * 1000;
  }
  return 0;
}

export function formatRelativeTime(input: unknown, nowMs = Date.now()): string {
  const ms = toMs(input);
  if (!ms) return '—';
  const diffSec = Math.round((ms - nowMs) / 1000);
  const abs = Math.abs(diffSec);

  if (abs < 10) return diffSec <= 0 ? 'just now' : 'in a few sec';
  if (abs < 60) return diffSec < 0 ? `${abs}s ago` : `in ${abs}s`;
  const mins = Math.floor(abs / 60);
  if (mins < 60) return diffSec < 0 ? `${mins}m ago` : `in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return diffSec < 0 ? `${hrs}h ago` : `in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return diffSec < 0 ? `${days}d ago` : `in ${days}d`;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatCountdown(expiresInput: unknown, nowMs = Date.now()): string {
  const exp = toMs(expiresInput);
  if (!exp) return 'Permanent';
  const rem = exp - nowMs;
  if (rem <= 0) return 'Expired';
  const totalSec = Math.floor(rem / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatTimestamp(input: unknown): string {
  const ms = toMs(input);
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatTerminalClock(input: unknown): string {
  const ms = toMs(input);
  if (!ms) return '00:00:00';
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatPlaytime(secondsInput: unknown): string {
  const sec = Math.max(0, Math.floor(Number(secondsInput || 0)));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 48) return `${hrs}h ${remM}m`;
  const days = (hrs / 24).toFixed(1);
  return `${hrs}h (${days}d)`;
}

export function formatDurationMs(durationInput: unknown, permanent?: boolean): string {
  if (permanent) return 'Permanent';
  const ms = Number(durationInput ?? 0);
  if (!Number.isFinite(ms) || ms < 0) return 'Permanent';
  if (ms === 0) return 'Instant';
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0 && d === 0) parts.push(`${m}m`);
  if (parts.length === 0) return `${sec}s`;
  return parts.join(' ');
}

export function shortUuid(uuid?: string): string {
  if (!uuid) return '—';
  const clean = uuid.trim();
  if (clean.length <= 13) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-4)}`;
}

export function isBedrockPlayer(username?: string, uuid?: string): boolean {
  if (username && username.startsWith('.')) return true;
  if (uuid && uuid.replace(/-/g, '').startsWith('0000000000000000')) return true;
  return false;
}

export function mcAvatarUrl(uuidOrName?: string, size = 64): string {
  const id = (uuidOrName || 'MHF_Steve').trim().replace(/^\./, '') || 'MHF_Steve';
  return `https://mc-heads.net/avatar/${encodeURIComponent(id)}/${size}`;
}

export function mcBodyUrl(uuidOrName?: string, size = 128): string {
  const id = (uuidOrName || 'MHF_Steve').trim().replace(/^\./, '') || 'MHF_Steve';
  return `https://mc-heads.net/body/${encodeURIComponent(id)}/${size}`;
}
