import { useEffect, useRef, useState } from 'react';
import { fmtNum } from '../api';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/* ------------------------------------------------------------------ */
/* One shared requestAnimationFrame loop for every animation on page.  */
/* ------------------------------------------------------------------ */

interface Tween {
  from: number;
  to: number;
  start: number;
  duration: number;
  onUpdate: (value: number) => void;
}

const activeTweens = new Set<Tween>();
let rafId = 0;

function easeOutCubic(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}

function loop(now: number) {
  activeTweens.forEach((t) => {
    const p = Math.min(1, Math.max(0, (now - t.start) / t.duration));
    t.onUpdate(t.from + (t.to - t.from) * easeOutCubic(p));
    if (p >= 1) activeTweens.delete(t);
  });
  rafId = activeTweens.size > 0 ? window.requestAnimationFrame(loop) : 0;
}

export function runTween(
  from: number,
  to: number,
  duration: number,
  onUpdate: (value: number) => void
): () => void {
  const tween: Tween = { from, to, start: performance.now(), duration, onUpdate };
  activeTweens.add(tween);
  if (!rafId) rafId = window.requestAnimationFrame(loop);
  return () => {
    activeTweens.delete(tween);
  };
}

/* ------------------------------------------------------------------ */
/* Stagger: each element mounted in the same burst starts a bit later. */
/* ------------------------------------------------------------------ */

let staggerCounter = 0;
let staggerResetScheduled = false;

export function nextStaggerIndex(): number {
  const idx = staggerCounter++;
  if (!staggerResetScheduled) {
    staggerResetScheduled = true;
    window.setTimeout(() => {
      staggerCounter = 0;
      staggerResetScheduled = false;
    }, 80);
  }
  return idx;
}

export function staggerDelayMs(index: number, stepMs = 24, maxMs = 1100): number {
  return Math.min(index * stepMs, maxMs);
}

/**
 * Runs `start` once the element is on screen (after `delayMs`).
 * Offscreen elements wait until they are scrolled into view, so only
 * visible parts of the page animate at the same time.
 */
export function whenVisible(
  el: Element | null,
  delayMs: number,
  start: () => void
): () => void {
  if (!el || typeof IntersectionObserver === 'undefined') {
    const id = window.setTimeout(start, delayMs);
    return () => window.clearTimeout(id);
  }
  let timeoutId = 0;
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer.disconnect();
        timeoutId = window.setTimeout(start, delayMs);
      }
    },
    { rootMargin: '60px' }
  );
  observer.observe(el);
  return () => {
    observer.disconnect();
    window.clearTimeout(timeoutId);
  };
}

/* ------------------------------------------------------------------ */
/* <AnimatedNumber/> writes straight to the DOM (no React re-render).  */
/* ------------------------------------------------------------------ */

interface AnimatedNumberProps {
  value: number | null | undefined;
  decimals?: number;
  durationMs?: number;
  integerLocale?: boolean;
  prefix?: string;
  suffix?: string;
}

export function AnimatedNumber({
  value,
  decimals = 2,
  durationMs = 900,
  integerLocale = false,
  prefix = '',
  suffix = '',
}: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const currentRef = useRef(0);
  const startedRef = useRef(false);
  const [order] = useState(() => nextStaggerIndex());

  const valid = typeof value === 'number' && Number.isFinite(value);
  const target = valid ? (value as number) : 0;

  const format = (n: number) =>
    prefix +
    (integerLocale ? Math.round(n).toLocaleString('en-US') : fmtNum(n, decimals)) +
    suffix;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const write = (n: number) => {
      currentRef.current = n;
      const text = format(n);
      if (el.textContent !== text) el.textContent = text;
    };

    if (!valid) {
      el.textContent = '--';
      currentRef.current = 0;
      return;
    }

    if (prefersReducedMotion()) {
      startedRef.current = true;
      write(target);
      return;
    }

    let cancelTween: (() => void) | null = null;
    let cancelWait: (() => void) | null = null;

    if (!startedRef.current) {
      write(0);
      cancelWait = whenVisible(el, staggerDelayMs(order), () => {
        startedRef.current = true;
        cancelTween = runTween(0, target, durationMs, write);
      });
    } else {
      cancelTween = runTween(currentRef.current, target, 450, write);
    }

    return () => {
      cancelWait?.();
      cancelTween?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, target, decimals, integerLocale, prefix, suffix, durationMs]);

  return <span ref={ref}>{valid ? format(0) : '--'}</span>;
}

/* ------------------------------------------------------------------ */
/* Hooks for SVG visuals. Only the component that calls them updates.  */
/* ------------------------------------------------------------------ */

/** 0 -> 1 progress for one SVG component (donut, spline). Starts after delayMs. */
export function useMountProgress(durationMs = 950, delayMs = 0): number {
  const [progress, setProgress] = useState<number>(() =>
    prefersReducedMotion() ? 1 : 0
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setProgress(1);
      return;
    }
    let cancelTween: (() => void) | null = null;
    const timeoutId = window.setTimeout(() => {
      cancelTween = runTween(0, 1, durationMs, setProgress);
    }, delayMs);
    return () => {
      window.clearTimeout(timeoutId);
      cancelTween?.();
    };
  }, [durationMs, delayMs]);

  return progress;
}

/** Smooth value for a single small component (e.g. the arc ticks). */
export function useAnimatedValue(
  target: number | null | undefined,
  durationMs = 900,
  delayMs = 250
): number | null {
  const validTarget =
    typeof target === 'number' && Number.isFinite(target) ? target : null;
  const [display, setDisplay] = useState<number | null>(() => {
    if (validTarget === null) return null;
    return prefersReducedMotion() ? validTarget : 0;
  });
  const currentRef = useRef<number>(display ?? 0);
  const startedRef = useRef(false);

  useEffect(() => {
    if (validTarget === null) {
      setDisplay(null);
      return;
    }
    const apply = (n: number) => {
      currentRef.current = n;
      setDisplay(n);
    };
    if (prefersReducedMotion()) {
      apply(validTarget);
      return;
    }
    let cancelTween: (() => void) | null = null;
    const wait = startedRef.current ? 0 : delayMs;
    const timeoutId = window.setTimeout(() => {
      startedRef.current = true;
      cancelTween = runTween(
        currentRef.current,
        validTarget,
        startedRef.current && wait === 0 ? 450 : durationMs,
        apply
      );
    }, wait);
    return () => {
      window.clearTimeout(timeoutId);
      cancelTween?.();
    };
  }, [validTarget, durationMs, delayMs]);

  return display;
}
