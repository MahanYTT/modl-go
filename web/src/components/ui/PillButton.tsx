import React, { useCallback, useRef } from 'react';
import { Loader2 } from 'lucide-react';

export type PillVariant = 'primary' | 'indigo' | 'ghost' | 'danger' | 'success' | 'amber';
export type PillSize = 'xs' | 'sm' | 'md' | 'lg';

export interface PillButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PillVariant;
  size?: PillSize;
  loading?: boolean;
  icon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const variantClasses: Record<PillVariant, string> = {
  primary: 'candel-btn-primary',
  indigo: 'candel-btn-indigo',
  ghost: 'candel-btn-ghost',
  danger: 'candel-btn-danger',
  success: 'candel-btn-success',
  amber: 'candel-btn-amber',
};

const sizeClasses: Record<PillSize, string> = {
  xs: 'h-7 px-2.5 text-[11px]',
  sm: 'h-8 px-3.5 text-xs',
  md: 'h-9 px-4 text-[13px]',
  lg: 'h-11 px-6 text-sm',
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
      onMouseMove,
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
      el.style.setProperty('--x', `${e.clientX - rect.left}px`);
      el.style.setProperty('--y', `${e.clientY - rect.top}px`);
    }, []);

    const handleEnter = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        trackOrigin(e);
        onMouseEnter?.(e);
      },
      [trackOrigin, onMouseEnter],
    );

    const handleMove = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        trackOrigin(e);
        onMouseMove?.(e);
      },
      [trackOrigin, onMouseMove],
    );

    return (
      <button
        ref={setRef}
        type={rest.type ?? 'button'}
        disabled={disabled || loading}
        onMouseEnter={handleEnter}
        onMouseMove={handleMove}
        className={`candel-btn ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
        {...rest}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
        ) : (
          icon && <span className="shrink-0 flex items-center">{icon}</span>
        )}
        {children && <span>{children}</span>}
        {rightIcon && !loading && (
          <span className="shrink-0 flex items-center">{rightIcon}</span>
        )}
      </button>
    );
  },
);

PillButton.displayName = 'PillButton';
