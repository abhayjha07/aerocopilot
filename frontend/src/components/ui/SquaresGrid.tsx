"use client";

import { useEffect, useRef } from "react";

interface SquaresGridProps {
  squareSize?: number;
  borderColor?: string;
  hoverFillColor?: string;
  className?: string;
}

/**
 * Lightweight HTML5 2D Canvas CAD drafting grid background.
 * Redraws only on container resize or active hover-cell changes, keeping WebGL 60fps smooth.
 */
export function SquaresGrid({
  squareSize = 36,
  borderColor = "#1C1C21",
  hoverFillColor = "#27272A33",
  className = "",
}: SquaresGridProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const host = canvas.parentElement;
    if (!host) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let hoveredCell: { col: number; row: number } | null = null;
    let rafId: number | null = null;

    const draw = () => {
      rafId = null;
      if (width <= 0 || height <= 0) return;
      ctx.clearRect(0, 0, width, height);

      if (hoveredCell) {
        const hx = hoveredCell.col * squareSize;
        const hy = hoveredCell.row * squareSize;
        ctx.fillStyle = hoverFillColor;
        ctx.fillRect(hx, hy, squareSize, squareSize);
      }

      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.beginPath();

      for (let x = 0; x <= width; x += squareSize) {
        const px = x + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
      }
      for (let y = 0; y <= height; y += squareSize) {
        const py = y + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(width, py);
      }
      ctx.stroke();

      if (hoveredCell) {
        const cx = hoveredCell.col * squareSize;
        const cy = hoveredCell.row * squareSize;
        ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
        ctx.strokeRect(cx + 0.5, cy + 0.5, squareSize - 1, squareSize - 1);
      }
    };

    const scheduleDraw = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(0, Math.floor(rect.width));
      height = Math.max(0, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      scheduleDraw();
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const relY = e.clientY - rect.top;
      if (relX < 0 || relY < 0 || relX > rect.width || relY > rect.height) {
        if (hoveredCell !== null) {
          hoveredCell = null;
          scheduleDraw();
        }
        return;
      }
      const col = Math.floor(relX / squareSize);
      const row = Math.floor(relY / squareSize);
      if (hoveredCell?.col === col && hoveredCell?.row === row) return;
      hoveredCell = { col, row };
      scheduleDraw();
    };

    const onPointerLeave = () => {
      if (hoveredCell !== null) {
        hoveredCell = null;
        scheduleDraw();
      }
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    host.addEventListener("pointermove", onPointerMove, { passive: true });
    host.addEventListener("pointerleave", onPointerLeave, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [squareSize, borderColor, hoverFillColor]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-0 h-full w-full ${className}`}
    />
  );
}
