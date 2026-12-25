"use client";
import { useEffect, useRef, useState } from "react";
import {
  Download,
  Grid2x2,
  Maximize,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Wind,
} from "lucide-react";
import type { AirfoilDetail } from "@/lib/types";

// Vertical intersections with the supplied piecewise-linear section, in chord units.
function slice(points: number[][], x: number) {
  let low = Infinity,
    high = -Infinity;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points[i - 1],
      [c, d] = points[i];
    if (a === c || x < Math.min(a, c) || x > Math.max(a, c)) continue;
    const y = b + ((d - b) * (x - a)) / (c - a);
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  return high > low ? { low, high } : null;
}
export function Tunnel({
  profiles,
  colors,
}: {
  profiles: AirfoilDetail[];
  colors: string[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hidden, setHidden] = useState<string[]>([]),
    [grid, setGrid] = useState(true),
    [flow, setFlow] = useState(true),
    [guide, setGuide] = useState(true),
    [paused, setPaused] = useState(false);
  const [angle, setAngle] = useState(0),
    [speed, setSpeed] = useState(1),
    [density, setDensity] = useState(18),
    [zoom, setZoom] = useState(1);
  const drag = useRef<number[] | null>(null),
    offset = useRef([0, 0]),
    cursor = useRef<number[] | null>(null),
    phase = useRef(0),
    refresh = useRef(() => {});
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    const el = canvas.current!,
      c = el.getContext("2d")!;
    const enabled = profiles
      .map((p, i) => ({ ...p, color: colors[i % colors.length] }))
      .filter((p) => !hidden.includes(p.name) && p.coordinates.length > 2);
    const first = enabled[0],
      rad = (angle * Math.PI) / 180,
      cos = Math.cos(rad),
      sin = Math.sin(rad);
    const rotate = ([x, y]: number[]) => [
      0.25 + (x - 0.25) * cos + y * sin,
      (x - 0.25) * sin - y * cos,
    ];
    const rotated = enabled.map((p) => p.coordinates.map(rotate));
    const camber: number[][] = [];
    if (first)
      for (let i = 1; i < 200; i++) {
        const x = i / 200,
          s = slice(first.coordinates, x);
        if (s) camber.push(rotate([x, (s.high + s.low) / 2]));
      }
    // Illustrative paths wrap the visible envelope. No velocity or pressure is inferred.
    const bounds = Array.from({ length: 181 }, (_, i) => {
      const x = i / 120 - 0.25,
        sections = rotated.map((p) => slice(p, x)).filter((s) => s !== null);
      return sections.length
        ? [
            Math.min(...sections.map((s) => s.low)),
            Math.max(...sections.map((s) => s.high)),
          ]
        : [0, 0];
    });
    // Each streamline on a side shares the same smoothed envelope.
    const envelopes = [-1, 1].map((sign, side) =>
      bounds.map((_, i) => {
        let edge = 0;
        for (let j = 0; j < bounds.length; j++)
          edge = Math.max(
            edge,
            sign * bounds[j][side] * Math.exp(-Math.pow((i - j) / 21, 2)),
          );
        return edge;
      }),
    );
    const paths = Array.from({ length: density * 2 }, (_, k) => {
      const sign = k % 2 ? 1 : -1,
        gap = (1 + Math.floor(k / 2)) * 0.017;
      return envelopes[k % 2].map((edge, i) => [
        i / 120 - 0.25,
        sign * (edge + gap),
      ]);
    });
    let id = 0,
      visible = false,
      last = 0,
      width = 0,
      height = 0;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const key = enabled.map((p) => p.name).join("|");
    const start = el.dataset.shown === key ? 0 : performance.now();
    el.dataset.shown = key;
    function draw(now: number) {
      id = 0;
      if (!width || !height || !visible || document.hidden) return;
      const playing = flow && !paused && !reduce.matches && !!first;
      if (playing) phase.current += Math.min(now - last, 50) * speed * 0.00015;
      last = now;
      const size = Math.min(width * 0.78, height * 2.75) * zoom,
        ox = width / 2 - size * 0.5 + offset.current[0],
        oy = height * 0.54 - size * sin * 0.25 + offset.current[1];
      const X = (x: number) => ox + x * size,
        Y = (y: number) => oy + y * size;
      function line(pts: number[][], stroke: string, lw = 1, fill?: string) {
        c.beginPath();
        pts.forEach(([x, y], i) =>
          i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)),
        );
        if (fill) {
          c.fillStyle = fill;
          c.fill();
        }
        c.strokeStyle = stroke;
        c.lineWidth = lw;
        c.stroke();
      }
      function label(text: string, x: number, y: number, color = "#a7c7da") {
        c.fillStyle = color;
        c.font = "11px ui-monospace, monospace";
        c.fillText(text, x, y);
      }
      const bg = c.createRadialGradient(
        width * 0.42,
        height * 0.46,
        0,
        width * 0.42,
        height * 0.46,
        width * 0.72,
      );
      bg.addColorStop(0, "#353060");
      bg.addColorStop(1, "#111124");
      c.fillStyle = bg;
      c.fillRect(0, 0, width, height);
      if (grid) {
        const step = size / 10;
        c.fillStyle = "#92cfff13";
        for (let x = ox % step; x < width; x += step)
          c.fillRect(x, 0, 1, height);
        for (let y = oy % step; y < height; y += step)
          c.fillRect(0, y, width, 1);
      }
      if (!first) {
        label("Enable a profile above", 18, 48);
        return;
      }
      if (flow)
        paths.forEach((path, k) => {
          line(path, "#b9a4ff35", 0.8);
          for (let n = 0; n < 3; n++) {
            const pos = ((phase.current + k * 0.618 + n / 3) % 1) * 180;
            const point = (i: number) => {
              const j = Math.floor(i),
                t = i - j;
              return [
                i / 120 - 0.25,
                path[j][1] * (1 - t) + path[j + 1][1] * t,
              ];
            };
            const [x, y] = point(pos);
            c.beginPath();
            c.moveTo(X(x), Y(y));
            for (let j = 1; j <= 7 && j < pos; j++) {
              const [a, b] = point(pos - j);
              c.lineTo(X(a), Y(b));
            }
            const g = c.createLinearGradient(X(x) - size * 0.06, 0, X(x), 0);
            g.addColorStop(0, "#14c5ff00");
            g.addColorStop(
              1,
              ["#ffe6b0", "#afa1ff", "#89f3ef", "#ff99bb"][k % 4],
            );
            c.strokeStyle = g;
            c.lineWidth = k % 4 ? 1.1 : 1.65;
            c.stroke();
          }
        });
      const reveal =
        reduce.matches || !start ? 1 : Math.min(1, (now - start) / 460);
      rotated.forEach((p, i) => {
        const color = enabled[i].color;
        line(p, color + "36", 6, color + "12");
        if (reveal < 1) c.setLineDash([size * 2.4 * reveal, 1e6]);
        line(p, color, 2.1);
        c.setLineDash([]);
      });
      if (guide) {
        c.setLineDash([5, 5]);
        line([rotate([0, 0]), rotate([1, 0])], "#ffffffa0");
        line(camber, "#bde894");
        c.setLineDash([]);
        for (const x of [0, 1]) {
          const [a, b] = rotate([x, 0]);
          c.fillStyle = "#fff";
          c.beginPath();
          c.arc(X(a), Y(b), 3, 0, Math.PI * 2);
          c.fill();
          label(x ? "TE" : "LE", X(a) - 7, Y(b) + 21);
        }
        const u = cursor.current;
        const x = u
          ? 0.25 +
            ((u[0] - ox) / size - 0.25) * cos +
            ((u[1] - oy) / size) * sin
          : 0.35;
        const s = slice(first.coordinates, x);
        if (s) {
          const a = rotate([x, s.high]),
            b = rotate([x, s.low]);
          line([a, b], "#fff", 1.3);
          for (const p of [a, b]) {
            c.fillStyle = "white";
            c.fillRect(X(p[0]) - 2, Y(p[1]) - 2, 4, 4);
          }
          label(
            "x/c " +
              x.toFixed(3) +
              "   t/c " +
              (s.high - s.low).toFixed(4) +
              "   y/c " +
              s.high.toFixed(3) +
              " / " +
              s.low.toFixed(3),
            12,
            height - 12,
            "#d3f3ff",
          );
        }
      }
      label(
        first.name.toUpperCase() +
          "  /  α " +
          angle.toFixed(1) +
          "°   ×" +
          zoom.toFixed(1),
        12,
        20,
      );
      if (flow)
        label(
          "Illustrative airflow visualization",
          width < 450 ? 12 : width - 244,
          width < 450 ? 38 : 20,
        );
      if (playing || reveal < 1) schedule();
    }
    function schedule() {
      if (!id) id = requestAnimationFrame(draw);
    }
    refresh.current = schedule;
    const ro = new ResizeObserver(() => {
      width = el.clientWidth;
      height = el.clientHeight;
      const d = Math.min(2, devicePixelRatio);
      el.width = width * d;
      el.height = height * d;
      c.setTransform(d, 0, 0, d, 0, 0);
      schedule();
    });
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    io.observe(el);
    ro.observe(el);
    document.addEventListener("visibilitychange", schedule);
    reduce.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(id);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      reduce.removeEventListener("change", schedule);
    };
  }, [
    profiles,
    colors,
    hidden,
    grid,
    flow,
    guide,
    paused,
    angle,
    speed,
    density,
    zoom,
  ]);
  function reset() {
    offset.current = [0, 0];
    setZoom(1);
    setAngle(0);
    refresh.current();
  }
  return (
    <div className={"instrument tunnel " + (expanded ? "enlarged" : "")}>
      <div className="rail">
        {profiles.map((p, i) => (
          <button
            key={p.name}
            style={{ color: colors[i % colors.length] }}
            aria-pressed={!hidden.includes(p.name)}
            onClick={() =>
              setHidden(
                hidden.includes(p.name)
                  ? hidden.filter((n) => n !== p.name)
                  : [...hidden, p.name],
              )
            }
          >
            ● {p.name.toUpperCase()}
          </button>
        ))}
        <span className="push" />
        {[
          ["Airflow", Wind, () => setFlow(!flow), flow],
          ["Grid", Grid2x2, () => setGrid(!grid), grid],
          ["Chord, camber and thickness", Ruler, () => setGuide(!guide), guide],
          ["Zoom out", Minus, () => setZoom(Math.max(0.6, zoom - 0.2))],
          ["Zoom in", Plus, () => setZoom(Math.min(4, zoom + 0.2))],
          ["Reset view", RotateCcw, reset],
          ["Fullscreen", Maximize, () => setExpanded(!expanded), expanded],
          [
            "Save PNG",
            Download,
            () => {
              const a = document.createElement("a");
              a.href = canvas.current!.toDataURL();
              a.download = "section.png";
              a.click();
            },
          ],
        ].map((item) => {
          const [name, Icon, act, pressed] = item as [
            string,
            typeof Wind,
            () => void,
            boolean?,
          ];
          return (
            <button
              key={name}
              title={name}
              aria-label={name}
              aria-pressed={pressed}
              onClick={act}
            >
              <Icon size={15} />
            </button>
          );
        })}
      </div>
      <canvas
        aria-label="Airfoil sections. Drag to pan, move to inspect thickness."
        ref={canvas}
        onDoubleClick={reset}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = [
            e.clientX - offset.current[0],
            e.clientY - offset.current[1],
          ];
        }}
        onLostPointerCapture={() => (drag.current = null)}
        onPointerLeave={() => {
          cursor.current = null;
          refresh.current();
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) offset.current = [e.clientX - d[0], e.clientY - d[1]];
          cursor.current = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
          refresh.current();
        }}
      />
      <div className="rail controls">
        <label>
          α {angle}°
          <input
            type="range"
            aria-label="Angle of attack"
            min="-5"
            max="16"
            step=".5"
            value={angle}
            onChange={(e) => setAngle(+e.target.value)}
          />
        </label>
        {flow && (
          <>
            <label>
              Speed {speed}×
              <input
                type="range"
                min=".25"
                max="3"
                step=".25"
                value={speed}
                onChange={(e) => setSpeed(+e.target.value)}
              />
            </label>
            <label>
              Density
              <input
                type="range"
                min="4"
                max="30"
                value={density}
                onChange={(e) => setDensity(+e.target.value)}
              />
            </label>
            <button
              aria-label={paused ? "Resume" : "Pause"}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
          </>
        )}
      </div>
      <div className="caption">
        {flow && "Illustrative airflow visualization · "}α rotates the view
        only. {guide && "Dashed chord / green mean line · drag to pan"}
      </div>
    </div>
  );
}
