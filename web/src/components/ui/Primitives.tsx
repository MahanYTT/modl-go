import { createPortal } from 'react-dom';
import { useOverlay, exitOverlay } from '../../lib/overlay';
import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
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
  neutral: 'bg-white/[0.04] text-[#98a0b3] border-white/[0.08]',
  emerald: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/22',
  crimson: 'bg-red-500/10 text-red-300 border-red-500/22',
  amber: 'bg-amber-500/10 text-amber-300 border-amber-500/22',
  indigo: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/26',
  blue: 'bg-blue-500/12 text-blue-300 border-blue-500/24',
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
      className={`inline-flex items-center gap-1.5 rounded-[6px] border px-1.5 py-0.5 text-[11px] font-medium leading-4 ${toneStyles[tone]} ${className}`}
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
  const pts = points ?? 0;
  const isClean = norm !== 'habitual' && norm !== 'severe' && norm !== 'medium' && pts <= 0;

  // 95% Achromatic Baseline: "Clean" renders quietly without neon pill clutter so flagged offenders pop instantly
  if (isClean) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[#8993a8]">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/55" />
        <span>{category}: Clean</span>
      </span>
    );
  }

  const tone: Tone =
    norm === 'habitual' || norm === 'severe'
      ? 'crimson'
      : norm === 'medium'
        ? 'amber'
        : 'blue';

  const label =
    norm === 'habitual'
      ? 'Habitual'
      : norm === 'medium'
        ? 'Medium'
        : 'Low';

  return (
    <StatusPill tone={tone}>
      <span className="opacity-75">{category}</span>
      <span>{label}</span>
      {pts > 0 && <span className="font-mono text-[10px] opacity-85">{pts}pt</span>}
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
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [remoteFailed, setRemoteFailed] = useState(false);

  const skinTarget = useMemo(
    () => resolveMcSkinTarget(uuid, username),
    [uuid, username],
  );
  const pixelFallbackUri = useMemo(
    () => mcPixelAvatarDataUri(username || uuid || 'Steve', body),
    [username, uuid, body],
  );
  const remoteSrc = useMemo(
    () =>
      body
        ? mcBodyUrl(skinTarget, Math.max(128, size * 2))
        : mcAvatarUrl(skinTarget, Math.max(64, size * 2)),
    [body, skinTarget, size],
  );

  useEffect(() => {
    setRemoteLoaded(false);
    setRemoteFailed(false);
  }, [remoteSrc]);

  const imgShapeClass = body
    ? 'object-contain drop-shadow-[0_12px_20px_rgba(0,0,0,0.72)]'
    : 'rounded-[7px] object-cover ring-1 ring-white/12 bg-[#141925]';

  return (
    <div
      className={`relative shrink-0 select-none ${className}`}
      style={{ width: size, height: body ? Math.round(size * 2) : size }}
    >
      {!remoteLoaded && (
        <img
          src={pixelFallbackUri}
          alt={username || 'Player'}
          style={{ imageRendering: 'pixelated' }}
          className={`h-full w-full ${imgShapeClass}`}
        />
      )}
      {!remoteFailed && (
        <img
          src={remoteSrc}
          alt={username || 'Player'}
          onLoad={() => setRemoteLoaded(true)}
          onError={() => setRemoteFailed(true)}
          loading="lazy"
          style={{ imageRendering: 'pixelated' }}
          className={`h-full w-full ${imgShapeClass} ${
            remoteLoaded ? 'block' : 'hidden'
          }`}
        />
      )}
      {typeof online === 'boolean' && !body && (
        <span
          title={online ? 'Online in-game' : 'Offline'}
          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#090b10] ${
            online ? 'bg-emerald-400' : 'bg-[#424959]'
          }`}
        />
      )}
    </div>
  );
}

export function Kbd({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-white/[0.11] bg-white/[0.04] px-1 font-mono text-[10px] font-medium text-[#8e96a8] ${className}`}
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
  const dismiss = () => exitOverlay(layer.current, onClose);
  const layer = useOverlay<HTMLDivElement>(open, dismiss);

  if (!open) return null;

  return createPortal(
    <div ref={layer} tabIndex={-1} data-overlay="70" role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/68 backdrop-blur-[3px]"
        onClick={dismiss}
      />
      <div
        className={`relative z-10 w-full ${maxWidth} glass-surface-elevated rounded-2xl overflow-hidden animate-panel-in flex flex-col max-h-[90dvh]`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.075] px-6 py-4">
          <div>
            <h3 className="text-[15px] font-semibold text-[#f4f5f7] tracking-tight">{title}</h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#98a0b3]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-lg p-1.5 text-[#8993a8] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/[0.075] bg-white/[0.015] px-6 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>, document.body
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
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.035] text-[#98a0b3] ring-1 ring-white/[0.07]">
        {icon}
      </div>
      <h4 className="text-[13px] font-medium text-[#f4f5f7]">{title}</h4>
      {description && (
        <p className="mt-1 max-w-sm text-xs text-[#8993a8] leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
