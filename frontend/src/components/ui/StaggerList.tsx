"use client";

import type { CSSProperties, ReactNode } from "react";

interface StaggerListProps {
  children: ReactNode;
  className?: string;
  as?: "div" | "ul";
  ariaLabel?: string;
}

/**
 * Smooth staggered fade/slide-in container for badges, tool-call chips, and matched airfoils.
 */
export function StaggerList({
  children,
  className = "",
  as = "div",
  ariaLabel,
}: StaggerListProps) {
  if (as === "ul") {
    return (
      <ul aria-label={ariaLabel} className={className}>
        {children}
      </ul>
    );
  }
  return (
    <div aria-label={ariaLabel} className={className}>
      {children}
    </div>
  );
}

interface StaggerItemProps {
  index: number;
  children: ReactNode;
  className?: string;
  as?: "div" | "li";
}

export function StaggerItem({
  index,
  children,
  className = "",
  as = "div",
}: StaggerItemProps) {
  const style = { "--stagger-index": index } as CSSProperties;
  if (as === "li") {
    return (
      <li style={style} className={`aero-stagger-item ${className}`}>
        {children}
      </li>
    );
  }
  return (
    <div style={style} className={`aero-stagger-item ${className}`}>
      {children}
    </div>
  );
}
