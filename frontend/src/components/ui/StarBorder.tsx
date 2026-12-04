"use client";

import type { ReactNode } from "react";

interface StarBorderProps {
  children: ReactNode;
  active?: boolean;
  tone?: "cyan" | "amber";
  className?: string;
}

/**
 * Neutral inline container preserving legacy wrapper ergonomics without colored glow beams.
 */
export function StarBorder({ children, className = "" }: StarBorderProps) {
  return <div className={`inline-flex shrink-0 ${className}`}>{children}</div>;
}
