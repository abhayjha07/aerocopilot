"use client";

import { useEffect, useRef, useState } from "react";

interface CountUpProps {
  to: number;
  decimals?: number;
  durationMs?: number;
  separator?: boolean;
  prefix?: string;
  suffix?: string;
  className?: string;
}

/**
 * Smooth requestAnimationFrame numerical telemetry ticker.
 * Formats output with JetBrains Mono & tabular-nums so decimal columns stay locked.
 */
export function CountUp({
  to,
  decimals = 0,
  durationMs = 520,
  separator = true,
  prefix = "",
  suffix = "",
  className = "",
}: CountUpProps) {
  const safeTarget = Number.isFinite(to) ? to : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const previousRef = useRef<number>(safeTarget);
  const firstMountRef = useRef<boolean>(true);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      previousRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const from = firstMountRef.current ? 0 : previousRef.current;
    firstMountRef.current = false;

    if (Math.abs(safeTarget - from) < 1e-9) {
      setDisplayValue(safeTarget);
      previousRef.current = safeTarget;
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Cubic ease-out for brisk initial velocity and clean lock-in
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = from + (safeTarget - from) * eased;
      setDisplayValue(current);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        previousRef.current = safeTarget;
        setDisplayValue(safeTarget);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      previousRef.current = safeTarget;
    };
  }, [safeTarget, durationMs]);

  const formatted = separator
    ? displayValue.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : displayValue.toFixed(decimals);

  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
