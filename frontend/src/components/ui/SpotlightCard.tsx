"use client";

import type { ReactNode } from "react";

interface SpotlightCardProps {
  children: ReactNode;
  className?: string;
  tone?: "cyan" | "emerald" | "amber" | "red" | "neutral";
}

/**
 * Razor-sharp matte zinc telemetry card with 1px hairline border.
 * Keeps chrome monochrome; accepts optional tone prop cleanly for backward compatibility.
 */
export function SpotlightCard({
  children,
  className = "",
}: SpotlightCardProps) {
  return (
    <div
      className={`rounded-md border border-[#222226] bg-[#09090B] p-3.5 transition-colors hover:border-[#32323A] ${className}`}
    >
      {children}
    </div>
  );
}
