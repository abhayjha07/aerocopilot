"use client";

interface ShinyTextProps {
  text: string;
  className?: string;
}

/**
 * Monochrome metallic shimmer text for deterministic solving states.
 * Respects `prefers-reduced-motion` cleanly via `.aero-shiny-text` in globals.css.
 */
export function ShinyText({ text, className = "" }: ShinyTextProps) {
  return (
    <span className={`aero-shiny-text font-mono font-medium ${className}`}>
      {text}
    </span>
  );
}
