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

export function resolveMcSkinTarget(uuid?: string, username?: string): string {
  const cleanName = (username || '').trim().replace(/^\.+/, '');
  const cleanUuid = (uuid || '').trim();
  const isSyntheticUuid =
    !cleanUuid ||
    cleanUuid.replace(/-/g, '').startsWith('00000000') ||
    cleanUuid.startsWith('550e8400-');
  if (isSyntheticUuid && cleanName) return cleanName;
  return cleanUuid || cleanName || 'MHF_Steve';
}

export function mcAvatarUrl(uuidOrName?: string, size = 64): string {
  const id = (uuidOrName || 'MHF_Steve').trim().replace(/^\.+/, '') || 'MHF_Steve';
  return `https://mc-heads.net/avatar/${encodeURIComponent(id)}/${size}`;
}

export function mcBodyUrl(uuidOrName?: string, size = 128): string {
  const id = (uuidOrName || 'MHF_Steve').trim().replace(/^\.+/, '') || 'MHF_Steve';
  return `https://mc-heads.net/body/${encodeURIComponent(id)}/${size}`;
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const SKIN_TONES = [
  ['#f1c29b', '#d9a47c', '#b9835c'],
  ['#e0ac84', '#c68f68', '#a46f4c'],
  ['#c68b59', '#a86f40', '#87542b'],
  ['#8d5837', '#714326', '#56311a'],
  ['#f6d4ba', '#dfb598', '#be9173'],
];

const HAIR_PALETTES = [
  ['#2b1e16', '#1e140e'],
  ['#4a2f1d', '#362012'],
  ['#181b24', '#0e1017'],
  ['#8c5327', '#6c3d19'],
  ['#c59b45', '#9e782c'],
  ['#5b2323', '#421717'],
];

const OUTFIT_PALETTES = [
  { shirt: '#4f46e5', shirtDark: '#3730a3', pants: '#1e293b', boots: '#0f172a' },
  { shirt: '#0ea5e9', shirtDark: '#0369a1', pants: '#312e81', boots: '#111827' },
  { shirt: '#10b981', shirtDark: '#047857', pants: '#1f2937', boots: '#0f172a' },
  { shirt: '#e11d48', shirtDark: '#9f1239', pants: '#1e2430', boots: '#0b0e14' },
  { shirt: '#f59e0b', shirtDark: '#b45309', pants: '#27272a', boots: '#18181b' },
  { shirt: '#8b5cf6', shirtDark: '#6d28d9', pants: '#1e293b', boots: '#090d16' },
];

const EYE_COLORS = ['#4f46e5', '#10b981', '#0284c7', '#7c3aed', '#d97706', '#2563eb'];

/**
 * Deterministic pixel-art Minecraft SVG data URI fallback (8x8 head or 16x32 full-body skin).
 * Works 100% offline on LAN / Raspberry Pi / Floodgate Bedrock UUIDs so zero blank avatars ever render.
 */
export function mcPixelAvatarDataUri(seedInput?: string, body = false): string {
  const seed = (seedInput || 'Steve').trim().toLowerCase() || 'steve';
  const h = hashSeed(seed);
  const [skin, skinMid, skinNose] = SKIN_TONES[h % SKIN_TONES.length];
  const [hair, hairDark] = HAIR_PALETTES[(h >>> 3) % HAIR_PALETTES.length];
  const outfit = OUTFIT_PALETTES[(h >>> 6) % OUTFIT_PALETTES.length];
  const eye = EYE_COLORS[(h >>> 9) % EYE_COLORS.length];
  const fringeStyle = (h >>> 12) % 3;

  if (!body) {
    const fringe =
      fringeStyle === 0
        ? `<rect x="0" y="2" width="2" height="1" fill="${hair}"/><rect x="6" y="2" width="2" height="1" fill="${hairDark}"/>`
        : fringeStyle === 1
          ? `<rect x="0" y="2" width="5" height="1" fill="${hair}"/><rect x="7" y="2" width="1" height="1" fill="${hairDark}"/>`
          : `<rect x="0" y="2" width="1" height="2" fill="${hairDark}"/><rect x="7" y="2" width="1" height="2" fill="${hairDark}"/><rect x="2" y="2" width="4" height="1" fill="${hair}"/>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">
      <rect width="8" height="8" fill="${skin}"/>
      <rect x="0" y="6" width="8" height="2" fill="${skinMid}"/>
      <rect x="0" y="0" width="8" height="2" fill="${hair}"/>
      <rect x="0" y="0" width="8" height="1" fill="${hairDark}"/>
      ${fringe}
      <rect x="1" y="4" width="1" height="1" fill="#ffffff"/>
      <rect x="2" y="4" width="1" height="1" fill="${eye}"/>
      <rect x="5" y="4" width="1" height="1" fill="${eye}"/>
      <rect x="6" y="4" width="1" height="1" fill="#ffffff"/>
      <rect x="3" y="5" width="2" height="1" fill="${skinNose}"/>
      <rect x="2" y="6" width="4" height="1" fill="${hairDark}" fill-opacity="0.55"/>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  // Full 16x32 pixel-art Minecraft player character model
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 32" shape-rendering="crispEdges">
    <!-- Head (4,0 -> 8x8) -->
    <rect x="4" y="0" width="8" height="8" fill="${skin}"/>
    <rect x="4" y="6" width="8" height="2" fill="${skinMid}"/>
    <rect x="4" y="0" width="8" height="2" fill="${hair}"/>
    <rect x="4" y="0" width="8" height="1" fill="${hairDark}"/>
    <rect x="4" y="2" width="2" height="1" fill="${hair}"/>
    <rect x="10" y="2" width="2" height="1" fill="${hairDark}"/>
    <rect x="5" y="4" width="1" height="1" fill="#ffffff"/>
    <rect x="6" y="4" width="1" height="1" fill="${eye}"/>
    <rect x="9" y="4" width="1" height="1" fill="${eye}"/>
    <rect x="10" y="4" width="1" height="1" fill="#ffffff"/>
    <rect x="7" y="5" width="2" height="1" fill="${skinNose}"/>
    <rect x="6" y="6" width="4" height="1" fill="${hairDark}" fill-opacity="0.5"/>
    <!-- Torso (4,8 -> 8x12) -->
    <rect x="4" y="8" width="8" height="12" fill="${outfit.shirt}"/>
    <rect x="4" y="17" width="8" height="3" fill="${outfit.shirtDark}"/>
    <rect x="7" y="8" width="2" height="2" fill="${skinMid}"/>
    <rect x="6" y="10" width="4" height="1" fill="#ffffff" fill-opacity="0.18"/>
    <!-- Left & Right Arms (0,8 -> 4x12 and 12,8 -> 4x12) -->
    <rect x="0" y="8" width="4" height="4" fill="${outfit.shirt}"/>
    <rect x="0" y="12" width="4" height="1" fill="${outfit.shirtDark}"/>
    <rect x="0" y="13" width="4" height="7" fill="${skin}"/>
    <rect x="0" y="18" width="4" height="2" fill="${skinMid}"/>
    <rect x="12" y="8" width="4" height="4" fill="${outfit.shirt}"/>
    <rect x="12" y="12" width="4" height="1" fill="${outfit.shirtDark}"/>
    <rect x="12" y="13" width="4" height="7" fill="${skin}"/>
    <rect x="12" y="18" width="4" height="2" fill="${skinMid}"/>
    <!-- Legs & Boots (4,20 -> 8x12) -->
    <rect x="4" y="20" width="4" height="9" fill="${outfit.pants}"/>
    <rect x="8" y="20" width="4" height="9" fill="${outfit.pants}"/>
    <rect x="7" y="21" width="1" height="8" fill="#000000" fill-opacity="0.22"/>
    <rect x="4" y="29" width="4" height="3" fill="${outfit.boots}"/>
    <rect x="8" y="29" width="4" height="3" fill="${outfit.boots}"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
