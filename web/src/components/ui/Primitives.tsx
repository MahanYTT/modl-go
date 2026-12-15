import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  isBedrockPlayer,
  mcAvatarUrl,
  mcBodyUrl,
  mcPixelAvatarDataUri,
  resolveMcSkinTarget,
} from '../../lib/format';

export function GlassPanel({
  children,
  className = '',
  elevated = false,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { elevated?: boolean }) {
  return (
    <div
      className={`rounded-2xl ${elevated ? 'glass-surface-elevated' : 'glass-surface'} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export type Tone = 'neutral' | 'emerald' | 'crimson' | 'amber' | 'indigo' | 'blue';

const toneStyles: Record<Tone, string> = {
  neutral: 'bg-white/[0.045] text-[#a1a8b8] border-white/[0.09]',
  emerald: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/25',
  crimson: 'bg-red-500/12 text-red-400 border-red-500/25',
  amber: 'bg-amber-500/12 text-amber-300 border-amber-500/25',
  indigo: 'bg-indigo-500/14 text-indigo-300 border-indigo-500/30',
  blue: 'bg-blue-500/14 text-blue-300 border-blue-500/28',
};

export function StatusPill({
  tone = 'neutral',
  dot = false,
  pulse = false,
  children,
  className = '',
}: {
  tone?: Tone;
  dot?: boolean;
  pulse?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const dotColor =
    tone === 'emerald'
      ? 'bg-emerald-400'
      : tone === 'crimson'
        ? 'bg-red-400'
        : tone === 'amber'
          ? 'bg-amber-400'
          : tone === 'indigo'
            ? 'bg-indigo-400'
            : tone === 'blue'
              ? 'bg-blue-400'
              : 'bg-slate-400';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4 ${toneStyles[tone]} ${className}`}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${dotColor}`}
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dotColor}`} />
        </span>
      )}
      {children}
    </span>
  );
}

export function RiskBadge({
  category,
  level,
  points,
}: {
  category: 'Social' | 'Gameplay';
  level?: string;
  points?: number;
}) {
  const norm = (level || 'clean').toLowerCase();
  const tone: Tone =
    norm === 'habitual' || norm === 'severe'
      ? 'crimson'
      : norm === 'medium'
        ? 'amber'
        : (points ?? 0) > 0
          ? 'blue'
          : 'emerald';

  const label =
    norm === 'habitual'
      ? 'Habitual'
      : norm === 'medium'
        ? 'Medium'
        : (points ?? 0) > 0
          ? 'Low'
          : 'Clean';

  return (
    <StatusPill tone={tone}>
      <span className="opacity-75">{category}:</span>
      <span>{label}</span>
      {typeof points === 'number' && points > 0 && (
        <span className="font-mono text-[10px] opacity-85">({points}pt)</span>
      )}
    </StatusPill>
  );
}

export function McAvatar({
  uuid,
  username,
  size = 32,
  body = false,
  online,
  className = '',
}: {
  uuid?: string;
  username?: string;
  size?: number;
  body?: boolean;
  online?: boolean;
  className?: string;
}) {
  const [usePixelFallback, setUsePixelFallback] = useState(false);

  const skinTarget = useMemo(
    () => resolveMcSkinTarget(uuid, username),
    [uuid, username],
  );
  const pixelFallbackUri = useMemo(
    () => mcPixelAvatarDataUri(username || uuid || 'Steve', body),
    [username, uuid, body],
  );

  useEffect(() => {
    setUsePixelFallback(false);
  }, [uuid, username, body]);

  const src = usePixelFallback
    ? pixelFallbackUri
    : body
      ? mcBodyUrl(skinTarget, Math.max(128, size * 2))
      : mcAvatarUrl(skinTarget, Math.max(64, size * 2));

  const bedrock = isBedrockPlayer(username, uuid);

  return (
    <div
      className={`relative shrink-0 select-none ${className}`}
      style={{ width: size, height: body ? Math.round(size * 2) : size }}
    >
      <img
        src={src}
        alt={username || 'Player'}
        onError={() => {
          if (!usePixelFallback) setUsePixelFallback(true);
        }}
        loading="lazy"
        style={{ imageRendering: 'pixelated' }}
        className={`h-full w-full ${
          body
            ? 'object-contain drop-shadow-[0_12px_20px_rgba(0,0,0,0.7)]'
            : 'rounded-lg object-cover ring-1 ring-white/14 bg-[#141925]'
        }`}
      />
      {typeof online === 'boolean' && !body && (
        <span
          title={online ? 'Online in-game' : 'Offline'}
          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0c0f14] ${
            online ? 'bg-emerald-400' : 'bg-slate-600'
          }`}
        />
      )}
      {bedrock && !body && size >= 28 && (
        <span
          title="Bedrock / Floodgate Player"
          className="absolute -top-1 -left-1 rounded bg-indigo-600 px-1 text-[8px] font-bold uppercase tracking-wider text-white shadow"
        >
          BE
        </span>
      )}
    </div>
  );
}

export function Kbd({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-md border border-white/[0.12] bg-white/[0.05] px-1.5 font-mono text-[10px] font-medium text-[#a1a8b8] ${className}`}
    >
      {children}
    </kbd>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className={`relative z-10 w-full ${maxWidth} glass-surface-elevated rounded-2xl overflow-hidden animate-panel-in flex flex-col max-h-[88vh]`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-[#f4f5f7]">{title}</h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#a1a8b8]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#6c7486] hover:bg-white/[0.07] hover:text-white transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.08] bg-white/[0.015] px-6 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-[#a1a8b8]">
        {icon}
      </div>
      <h4 className="text-sm font-medium text-[#f4f5f7]">{title}</h4>
      {description && (
        <p className="mt-1 max-w-sm text-xs text-[#6c7486] leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
