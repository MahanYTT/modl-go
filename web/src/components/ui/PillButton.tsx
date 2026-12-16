import React, { useCallback, useRef } from 'react';
import { Loader2 } from 'lucide-react';

export type PillVariant =
  | 'primary'
  | 'indigo'
  | 'ghost'
  | 'quiet'
  | 'danger'
  | 'success'
  | 'amber';

export type PillSize = 'xs' | 'sm' | 'md' | 'lg';

export interface PillButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PillVariant;
  size?: PillSize;
  loading?: boolean;
  icon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const variantClasses: Record<PillVariant, string> = {
  primary: 'candel-btn-primary font-semibold',
  indigo: 'candel-btn-indigo font-semibold',
  ghost: 'candel-btn-ghost',
  quiet: 'candel-btn-quiet',
  danger: 'candel-btn-danger',
  success: 'candel-btn-success font-semibold',
  amber: 'candel-btn-amber font-semibold',
};

const sizeClasses: Record<PillSize, string> = {
  xs: 'h-7 px-2.5 gap-1.5 text-[11.5px] [&_.pill-icon>svg]:size-3',
  sm: 'h-8 px-3.5 gap-1.5 text-xs [&_.pill-icon>svg]:size-3.5',
  md: 'h-9 px-4 gap-2 text-[13px] [&_.pill-icon>svg]:size-3.5',
  lg: 'h-11 px-6 gap-2.5 text-sm [&_.pill-icon>svg]:size-4',
};

export const PillButton = React.forwardRef<HTMLButtonElement, PillButtonProps>(
  (
    {
      variant = 'ghost',
      size = 'md',
      loading = false,
      icon,
      rightIcon,
      className = '',
      children,
      disabled,
      onMouseEnter,

      onMouseLeave,
      ...rest
    },
    externalRef,
  ) => {
    const innerRef = useRef<HTMLButtonElement | null>(null);

    const setRef = useCallback(
      (node: HTMLButtonElement | null) => {
        innerRef.current = node;
        if (typeof externalRef === 'function') {
          externalRef(node);
        } else if (externalRef) {
          externalRef.current = node;
        }
      },
      [externalRef],
    );

    const trackOrigin = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
      const el = innerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const radius = Math.hypot(Math.max(e.clientX - rect.left, rect.right - e.clientX),
        Math.max(e.clientY - rect.top, rect.bottom - e.clientY));
      el.style.setProperty('--diameter', Math.ceil(radius * 2 + 2) + 'px');
      el.style.setProperty('--x', `${(e.clientX - rect.left).toFixed(1)}px`);
      el.style.setProperty('--y', `${(e.clientY - rect.top).toFixed(1)}px`);
    }, []);

    const hasLabel = Boolean(children);

    return (
      <button
        ref={setRef}
        type={rest.type ?? 'button'}
        disabled={disabled || loading}
        onMouseEnter={(e) => {
          trackOrigin(e);
          onMouseEnter?.(e);
        }}
        aria-busy={loading || undefined}
        onMouseLeave={(e) => {
          trackOrigin(e);
          onMouseLeave?.(e);
        }}
        className={`candel-btn ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
        {...rest}
      >
        {loading ? (
          <span
            className={`pill-icon relative z-[1] flex shrink-0 items-center ${
              hasLabel ? '-ml-0.5' : ''
            }`}
          >
            <Loader2 className="animate-spin" />
          </span>
        ) : (
          icon && (
            <span
              className={`pill-icon relative z-[1] flex shrink-0 items-center ${
                hasLabel ? '-ml-0.5' : ''
              }`}
            >
              {icon}
            </span>
          )
        )}
        {hasLabel && (
          <span className="relative z-[1] inline-flex items-center gap-1.5">
            {children}
          </span>
        )}
        {rightIcon && !loading && (
          <span
            className={`pill-icon relative z-[1] flex shrink-0 items-center opacity-85 ${
              hasLabel ? '-mr-0.5' : ''
            }`}
          >
            {rightIcon}
          </span>
        )}
      </button>
    );
  },
);

PillButton.displayName = 'PillButton';
