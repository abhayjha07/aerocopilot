"use client";
import { memo, useEffect, useRef, useState } from "react";
import { Download, Maximize, Minus, Plus, Orbit as Spin } from "lucide-react";
import type { Aircraft3DData } from "@/lib/types";
const cameras: Record<string, number[]> = {
  Isometric: [-0.65, 0.65],
  Front: [0, 0],
  Rear: [Math.PI, 0],
  Top: [0, Math.PI / 2],
  Bottom: [0, -Math.PI / 2],
  Left: [Math.PI / 2, 0],
  Right: [-Math.PI / 2, 0],
};
const modes = ["Surface", "Wireframe", "Solid", "Blueprint", "Transparent"];
type Aircraft = Aircraft3DData;
// Orthographic camera. Both comparison views share the same origin, scale and rotation.
export const Orbit = memo(function Orbit({
  a,
  b,
}: {
  a: Aircraft;
  b?: Aircraft;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState(modes[0]),
    [compare, setCompare] = useState("Split"),
    [spin, setSpin] = useState(false),
    [wide, setWide] = useState(false),
    [focus, setFocus] = useState("");
  const camera = useRef({ az: -0.65, el: 0.65, zoom: 1 }),
    target = useRef<number[] | null>(null);
  const drag = useRef<number[] | null>(null),
    cursor = useRef<number[] | null>(null),
    wake = useRef(() => {});

  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext("2d")!,
      cam = camera.current;
    const pairs = b ? [a, b] : [a];
    const surfaces = pairs.flatMap((d) => d.mesh_3d.surfaces);
    const span = Math.max(...pairs.map((d) => d.sizing.wingspan_m));
    const xs = surfaces.flatMap((s) => s.x),
      center = (Math.min(...xs) + Math.max(...xs)) / 2;
    const size = Math.max(span, Math.max(...xs) - Math.min(...xs));
    const reduced = matchMedia("(prefers-reduced-motion:reduce)");
    let w = 0,
      h = 0,
      id = 0,
      last = 0,
      seen = false;
    function schedule() {
      if (!id) id = requestAnimationFrame(draw);
    }
    wake.current = schedule;
    function draw(now: number) {
      id = 0;
      if (!seen || !w || !h || document.hidden) return;
      const dt = Math.min(50, now - last);
      last = now;
      if (target.current) {
        const [az, el] = target.current,
          k = reduced.matches ? 1 : 1 - Math.exp(-dt / 66);
        const delta = Math.atan2(Math.sin(az - cam.az), Math.cos(az - cam.az));
        cam.az += delta * k;
        cam.el += (el - cam.el) * k;
        if (Math.abs(delta) + Math.abs(cam.el - el) < 0.001) {
          cam.az = az;
          cam.el = el;
          target.current = null;
        } else schedule();
      } else if (spin && !drag.current) {
        cam.az += dt * 0.00026;
        schedule();
      }
      const split = b && compare === "Split",
        stack = split && w < 600;
      const W = split && !stack ? w / 2 : w,
        H = stack ? h / 2 : h;
      const scale = (Math.min(W * 0.81, H * 1.32) / size) * cam.zoom;
      const c = Math.cos(cam.az),
        s = Math.sin(cam.az),
        ce = Math.cos(cam.el),
        se = Math.sin(cam.el);
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, mode === "Blueprint" ? "#0b416d" : "#0b2034");
      bg.addColorStop(1, "#040b14");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.font = "11px monospace";
      let hit = "";
      for (let d = 0; d < pairs.length; d++) {
        if (b && ((compare === "A" && d === 1) || (compare === "B" && d === 0)))
          continue;
        const plane = pairs[d],
          L = split && !stack ? d * W : 0,
          T = stack ? d * H : 0;
        ctx.save();
        ctx.beginPath();
        ctx.rect(L, T, W, H);
        ctx.clip();
        const color = d ? "#ffb25d" : "#56deff";
        function proj(x: number, y: number, z: number) {
          x -= center;
          const depth = x * c - y * s;
          return [
            L + W / 2 + (x * s + y * c) * scale,
            T + H * 0.52 - (depth * se + z * ce) * scale,
            depth * ce - z * se,
          ];
        }
        if (!d || split) {
          ctx.lineWidth = 0.7;
          ctx.strokeStyle = "#559bd334";
          for (let i = -12; i <= 12; i++) {
            const q = (i * size) / 10;
            for (const v of [0, 1]) {
              const p = [-size * 1.2, size * 1.2].map((u) =>
                proj(center + (v ? u : q), v ? q : u, -size * 0.11),
              );
              ctx.beginPath();
              ctx.moveTo(p[0][0], p[0][1]);
              ctx.lineTo(p[1][0], p[1][1]);
              ctx.stroke();
            }
          }
        }
        const faces: {
          depth: number;
          path: Path2D;
          name: string;
          shade: number;
        }[] = [];
        for (const surf of plane.mesh_3d.surfaces) {
          const points = surf.x.map((x, i) => proj(x, surf.y[i], surf.z[i]));
          surf.i.forEach((idx, i) => {
            const [p, q, r] = [
              points[idx],
              points[surf.j[i]],
              points[surf.k[i]],
            ];
            const path = new Path2D();
            path.moveTo(p[0], p[1]);
            path.lineTo(q[0], q[1]);
            path.lineTo(r[0], r[1]);
            path.closePath();
            const u = q.map((v, j) => (v - p[j]) / (j === 2 ? 1 : scale)),
              v = r.map((v, j) => (v - p[j]) / (j === 2 ? 1 : scale));
            const nx = u[1] * v[2] - u[2] * v[1],
              ny = u[2] * v[0] - u[0] * v[2],
              nz = u[0] * v[1] - u[1] * v[0];
            const shade = Math.abs(
              (-0.35 * nx - 0.72 * ny + 0.55 * nz) /
                (Math.hypot(nx, ny, nz) || 1),
            );
            faces.push({
              path,
              name: surf.name,
              depth: p[2] + q[2] + r[2],
              shade,
            });
          });
        }
        faces.sort((x, y) => y.depth - x.depth);
        const pointer = cursor.current;
        if (
          pointer &&
          !drag.current &&
          pointer[0] >= L &&
          pointer[0] < L + W &&
          pointer[1] >= T &&
          pointer[1] < T + H
        ) {
          const ratio = el.width / w;
          for (const f of faces)
            if (
              ctx.isPointInPath(f.path, pointer[0] * ratio, pointer[1] * ratio)
            )
              hit = f.name;
        }
        for (const f of faces) {
          const active = (hit || focus) === f.name;
          const wire =
            mode === "Wireframe" ||
            mode === "Blueprint" ||
            (compare === "Overlay" && d === 1);
          const paint = active
            ? "#fff2ac"
            : "hsl(" + (d ? 31 : 197) + " 66% " + (38 + f.shade * 45) + "%)";
          ctx.globalAlpha =
            focus && !active ? 0.14 : mode === "Transparent" ? 0.32 : 1;
          if (!wire) {
            ctx.fillStyle = paint;
            ctx.fill(f.path);
          }
          ctx.strokeStyle = active
            ? "#fff4bc"
            : wire
              ? color
              : mode === "Solid"
                ? paint
                : "#06274291";
          ctx.lineWidth = active ? 1.2 : wire ? 0.85 : 0.62;
          ctx.stroke(f.path);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.fillText(
          (b ? (d ? "B  " : "A  ") : "") +
            plane.airfoil_selected.toUpperCase() +
            "  /  " +
            plane.sizing.wingspan_cm.toFixed(1) +
            " cm",
          L + 14,
          T + 21 + (d && compare === "Overlay" ? 18 : 0),
        );
        ctx.restore();
      }

      const origin = [w - 46, h - 42];
      for (const [i, [x, y]] of [
        [s, -c * se],
        [c, s * se],
        [0, -ce],
      ].entries()) {
        ctx.strokeStyle = ctx.fillStyle = ["#ff9776", "#75edd1", "#78bfff"][i];
        ctx.beginPath();
        ctx.moveTo(origin[0], origin[1]);
        ctx.lineTo(origin[0] + x * 23, origin[1] + y * 23);
        ctx.stroke();
        ctx.fillText("XYZ"[i], origin[0] + x * 30, origin[1] + y * 30);
      }
      ctx.fillStyle = "#c5e8ff";
      ctx.fillText(hit || focus || "Drag to orbit", 12, h - 15);
    }
    const ro = new ResizeObserver(() => {
      w = el.clientWidth;
      h = el.clientHeight;
      const d = Math.min(2, devicePixelRatio);
      el.width = w * d;
      el.height = h * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      schedule();
    });
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      schedule();
    });
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWide(false);
    };
    io.observe(el);
    ro.observe(el);
    document.addEventListener("visibilitychange", schedule);
    document.addEventListener("keydown", esc);
    return () => {
      cancelAnimationFrame(id);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      document.removeEventListener("keydown", esc);
    };
  }, [a, b, mode, compare, spin, focus]);
  function zoom(f: number) {
    camera.current.zoom = Math.min(5, Math.max(0.4, camera.current.zoom * f));
    wake.current();
  }
  return (
    <div className={"instrument " + (wide ? "enlarged" : "")}>
      <div className="rail">
        {b &&
          ["Split", "Overlay", "A", "B"].map((t) => (
            <button
              key={t}
              aria-pressed={compare === t}
              onClick={() => setCompare(t)}
            >
              {t}
            </button>
          ))}
        <select
          aria-label="Surface mode"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          {modes.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Highlight component"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
        >
          <option value="">All surfaces</option>
          {a.mesh_3d.surfaces.map((s) => (
            <option key={s.name}>{s.name}</option>
          ))}
        </select>
        <span className="push" />
        <button
          title="Turntable"
          aria-pressed={spin}
          onClick={() => setSpin(!spin)}
        >
          <Spin size={16} />
        </button>
        <button title="Zoom aircraft out" onClick={() => zoom(0.8)}>
          <Minus size={16} />
        </button>
        <button title="Zoom aircraft in" onClick={() => zoom(1.25)}>
          <Plus size={16} />
        </button>
        <button title="Fullscreen aircraft" onClick={() => setWide(!wide)}>
          <Maximize size={15} />
        </button>
        <button
          title="Save aircraft PNG"
          onClick={() => {
            const link = document.createElement("a");
            link.href = canvas.current!.toDataURL();
            link.download = "aircraft.png";
            link.click();
          }}
        >
          <Download size={15} />
        </button>
      </div>
      <canvas
        className={"orbit " + (b ? "pair" : "")}
        ref={canvas}
        aria-label="Aircraft surface mesh"
        onPointerDown={(e) => {
          setSpin(false);
          target.current = null;
          drag.current = [
            e.clientX,
            e.clientY,
            camera.current.az,
            camera.current.el,
          ];
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={() => (drag.current = null)}
        onPointerLeave={() => {
          cursor.current = null;
          wake.current();
        }}
        onPointerMove={(e) => {
          cursor.current = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
          const d = drag.current;
          if (d) {
            camera.current.az = d[2] + (e.clientX - d[0]) * 0.009;
            camera.current.el = Math.max(
              -Math.PI / 2,
              Math.min(Math.PI / 2, d[3] + (e.clientY - d[1]) * 0.009),
            );
          }
          wake.current();
        }}
      />
      <div className="rail">
        {Object.entries(cameras).map(([name, v]) => (
          <button
            key={name}
            onClick={() => {
              setSpin(false);
              camera.current.zoom = 1;
              target.current = v;
              wake.current();
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="caption">
        Solved lifting surfaces · orthographic projection ·{" "}
        {b ? "shared scale and camera" : "hover to identify a component"}
      </div>
    </div>
  );
});
