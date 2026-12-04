"use client";

import { useEffect, useState } from "react";

const SCRAMBLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/+-";

interface DecryptedTextProps {
  text: string;
  triggerKey?: string | number;
  durationMs?: number;
  className?: string;
}

/**
 * Alphanumeric avionics scramble-to-lock animation.
 * Keeps readable plain text in `.sr-only` so assistive tech never hears intermediate glyphs.
 */
export function DecryptedText({
  text,
  triggerKey,
  durationMs = 420,
  className = "",
}: DecryptedTextProps) {
  const [rendered, setRendered] = useState(text);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced || text.length === 0) {
      setRendered(text);
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const progress = Math.min((now - start) / durationMs, 1);
      const lockedCount = Math.floor(progress * text.length);

      let next = "";
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (i < lockedCount || ch === " " || ch === "-" || ch === "_") {
          next += ch;
        } else {
          const randIdx = Math.floor(Math.random() * SCRAMBLE_CHARS.length);
          next += SCRAMBLE_CHARS[randIdx];
        }
      }
      setRendered(next);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setRendered(text);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [text, triggerKey, durationMs]);

  return (
    <span className={`inline-block ${className}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">{rendered}</span>
    </span>
  );
}
