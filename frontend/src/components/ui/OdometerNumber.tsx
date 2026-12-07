import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

export type OdometerTrend = 'up' | 'down' | null;

export interface OdometerNumberProps {
  value: number;
  decimals?: number;
  className?: string;
  prefix?: string;
  suffix?: string;
  onTrendChange?: (trend: OdometerTrend) => void;
  'aria-label'?: string;
}

const TREND_RESET_MS = 650;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function OdometerNumber({
  value,
  decimals = 2,
  className = '',
  prefix = '',
  suffix = '',
  onTrendChange,
  'aria-label': ariaLabel,
}: OdometerNumberProps) {
  const safeValue = Number.isFinite(value) ? value : 0;

  const formatter = useMemo(
    () =>
      new Intl.NumberFormat('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }),
    [decimals],
  );

  const formatNumber = useCallback(
    (num: number): string => {
      const normalized = Math.abs(num) < 1e-6 ? 0 : num;
      const sign = normalized < 0 ? '-' : '';
      return `${prefix}${sign}${formatter.format(Math.abs(normalized))}${suffix}`;
    },
    [formatter, prefix, suffix],
  );

  const textRef = useRef<HTMLSpanElement | null>(null);
  const currentValueRef = useRef<number>(safeValue);
  const targetValueRef = useRef<number>(safeValue);
  const rafRef = useRef<number | null>(null);
  const trendTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(false);
  const onTrendChangeRef = useRef(onTrendChange);
  onTrendChangeRef.current = onTrendChange;

  // Synchronously populate initial text before first paint so there is zero blank flash
  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      currentValueRef.current = safeValue;
      targetValueRef.current = safeValue;
      if (textRef.current) {
        textRef.current.textContent = formatNumber(safeValue);
      }
    }
  }, [formatNumber, safeValue]);

  // Keep formatted display synced if decimals/prefix/suffix change while idle
  useEffect(() => {
    if (rafRef.current === null && textRef.current) {
      textRef.current.textContent = formatNumber(currentValueRef.current);
    }
  }, [formatNumber]);

  // Interpolate smoothly via 60fps rAF on value changes
  useEffect(() => {
    if (!mountedRef.current) return;

    const prevTarget = targetValueRef.current;
    if (Math.abs(safeValue - prevTarget) < 1e-6) {
      return;
    }

    const from = currentValueRef.current;
    const delta = safeValue - from;
    targetValueRef.current = safeValue;

    const nextTrend: OdometerTrend = delta > 0 ? 'up' : 'down';
    onTrendChangeRef.current?.(nextTrend);

    if (trendTimerRef.current !== null) {
      window.clearTimeout(trendTimerRef.current);
    }
    trendTimerRef.current = window.setTimeout(() => {
      onTrendChangeRef.current?.(null);
      trendTimerRef.current = null;
    }, TREND_RESET_MS);

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (prefersReducedMotion()) {
      currentValueRef.current = safeValue;
      if (textRef.current) {
        textRef.current.textContent = formatNumber(safeValue);
      }
      return;
    }

    const duration = Math.min(620, Math.max(260, 240 + Math.log10(Math.abs(delta) + 1) * 145));
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, Math.max(0, elapsed / duration));
      // Smooth exponential ease-out for crisp mechanical odometer deceleration
      const eased = 1 - Math.pow(1 - progress, 3.6);
      const interpolated = progress >= 1 ? safeValue : from + delta * eased;

      currentValueRef.current = interpolated;
      if (textRef.current) {
        textRef.current.textContent = formatNumber(interpolated);
      }

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [safeValue, formatNumber]);

  // Strict cleanup on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (trendTimerRef.current !== null) {
        window.clearTimeout(trendTimerRef.current);
        trendTimerRef.current = null;
      }
    };
  }, []);

  const computedAriaLabel = ariaLabel ? `${ariaLabel}: ${formatNumber(safeValue)}` : undefined;

  return (
    <span
      ref={textRef}
      aria-label={computedAriaLabel}
      className={['inline-flex items-center justify-end font-mono-num tabular-nums', className]
        .filter(Boolean)
        .join(' ')}
    />
  );
}
