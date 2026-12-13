"use client";
import { memo, useEffect, useRef, useState } from "react";
import type { Config, Data, Layout, PlotlyHTMLElement } from "plotly.js";
import { Download, Maximize, RotateCcw } from "lucide-react";
type Lib = typeof import("plotly.js") & {
  Fx: {
    hover: (
      el: HTMLElement,
      points: { curveNumber: number; pointNumber: number }[],
    ) => void;
    unhover: (el: HTMLElement) => void;
  };
};
type Props = {
  data: Data[];
  layout: Partial<Layout>;
  config?: Partial<Config>;
  className?: string;
  linked?: boolean;
};
const axes = {
  showspikes: true,
  spikemode: "across" as const,
  spikethickness: 1,
  spikecolor: "#74e3ff",
  spikedash: "dot" as const,
};
function Plot({
  data,
  layout,
  config,
  className = "w-full h-72",
  linked,
}: Props) {
  const ref = useRef<HTMLDivElement>(null),
    lib = useRef<Lib | null>(null);
  const [wide, setWide] = useState(false),
    [error, setError] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    let dead = false,
      observer: ResizeObserver | undefined,
      frame = 0;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWide(false);
    };
    const sync = (e: Event) => {
      const { source, curve, index } = (e as CustomEvent).detail;
      if (source === el || !lib.current) return;
      if (index === undefined) lib.current.Fx.unhover(el);
      else
        lib.current.Fx.hover(el, [{ curveNumber: curve, pointNumber: index }]);
    };
    async function render() {
      const imp = await import("plotly.js-dist-min");
      const P = (imp.default ?? imp) as unknown as Lib;
      if (dead) return;
      lib.current = P;
      const fig = (await P.react(
        el,
        data,
        {
          paper_bgcolor: "rgba(0,0,0,0)",
          plot_bgcolor: "#091624",
          font: { family: "monospace", size: 11, color: "#a7bfd6" },
          margin: { l: 52, r: 18, t: 38, b: 44 },
          hoverlabel: {
            bgcolor: "#10283d",
            font: { color: "#edfbff" },
            namelength: -1,
          },
          legend: {
            orientation: "h",
            yanchor: "bottom",
            y: 1.02,
            font: { size: 10 },
          },
          ...layout,
          ...(!layout.scene
            ? {
                xaxis: { ...axes, ...layout.xaxis },
                yaxis: { ...axes, ...layout.yaxis },
              }
            : {}),
        },
        {
          responsive: true,
          displaylogo: false,
          modeBarButtonsToRemove: ["lasso2d", "select2d"],
          ...config,
        },
      )) as PlotlyHTMLElement;
      if (dead) return;
      if (linked) {
        const fire = (curve?: number, index?: number) =>
          window.dispatchEvent(
            new CustomEvent("polar-point", {
              detail: { source: el, curve, index },
            }),
          );
        fig.on("plotly_hover", (e) => {
          const p = e.points[0];
          if (p && e.event) fire(p.curveNumber, p.pointNumber);
        });
        fig.on("plotly_unhover", (e) => {
          if (e?.event) fire();
        });
        window.addEventListener("polar-point", sync);
      }
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (!dead && el.clientWidth) void P.Plots.resize(el);
        });
      });
      observer.observe(el);
    }
    setError(false);
    void render().catch(() => {
      if (!dead) setError(true);
    });
    window.addEventListener("keydown", close);
    return () => {
      dead = true;
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", close);
      window.removeEventListener("polar-point", sync);
      lib.current?.purge(el);
      lib.current = null;
    };
  }, [data, layout, config, linked]);
  return (
    <div className={"chart-shell " + (wide ? "enlarged" : "")}>
      <div className="chart-tools rail">
        <button
          title="Download plotted data (JSON)"
          onClick={() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(
              new Blob([JSON.stringify({ traces: data, axes: layout })], {
                type: "application/json",
              }),
            );
            a.download = "analysis.json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          }}
        >
          JSON
        </button>
        <button
          title="Download chart PNG"
          onClick={() => {
            if (ref.current)
              void lib.current?.downloadImage(ref.current, {
                format: "png",
                filename: "aerocopilot",
                scale: 2,
              });
          }}
        >
          <Download size={14} />
        </button>
        <button
          title="Reset chart"
          onClick={() => {
            if (ref.current)
              void lib.current?.relayout(
                ref.current,
                layout.scene
                  ? ({ "scene.camera": layout.scene.camera } as Partial<Layout>)
                  : ({
                      "xaxis.autorange": true,
                      "yaxis.autorange": true,
                    } as Partial<Layout>),
              );
          }}
        >
          <RotateCcw size={14} />
        </button>
        <button
          title="Fullscreen chart"
          aria-pressed={wide}
          onClick={() => setWide(!wide)}
        >
          <Maximize size={14} />
        </button>
      </div>
      {error && (
        <div role="alert">
          Chart unavailable. Download the data to inspect this result.
        </div>
      )}
      <div ref={ref} className={className} />
    </div>
  );
}
export const PlotlyChart = memo(
  Plot,
  (a, b) =>
    a.data === b.data &&
    a.linked === b.linked &&
    a.className === b.className &&
    JSON.stringify(a.layout) === JSON.stringify(b.layout) &&
    JSON.stringify(a.config) === JSON.stringify(b.config),
);
