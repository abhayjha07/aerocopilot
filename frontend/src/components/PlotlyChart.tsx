"use client";

import { useEffect, useRef } from "react";
import type { Config, Data, Layout } from "plotly.js";

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  config?: Partial<Config>;
  className?: string;
}

export function PlotlyChart({
  data,
  layout,
  config,
  className = "w-full h-72",
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let isDisposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let plotlyModule: typeof import("plotly.js") | null = null;

    const triggerPlotResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (containerRef.current && !isDisposed && plotlyModule) {
          try {
            plotlyModule.Plots.resize(containerRef.current);
          } catch {
            // Ignore resize errors on teardown
          }
        }
      }, 60);
    };

    const renderPlot = async () => {
      const imported = await import("plotly.js-dist-min");
      const Plotly =
        (imported as unknown as { default?: typeof import("plotly.js") })
          .default ?? (imported as unknown as typeof import("plotly.js"));
      if (isDisposed || !containerRef.current) return;
      plotlyModule = Plotly;

      const mergedLayout: Partial<Layout> = {
        paper_bgcolor: "#09090B",
        plot_bgcolor: "#09090B",
        font: {
          color: "#A1A1AA",
          family: "var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace",
          size: 11,
        },
        margin: { l: 50, r: 18, t: 30, b: 42 },
        hoverlabel: {
          bgcolor: "#141417",
          bordercolor: "#3F3F46",
          font: {
            color: "#FAFAFA",
            family: "var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace",
            size: 11,
          },
        },
        legend: {
          orientation: "h",
          yanchor: "bottom",
          y: 1.02,
          xanchor: "left",
          x: 0,
          bgcolor: "rgba(0,0,0,0)",
          font: { color: "#A1A1AA", size: 10 },
        },
        ...layout,
      };

      const mergedConfig: Partial<Config> = {
        responsive: true,
        displaylogo: false,
        modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
        ...config,
      };

      await Plotly.react(containerRef.current, data, mergedLayout, mergedConfig);

      resizeObserver = new ResizeObserver(triggerPlotResize);
      resizeObserver.observe(containerRef.current);
      window.addEventListener("resize", triggerPlotResize);
    };

    void renderPlot();

    return () => {
      isDisposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", triggerPlotResize);
      if (el && plotlyModule) {
        try {
          (
            plotlyModule as unknown as { purge: (node: HTMLElement) => void }
          ).purge(el);
        } catch {
          // Ignore cleanup errors on fast unmount
        }
      }
    };
  }, [data, layout, config]);

  return <div ref={containerRef} className={className} />;
}
