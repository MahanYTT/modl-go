import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

/* ============================================================================
   1. GLASS SELECT (PORTAL-ANCHORED FLOATING FROSTED DROPDOWN — ZERO NATIVE <select>)
   ============================================================================ */
export interface GlassSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  dotColor?: string;
  badge?: string;
  disabled?: boolean;
}

export interface GlassSelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<GlassSelectOption<T>>;
  placeholder?: string;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'right';
  disabled?: boolean;
  icon?: React.ReactNode;
  ariaLabel?: string;
  className?: string;
  menuMinWidth?: number;
}

const triggerSizeClasses = {
  xs: 'h-7 px-2.5 text-[11.5px] rounded-lg gap-1.5',
  sm: 'h-8 px-3 text-xs rounded-lg gap-2',
  md: 'h-9 px-3.5 text-[13px] rounded-xl gap-2',
};

export function GlassSelect<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  size = 'sm',
  align = 'left',
  disabled = false,
  icon,
  ariaLabel,
  className = '',
  menuMinWidth = 176,
}: GlassSelectProps<T>) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 6;
    const pad = 12;
    const spaceBelow = window.innerHeight - rect.bottom - pad;
    const spaceAbove = rect.top - pad;
    const flipTop = spaceBelow < 200 && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, menuMinWidth);

    let left = align === 'right' ? rect.right - width : rect.left;
    left = Math.max(pad, Math.min(left, window.innerWidth - width - pad));

    setCoords({
      top: flipTop ? rect.top - gap : rect.bottom + gap,
      left,
      width,
      maxHeight: Math.min(280, Math.max(120, flipTop ? spaceAbove : spaceBelow)),
      placement: flipTop ? 'top' : 'bottom',
    });
  }, [align, menuMinWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const findNextEnabled = useCallback(
    (start: number, delta: 1 | -1) => {
      if (options.length === 0) return -1;
      let idx = start;
      for (let i = 0; i < options.length; i++) {
        idx = (idx + delta + options.length) % options.length;
        if (!options[idx]?.disabled) return idx;
      }
      return -1;
    },
    [options],
  );

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const fallback =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : findNextEnabled(-1, 1);
    setActiveIndex(fallback);
    setOpen(true);
  }, [disabled, options, selectedIndex, findNextEnabled]);

  const commitOption = useCallback(
    (idx: number) => {
      const opt = options[idx];
      if (!opt || opt.disabled) return;
      onChange(opt.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [options, onChange],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((cur) => findNextEnabled(cur, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((cur) => findNextEnabled(cur, -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (activeIndex >= 0) commitOption(activeIndex);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={ariaLabel}
        disabled={disabled}
        data-open={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        className={`glass-control inline-flex items-center justify-between font-medium select-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${triggerSizeClasses[size]} ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="shrink-0 text-[#98a0b3] [&>svg]:size-3.5">{icon}</span>}
          {selectedOption?.dotColor && (
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${selectedOption.dotColor}`} />
          )}
          <span className={`truncate ${selectedOption ? 'text-[#f4f5f7]' : 'text-[#8993a8]'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#8993a8] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#f4f5f7]' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
            className="z-[90] glass-floating rounded-xl p-1 overflow-y-auto animate-popover-in"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <div
                  key={opt.value}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => {
                    if (!opt.disabled) setActiveIndex(idx);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitOption(idx);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors select-none ${
                    opt.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    isActive
                      ? 'bg-white/[0.075] text-white'
                      : isSelected
                        ? 'bg-indigo-500/[0.1] text-white'
                        : 'text-[#c8ceda]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {opt.dotColor && (
                      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${opt.dotColor}`} />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium">{opt.label}</div>
                      {opt.description && (
                        <div className="truncate text-[10.5px] text-[#8993a8]">
                          {opt.description}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {opt.badge && (
                      <span className="font-mono text-[10.5px] text-[#8993a8] tabular-nums">
                        {opt.badge}
                      </span>
                    )}
                    <span className="flex h-3.5 w-3.5 items-center justify-center">
                      {isSelected && <Check className="h-3.5 w-3.5 text-indigo-400" strokeWidth={2.4} />}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

/* ============================================================================
   2. GLASS CHECKBOX (15x15 VECTOR DARK GLASS — ZERO NATIVE ACCENT-COLOR)
   ============================================================================ */
export function GlassCheckbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
  className = '',
  ariaLabel,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const active = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`group/cb inline-flex items-center gap-2 select-none outline-none ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <span
        className={`flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border transition-all duration-150 ${
          active
            ? 'border-indigo-400/80 bg-[#4f46e5] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_0_10px_-2px_rgba(79,70,229,0.55)]'
            : 'border-white/[0.15] bg-white/[0.03] group-hover/cb:border-white/[0.28] group-hover/cb:bg-white/[0.06]'
        }`}
      >
        {indeterminate ? (
          <span className="h-[1.6px] w-2 rounded-full bg-white" />
        ) : checked ? (
          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 stroke-current" fill="none">
            <path
              d="M2.4 6.2L4.8 8.6L9.6 3.5"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </span>
      {label && <span className="text-xs text-[#d6dbe6]">{label}</span>}
    </button>
  );
}

/* ============================================================================
   3. GLASS SWITCH (34x19 CANDEL / LINER TACTILE TOGGLE)
   ============================================================================ */
export function GlassSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-[19px] w-[34px] shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer disabled:opacity-45 ${
        checked
          ? 'border-indigo-400/60 bg-[#4f46e5]'
          : 'border-white/[0.12] bg-white/[0.07] hover:bg-white/[0.11]'
      }`}
    >
      <span
        className={`inline-block h-[13px] w-[13px] rounded-full bg-white shadow transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          checked ? 'translate-x-[17px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

/* ============================================================================
   4. SEGMENTED CONTROL (SLEEK FROSTED CAPSULE TRACK WITH MONO COUNTERS)
   ============================================================================ */
export interface SegmentedItem<T extends string = string> {
  value: T;
  label: string;
  count?: number;
  dotColor?: string;
}

export function SegmentedControl<T extends string = string>({
  value,
  onChange,
  items,
  size = 'sm',
  className = '',
}: {
  value: T;
  onChange: (value: T) => void;
  items: ReadonlyArray<SegmentedItem<T>>;
  size?: 'xs' | 'sm';
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex items-center gap-0.5 rounded-lg border border-white/[0.075] bg-white/[0.025] p-0.5 max-w-full overflow-x-auto no-scrollbar ${className}`}
    >
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={active}
            onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const pos = items.indexOf(it);
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1 :
                (pos + (event.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length;
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
              onChange(items[next].value);
            }}
            onClick={() => onChange(it.value)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[6px] font-medium transition-all duration-150 cursor-pointer select-none ${
              size === 'xs' ? 'h-6 px-2 text-[11px]' : 'h-7 px-2.5 text-xs'
            } ${
              active
                ? 'bg-white/[0.10] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                : 'text-[#8e96a8] hover:text-[#e6e9ef]'
            }`}
          >
            {it.dotColor && (
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${it.dotColor}`} />
            )}
            <span>{it.label}</span>
            {typeof it.count === 'number' && (
              <span
                className={`font-mono text-[10.5px] tabular-nums ${
                  active
                    ? 'text-indigo-200'
                    : it.count === 0
                      ? 'text-[#4e5565]'
                      : 'text-[#8993a8]'
                }`}
              >
                {it.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
   5. SMOOTH MONOTONE CUBIC SPLINE SVG MULTI-SERIES AREA CHART
   ============================================================================ */
export interface ChartSeriesDef {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
}

function buildMonotoneSpline(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} L${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`;
  }

  const n = pts.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x || 1);
    dy.push(pts[i + 1].y - pts[i].y);
    m.push(dy[i] / dx[i]);
  }

  const tangents: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents.push(0);
    } else {
      tangents.push((m[i - 1] + m[i]) / 2);
    }
  }
  tangents.push(m[n - 2]);

  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const h = dx[i] / 3;
    const cp1x = p0.x + h;
    const cp1y = p0.y + tangents[i] * h;
    const cp2x = p1.x - h;
    const cp2y = p1.y - tangents[i + 1] * h;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

export function SmoothAreaChart({
  data,
  series,
  height = 196,
}: {
  data: Array<Record<string, any> & { label: string }>;
  series: ReadonlyArray<ChartSeriesDef>;
  height?: number;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(680);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const chartId = useId().replace(/:/g, '');

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 120) setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const padL = 28;
  const padR = 24;
  const padT = 14;
  const padB = 26;
  const innerW = Math.max(80, width - padL - padR);
  const innerH = Math.max(60, height - padT - padB);
  const baseY = padT + innerH;

  const maxVal = useMemo(() => {
    let m = 4;
    for (const row of data) {
      for (const s of series) {
        const v = Number(row[s.key] ?? 0);
        if (v > m) m = v;
      }
    }
    return m;
  }, [data, series]);

  const computed = useMemo(() => {
    if (data.length === 0) return [];
    return series.map((s, sIdx) => {
      const pts = data.map((row, idx) => {
        const x =
          padL + (data.length === 1 ? innerW / 2 : (idx / (data.length - 1)) * innerW);
        const rawVal = Number(row[s.key] ?? 0);
        // Tiny 0.8px optical separation when multiple non-zero series share the exact same value
        const yOffset = rawVal > 0 ? sIdx * 1.1 : 0;
        const y = Math.min(baseY, padT + innerH - (rawVal / maxVal) * innerH + yOffset);
        return { x, y, val: rawVal, label: row.label };
      });
      const line = buildMonotoneSpline(pts);
      const area =
        pts.length > 1
          ? `${line} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`
          : '';
      return { ...s, pts, line, area };
    });
  }, [data, series, padL, padT, innerW, innerH, baseY, maxVal]);

  const activeRow = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : null;
  const activeX =
    hoverIdx !== null && computed[0]?.pts[hoverIdx]
      ? computed[0].pts[hoverIdx].x
      : 0;

  return (
    <div ref={wrapRef} className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ height }}
        className="w-full overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          {series.map((s) => (
            <linearGradient
              key={s.key}
              id={`grad-${chartId}-${s.key}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={s.color} stopOpacity="0.24" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0.0" />
            </linearGradient>
          ))}
        </defs>

        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * ratio;
          const val = Math.round(maxVal * (1 - ratio));
          return (
            <g key={ratio}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(255,255,255,0.055)"
                strokeDasharray={ratio === 1 ? undefined : '3 3'}
              />
              <text
                x={2}
                y={y + 3.5}
                fill="#636b7d"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {val}
              </text>
            </g>
          );
        })}

        {computed.map((s) => (
          <g key={s.key}>
            {s.area && <path d={s.area} fill={`url(#grad-${chartId}-${s.key})`} />}
            {s.line && (
              <path
                d={s.line}
                fill="none"
                stroke={s.color}
                strokeWidth="2"
                strokeDasharray={s.dashed ? '5 3' : undefined}
                strokeLinecap="round"
              />
            )}
            {data.length === 1 && s.pts[0] && (
              <circle
                cx={s.pts[0].x}
                cy={s.pts[0].y}
                r="4"
                fill={s.color}
                stroke="#090b10"
                strokeWidth="1.5"
              />
            )}
          </g>
        ))}

        {/* X-Axis Labels & Hover Columns */}
        {data.map((row, idx) => {
          const x =
            padL + (data.length === 1 ? innerW / 2 : (idx / (data.length - 1)) * innerW);
          const step = data.length > 1 ? innerW / (data.length - 1) : innerW;
          const stride = Math.max(1, Math.ceil(data.length / 6));
          const showLabel =
            data.length <= 8 ||
            idx === 0 ||
            idx === data.length - 1 ||
            (idx % stride === 0 && data.length - 1 - idx >= Math.ceil(stride * 0.65));
          const anchor =
            idx === 0 && data.length > 1
              ? 'start'
              : idx === data.length - 1 && data.length > 1
                ? 'end'
                : 'middle';

          return (
            <g key={`${row.label}-${idx}`}>
              {hoverIdx === idx && (
                <>
                  <line
                    x1={x}
                    y1={padT}
                    x2={x}
                    y2={baseY}
                    stroke="rgba(255,255,255,0.18)"
                    strokeWidth="1"
                  />
                  {computed.map((s) => {
                    const pt = s.pts[idx];
                    if (!pt) return null;
                    return (
                      <circle
                        key={s.key}
                        cx={pt.x}
                        cy={pt.y}
                        r="3.8"
                        fill={s.color}
                        stroke="#090b10"
                        strokeWidth="1.5"
                      />
                    );
                  })}
                </>
              )}
              {showLabel && (
                <text
                  x={x}
                  y={height - 5}
                  textAnchor={anchor}
                  fill="#636b7d"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {row.label}
                </text>
              )}
              <rect
                x={x - step / 2}
                y={0}
                width={Math.max(12, step)}
                height={height}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            </g>
          );
        })}
      </svg>

      {activeRow && (
        <div
          style={{
            left: Math.min(Math.max(activeX, 72), width - 90),
            top: 4,
          }}
          className="pointer-events-none absolute -translate-x-1/2 glass-floating rounded-lg px-2.5 py-1.5 text-[11px] z-10"
        >
          <div className="font-mono text-[10px] text-[#98a0b3] mb-0.5">
            {activeRow.label}
          </div>
          <div className="flex items-center gap-3 font-mono">
            {series.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1 text-white">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span>{Number(activeRow[s.key] ?? 0)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
