"use client";

import { useId, useMemo } from "react";
import type { Data } from "plotly.js";
import {
  AlertCircle,
  ArrowRightLeft,
  GitCompareArrows,
  Play,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { Orbit } from "./Orbit";
import { PlotlyChart } from "./PlotlyChart";
import type {
  Aircraft3DData,
  AirfoilSummary,
  RunwaySurface,
  Synthesize3DInput,
  TradeStudyResponse,
} from "@/lib/types";

export interface VariantBFormState {
  label: string;
  missionType: string;
  mtowKg: string;
  maxSpanCm: string;
  cruiseMs: string;
  stallMs: string;
  taperRatio: string;
  dihedralDeg: string;
  altitudeM: string;
  batteryCells: string;
  batteryMah: string;
  propEfficiency: string;
  runwaySurface: RunwaySurface;
  airfoilOverride: string;
}

interface TradeStudyPanelProps {
  baselineLabel: string;
  baselineInput: Synthesize3DInput | null;
  baselineData: Aircraft3DData | null;
  tradeResult: TradeStudyResponse | null;
  airfoilsCatalog: AirfoilSummary[];
  variantB: VariantBFormState;
  isRunning: boolean;
  errorMsg: string | null;
  onChangeVariantB: (patch: Partial<VariantBFormState>) => void;
  onRunTradeStudy: () => void;
  onClose: () => void;
}

type DeltaSentiment = "good" | "bad" | "neutral";

function percent(a?: number, b?: number) {
  if (a == null || b == null) return null;
  if (a === 0) return "—";
  const delta = ((b - a) / Math.abs(a)) * 100;
  return Number.isFinite(delta) ? formatSigned(delta, 1, "%") : "—";
}
interface MetricRowConfig {
  relative: string | null;
  id: string;
  label: string;
  valA: string;
  valB: string;
  deltaStr: string;
  sentiment: DeltaSentiment;
}

function badgeClassesForSentiment(sentiment: DeltaSentiment): string {
  if (sentiment === "good") {
    return "border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]";
  }
  if (sentiment === "bad") {
    return "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]";
  }
  return "border border-line bg-elevated text-secondary";
}

function formatSigned(val: number, decimals: number, unit = ""): string {
  const prefix = val > 0 ? "+" : "";
  return `${prefix}${val.toFixed(decimals)}${unit}`;
}

export function TradeStudyPanel({
  baselineLabel,
  baselineInput,
  baselineData,
  tradeResult,
  airfoilsCatalog,
  variantB,
  isRunning,
  errorMsg,
  onChangeVariantB,
  onRunTradeStudy,
  onClose,
}: TradeStudyPanelProps) {
  const datalistId = useId();
  const headingId = useId();

  const resolvedA = tradeResult?.config_a ?? baselineData;
  const resolvedB = tradeResult?.config_b ?? null;
  const deltas = tradeResult?.deltas ?? null;
  const labelA = tradeResult?.label_a ?? baselineLabel;
  const labelB = tradeResult?.label_b ?? (variantB.label || "Variant B");

  const airfoilOptions = useMemo(() => {
    const quick = [
      "goe506",
      "e423",
      "s1223",
      "s3021",
      "naca2412",
      "naca4412",
      "naca0015",
    ];
    const seen = new Set<string>(quick);
    const ordered = [...quick];
    for (const af of airfoilsCatalog.slice(0, 300)) {
      if (!seen.has(af.name)) {
        seen.add(af.name);
        ordered.push(af.name);
      }
    }
    return ordered;
  }, [airfoilsCatalog]);

  const spanwiseOverlayTraces: Data[] = useMemo(() => {
    if (!tradeResult) return [];
    const afA = tradeResult.config_a.airfoil_selected.toUpperCase();
    const afB = tradeResult.config_b.airfoil_selected.toUpperCase();
    return [
      {
        x: tradeResult.config_a.spanwise_distribution.map((s) => s.y_span_m),
        y: tradeResult.config_a.spanwise_distribution.map((s) => s.local_cl),
        type: "scatter",
        mode: "lines+markers",
        name: `${tradeResult.label_a} (${afA})`,
        line: { color: "#51d9fa", width: 2.3 },
        marker: { size: 4.5, color: "#51d9fa" },
      },
      {
        x: tradeResult.config_b.spanwise_distribution.map((s) => s.y_span_m),
        y: tradeResult.config_b.spanwise_distribution.map((s) => s.local_cl),
        type: "scatter",
        mode: "lines+markers",
        name: `${tradeResult.label_b} (${afB})`,
        line: { color: "#F59E0B", width: 2.3, dash: "dash" },
        marker: { size: 5, color: "#F59E0B", symbol: "diamond" },
      },
    ];
  }, [tradeResult]);

  const metricRows: MetricRowConfig[] = useMemo(() => {
    if (!tradeResult || !deltas) return [];
    const a = tradeResult.config_a;
    const b = tradeResult.config_b;
    const envA = a.flight_envelope;
    const envB = b.flight_envelope;

    const higherIsBetter = (d: number, tol = 1e-4): DeltaSentiment =>
      d > tol ? "good" : d < -tol ? "bad" : "neutral";
    const lowerIsBetter = (d: number, tol = 1e-4): DeltaSentiment =>
      d < -tol ? "good" : d > tol ? "bad" : "neutral";

    const unstableMaxB = b.static_margin_thresholds?.unstable_max_pct ?? 5.0;
    const sensitiveMaxB = b.static_margin_thresholds?.sensitive_max_pct ?? 8.0;
    const nominalMaxB = b.static_margin_thresholds?.nominal_max_pct ?? 20.0;
    const sensitiveMaxA =
      a.static_margin_thresholds?.sensitive_max_pct ?? sensitiveMaxB;
    const nominalMaxA =
      a.static_margin_thresholds?.nominal_max_pct ?? nominalMaxB;

    const smB = b.sizing.static_margin_pct;
    const smA = a.sizing.static_margin_pct;
    const smInNominalB = smB >= sensitiveMaxB && smB <= nominalMaxB;
    const smInNominalA = smA >= sensitiveMaxA && smA <= nominalMaxA;
    let smSentiment: DeltaSentiment = "neutral";
    if (smB < unstableMaxB || smB > nominalMaxB) smSentiment = "bad";
    else if (smInNominalB && !smInNominalA) smSentiment = "good";
    else if (Math.abs(deltas.static_margin_delta_pct) >= 0.1 && smInNominalB) {
      smSentiment = deltas.static_margin_delta_pct >= 0 ? "good" : "neutral";
    }

    return [
      {
        id: "ld",
        label: "3D Aerodynamic L/D",
        relative: percent(a.aero_3d.ld_3d, b.aero_3d.ld_3d),
        valA: a.aero_3d.ld_3d.toFixed(2),
        valB: b.aero_3d.ld_3d.toFixed(2),
        deltaStr: formatSigned(deltas.ld_delta, 2),
        sentiment: higherIsBetter(deltas.ld_delta, 0.02),
      },
      {
        id: "cl",
        label: "3D Cruise C_L",
        relative: percent(a.aero_3d.cl_3d, b.aero_3d.cl_3d),
        valA: a.aero_3d.cl_3d.toFixed(3),
        valB: b.aero_3d.cl_3d.toFixed(3),
        deltaStr: formatSigned(deltas.cl_delta, 3),
        sentiment: "neutral",
      },
      {
        id: "cd",
        label: "Total 3D C_D",
        relative: percent(a.aero_3d.cd_total, b.aero_3d.cd_total),
        valA: a.aero_3d.cd_total.toFixed(4),
        valB: b.aero_3d.cd_total.toFixed(4),
        deltaStr: formatSigned(deltas.cd_total_delta, 4),
        sentiment: lowerIsBetter(deltas.cd_total_delta, 0.0002),
      },
      {
        id: "sm",
        label: "Static Margin (% MAC)",
        relative: percent(smA, smB),
        valA: `${smA.toFixed(1)}%`,
        valB: `${smB.toFixed(1)}%`,
        deltaStr: formatSigned(deltas.static_margin_delta_pct, 1, "%"),
        sentiment: smSentiment,
      },
      {
        id: "endurance",
        label: "Cruise Endurance",
        relative: percent(envA?.endurance_min, envB?.endurance_min),
        valA: envA ? `${envA.endurance_min.toFixed(1)} min` : "—",
        valB: envB ? `${envB.endurance_min.toFixed(1)} min` : "—",
        deltaStr: formatSigned(deltas.endurance_delta_min, 1, " min"),
        sentiment: higherIsBetter(deltas.endurance_delta_min, 0.05),
      },
      {
        id: "range",
        label: "Mission Range",
        relative: percent(envA?.range_km, envB?.range_km),
        valA: envA ? `${envA.range_km.toFixed(1)} km` : "—",
        valB: envB ? `${envB.range_km.toFixed(1)} km` : "—",
        deltaStr: formatSigned(deltas.range_delta_km, 1, " km"),
        sentiment: higherIsBetter(deltas.range_delta_km, 0.05),
      },
      {
        id: "roc",
        label: "Climb Rate (ROC)",
        relative: percent(envA?.climb_rate_m_s, envB?.climb_rate_m_s),
        valA: envA ? `${envA.climb_rate_m_s.toFixed(2)} m/s` : "—",
        valB: envB ? `${envB.climb_rate_m_s.toFixed(2)} m/s` : "—",
        deltaStr: formatSigned(deltas.climb_rate_delta_m_s, 2, " m/s"),
        sentiment: higherIsBetter(deltas.climb_rate_delta_m_s, 0.02),
      },
      {
        id: "takeoff",
        label: "Takeoff Roll",
        relative: percent(envA?.takeoff_roll_m, envB?.takeoff_roll_m),
        valA: envA ? `${envA.takeoff_roll_m.toFixed(1)} m` : "—",
        valB: envB ? `${envB.takeoff_roll_m.toFixed(1)} m` : "—",
        deltaStr: formatSigned(deltas.takeoff_roll_delta_m, 1, " m"),
        sentiment: lowerIsBetter(deltas.takeoff_roll_delta_m, 0.1),
      },
      {
        id: "wl",
        label: "Wing Loading (W/S)",
        relative: percent(
          a.sizing.wing_loading_g_dm2,
          b.sizing.wing_loading_g_dm2,
        ),
        valA: `${a.sizing.wing_loading_g_dm2.toFixed(1)} g/dm²`,
        valB: `${b.sizing.wing_loading_g_dm2.toFixed(1)} g/dm²`,
        deltaStr: formatSigned(deltas.wing_loading_delta_g_dm2, 1, " g/dm²"),
        sentiment: "neutral",
      },
    ];
  }, [tradeResult, deltas]);

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-md border border-[#405367] bg-panel p-3.5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <GitCompareArrows
            className="h-4 w-4 text-secondary"
            aria-hidden="true"
          />
          <h3
            id={headingId}
            className="text-xs font-semibold uppercase tracking-wider text-primary"
          >
            Side-by-Side Mission Trade Study ({labelA} vs {labelB})
          </h3>
          {resolvedA && (
            <span className="telemetry-num rounded-[4px] border border-line bg-elevated px-2 py-0.5 text-[10px] text-primary">
              A: {resolvedA.airfoil_selected.toUpperCase()} ·{" "}
              {resolvedA.inputs.mtow_kg}kg ·{" "}
              {resolvedA.sizing.wingspan_cm.toFixed(0)}cm
            </span>
          )}
          {resolvedB && (
            <span className="telemetry-num rounded-[4px] border border-line bg-elevated px-2 py-0.5 text-[10px] text-[#F59E0B]">
              B: {resolvedB.airfoil_selected.toUpperCase()} ·{" "}
              {resolvedB.inputs.mtow_kg}kg ·{" "}
              {resolvedB.sizing.wingspan_cm.toFixed(0)}cm
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Collapse Trade Study panel"
          aria-label="Close Trade Study panel"
          className="rounded-[4px] border border-line bg-elevated p-1 text-muted transition hover:border-[#4c6176] hover:bg-[#202e3d] hover:text-primary"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Baseline A strip + Editable Variant B Inputs */}
      <div className="mt-3 rounded-md border border-hairline bg-base p-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <ArrowRightLeft
              className="h-3.5 w-3.5 text-secondary"
              aria-hidden="true"
            />
            <span className="font-semibold uppercase tracking-wider text-primary">
              Configure Variant B
            </span>
            {baselineInput && (
              <span className="telemetry-num text-muted">
                (vs pinned {labelA}: {baselineInput.mission_type} ·{" "}
                {baselineInput.airfoil_override ||
                  resolvedA?.airfoil_selected ||
                  "auto"}
                )
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isRunning || !baselineInput}
            onClick={onRunTradeStudy}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-canvas transition hover:bg-cyan-200 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isRunning ? "Running A vs B VLM..." : "Run Trade Study (A vs B)"}
            </span>
          </button>
        </div>

        <div
          inert={isRunning}
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5"
        >
          <div>
            <label
              htmlFor="trade-b-airfoil"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Variant B Airfoil Override
            </label>
            <input
              id="trade-b-airfoil"
              type="text"
              list={datalistId}
              value={variantB.airfoilOverride}
              placeholder="auto (or e.g. e423)"
              onChange={(e) =>
                onChangeVariantB({ airfoilOverride: e.target.value })
              }
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary placeholder:text-muted focus:border-[#4c6176] focus:outline-none"
            />
            <datalist id={datalistId}>
              <option value="auto">Auto-Select Optimal</option>
              {airfoilOptions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div>
            <label
              htmlFor="trade-b-mtow"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              MTOW (kg)
            </label>
            <input
              id="trade-b-mtow"
              type="number"
              step="0.1"
              min="0.1"
              value={variantB.mtowKg}
              onChange={(e) => onChangeVariantB({ mtowKg: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-span"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Max Span (cm)
            </label>
            <input
              id="trade-b-span"
              type="number"
              step="5"
              min="25"
              value={variantB.maxSpanCm}
              onChange={(e) => onChangeVariantB({ maxSpanCm: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-taper"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Taper Ratio (λ)
            </label>
            <input
              id="trade-b-taper"
              type="number"
              step="0.05"
              min="0.25"
              max="1.0"
              value={variantB.taperRatio}
              onChange={(e) => onChangeVariantB({ taperRatio: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-cruise"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Cruise (m/s)
            </label>
            <input
              id="trade-b-cruise"
              type="number"
              step="0.5"
              min="3"
              value={variantB.cruiseMs}
              onChange={(e) => onChangeVariantB({ cruiseMs: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-stall"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Stall (m/s)
            </label>
            <input
              id="trade-b-stall"
              type="number"
              step="0.5"
              min="2"
              value={variantB.stallMs}
              onChange={(e) => onChangeVariantB({ stallMs: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-altitude"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Altitude (m ASL)
            </label>
            <input
              id="trade-b-altitude"
              type="number"
              step="50"
              min="0"
              max="10000"
              value={variantB.altitudeM}
              onChange={(e) => onChangeVariantB({ altitudeM: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-cells"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              LiPo Pack (S)
            </label>
            <select
              id="trade-b-cells"
              value={variantB.batteryCells}
              onChange={(e) =>
                onChangeVariantB({ batteryCells: e.target.value })
              }
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            >
              <option value="3">3S (11.1V)</option>
              <option value="4">4S (14.8V)</option>
              <option value="6">6S (22.2V)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="trade-b-mah"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Battery (mAh)
            </label>
            <input
              id="trade-b-mah"
              type="number"
              step="100"
              min="300"
              max="30000"
              value={variantB.batteryMah}
              onChange={(e) => onChangeVariantB({ batteryMah: e.target.value })}
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-eff"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Prop Eff (η)
            </label>
            <input
              id="trade-b-eff"
              type="number"
              step="0.01"
              min="0.21"
              max="0.95"
              value={variantB.propEfficiency}
              onChange={(e) =>
                onChangeVariantB({ propEfficiency: e.target.value })
              }
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="trade-b-runway"
              className="mb-1 block text-[10px] font-medium text-secondary"
            >
              Runway Surface
            </label>
            <select
              id="trade-b-runway"
              value={variantB.runwaySurface}
              onChange={(e) =>
                onChangeVariantB({
                  runwaySurface: e.target.value as RunwaySurface,
                })
              }
              className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2 py-1 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
            >
              <option value="paved">Paved (μ=0.04)</option>
              <option value="short_grass">Short Grass (μ=0.10)</option>
              <option value="long_grass">Long Grass (μ=0.20)</option>
            </select>
          </div>
        </div>

        {errorMsg && (
          <div
            role="status"
            aria-live="polite"
            className="mt-2.5 flex items-center gap-1.5 rounded-[4px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-2.5 py-1.5 text-xs text-red-300"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Solved Trade Results */}
      {tradeResult && deltas && (
        <div className="mt-3 space-y-3">
          <div className="rounded-[4px] border border-hairline bg-elevated px-3 py-2 text-xs text-[#E4E4E7]">
            <span className="mr-2 font-mono text-[10px] font-bold uppercase tracking-wider text-secondary">
              Trade Summary
            </span>
            <span>{tradeResult.trade_summary}</span>
          </div>

          <Orbit a={tradeResult.config_a} b={tradeResult.config_b} />
          <div className="grid gap-3 xl:grid-cols-2">
            {/* Delta Comparison Matrix */}
            <div className="overflow-x-auto rounded-md border border-hairline bg-panel">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline bg-elevated font-mono text-[10px] uppercase tracking-wider text-secondary">
                    <th className="px-3 py-2">Metric</th>
                    <th className="px-2.5 py-2 text-primary">
                      {labelA} (
                      {tradeResult.config_a.airfoil_selected.toUpperCase()})
                    </th>
                    <th className="px-2.5 py-2 text-[#F59E0B]">
                      {labelB} (
                      {tradeResult.config_b.airfoil_selected.toUpperCase()})
                    </th>
                    <th className="px-3 py-2 text-right">Delta (B − A)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {metricRows.map((row) => (
                    <tr key={row.id} className="hover:bg-[#18181B]">
                      <td className="px-3 py-1.5 text-[11px] font-medium text-secondary">
                        {row.label}
                      </td>
                      <td className="telemetry-num px-2.5 py-1.5 text-[11px] text-primary">
                        {row.valA}
                      </td>
                      <td className="telemetry-num px-2.5 py-1.5 text-[11px] text-primary">
                        {row.valB}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <span
                          className={`telemetry-num inline-block rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${badgeClassesForSentiment(
                            row.sentiment,
                          )}`}
                        >
                          {row.relative === null ? "—" : row.deltaStr}
                          {row.relative !== null && (
                            <small className="block">{row.relative}</small>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}

                  {/* Guardrail Health Row */}
                  <tr className="bg-base">
                    <td className="px-3 py-2 text-[11px] font-medium text-secondary">
                      Guardrail Health
                    </td>
                    <td className="telemetry-num px-2.5 py-2 text-[10px]">
                      <span className="inline-flex items-center gap-1 text-[#10B981]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        {deltas.guardrail_counts_a.PASS}P /{" "}
                        {deltas.guardrail_counts_a.WARN}W /{" "}
                        {deltas.guardrail_counts_a.FAIL}F
                      </span>
                    </td>
                    <td className="telemetry-num px-2.5 py-2 text-[10px]">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          deltas.guardrail_counts_b.FAIL > 0
                            ? "text-[#EF4444]"
                            : deltas.guardrail_counts_b.WARN > 0
                              ? "text-[#F59E0B]"
                              : "text-[#10B981]"
                        }`}
                      >
                        {deltas.guardrail_counts_b.FAIL > 0 ? (
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        )}
                        {deltas.guardrail_counts_b.PASS}P /{" "}
                        {deltas.guardrail_counts_b.WARN}W /{" "}
                        {deltas.guardrail_counts_b.FAIL}F
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span
                        className={`telemetry-num inline-block rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${
                          deltas.guardrail_counts_b.FAIL <
                          deltas.guardrail_counts_a.FAIL
                            ? "border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : deltas.guardrail_counts_b.FAIL >
                                deltas.guardrail_counts_a.FAIL
                              ? "border border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]"
                              : "border border-line bg-elevated text-secondary"
                        }`}
                      >
                        {deltas.guardrail_counts_b.FAIL === 0 &&
                        deltas.guardrail_counts_b.WARN <=
                          deltas.guardrail_counts_a.WARN
                          ? "NOMINAL"
                          : `${
                              deltas.guardrail_counts_b.FAIL -
                                deltas.guardrail_counts_a.FAIL >=
                              0
                                ? "+"
                                : ""
                            }${
                              deltas.guardrail_counts_b.FAIL -
                              deltas.guardrail_counts_a.FAIL
                            } FAIL`}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Overlaid Spanwise Cl Comparison Plot */}
            <div className="rounded-md border border-hairline bg-panel p-2.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                  Overlaid Spanwise C_l(y) Distribution (A vs B)
                </h4>
                <span className="telemetry-num text-[10px] text-muted">
                  Tip/Root:{" "}
                  <span className="text-primary">
                    {tradeResult.config_a.aero_3d.tip_to_root_cl_ratio.toFixed(
                      2,
                    )}
                  </span>{" "}
                  vs{" "}
                  <span className="text-[#F59E0B]">
                    {tradeResult.config_b.aero_3d.tip_to_root_cl_ratio.toFixed(
                      2,
                    )}
                  </span>
                </span>
              </div>
              <PlotlyChart
                data={spanwiseOverlayTraces}
                className="h-64 w-full"
                layout={{
                  xaxis: {
                    title: { text: "Half-Span Station y (m)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                  yaxis: {
                    title: { text: "Local Section C_l(y)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                }}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
