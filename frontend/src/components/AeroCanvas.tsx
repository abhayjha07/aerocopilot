"use client";

import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import {
  Box,
  Calculator,
  Download,
  Layers,
  LineChart,
  Plus,
  Ruler,
  Search,
  Trash2,
} from "lucide-react";
import { PlotlyChart } from "./PlotlyChart";
import { Aircraft3DStudio } from "./Aircraft3DStudio";
import { AeroShardsHero } from "./AeroShardsHero";
import { PolarGuardrailPills } from "./GuardrailsPanel";
import { CountUp } from "@/components/ui/CountUp";
import { ShinyText } from "@/components/ui/ShinyText";
import { SpotlightCard } from "@/components/ui/SpotlightCard";
import { buildSeligDatContent } from "@/lib/api";
import type {
  Aircraft3DData,
  AirfoilDetail,
  AirfoilSummary,
  PolarData,
  Synthesize3DInput,
  TradeStudyRequest,
  TradeStudyResponse,
  WingSizingData,
} from "@/lib/types";

const TRACE_COLORS = [
  "#FAFAFA", // primary monochrome white
  "#F59E0B", // variant / secondary amber
  "#38BDF8", // 3rd series cyan accent
  "#10B981", // 4th series emerald
  "#A1A1AA", // 5th neutral silver
  "#FB7185", // 6th rose
];

type WorkbenchTab = "geometry" | "polars" | "sizing" | "studio3d";

const TAB_ITEMS: {
  id: WorkbenchTab;
  domId: string;
  label: string;
  icon: typeof Box;
}[] = [
  { id: "studio3d", domId: "tab-studio3d", label: "3D Aircraft Studio", icon: Box },
  { id: "geometry", domId: "tab-geometry", label: "Geometry & .dat", icon: Layers },
  { id: "polars", domId: "tab-polars", label: "2D Polars", icon: LineChart },
  { id: "sizing", domId: "tab-sizing", label: "Wing Sizing", icon: Ruler },
];

interface AeroCanvasProps {
  airfoilsCatalog: AirfoilSummary[];
  activeAirfoils: AirfoilDetail[];
  activePolars: PolarData[];
  sizingData: WingSizingData | null;
  aircraft3dData: Aircraft3DData | null;
  tradeStudyData: TradeStudyResponse | null;
  activeTab: WorkbenchTab;
  reynolds: number;
  isSolving: boolean;
  solverError: string | null;
  onTabChange: (tab: WorkbenchTab) => void;
  onReynoldsChange: (re: number) => void;
  onSelectAirfoil: (name: string, replaceAll: boolean) => void;
  onRemoveAirfoil: (name: string) => void;
  onClearActive: () => void;
  onComputeWingSizing: (params: {
    mtow_kg: number;
    wingspan_cm: number;
    chord_cm: number;
    cruise_speed_ms: number;
  }) => Promise<void>;
  onSynthesize3D: (params: Synthesize3DInput) => Promise<void>;
  onRunTradeStudy: (payload: TradeStudyRequest) => Promise<TradeStudyResponse>;
  onExportXflr5: (params: Synthesize3DInput) => Promise<void>;
  onExportReport: (payload: Synthesize3DInput | Aircraft3DData) => Promise<void>;
  onSwitchToStudioAirfoil?: (airfoilName: string) => void;
}

export function AeroCanvas({
  airfoilsCatalog,
  activeAirfoils,
  activePolars,
  sizingData,
  aircraft3dData,
  tradeStudyData,
  activeTab,
  reynolds,
  isSolving,
  solverError,
  onTabChange,
  onReynoldsChange,
  onSelectAirfoil,
  onRemoveAirfoil,
  onClearActive,
  onComputeWingSizing,
  onSynthesize3D,
  onRunTradeStudy,
  onExportXflr5,
  onExportReport,
  onSwitchToStudioAirfoil,
}: AeroCanvasProps) {
  const [filterText, setFilterText] = useState("");
  const [selectedInput, setSelectedInput] = useState("goe506");

  // Local state for manual sizing form
  const [mtowKg, setMtowKg] = useState("3.0");
  const [wingspanCm, setWingspanCm] = useState("200");
  const [chordCm, setChordCm] = useState("26");
  const [cruiseMs, setCruiseMs] = useState("14");
  const [sizingSubmitting, setSizingSubmitting] = useState(false);

  const filteredCatalog = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return airfoilsCatalog.slice(0, 250);
    return airfoilsCatalog
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.category_tags.some((t) => t.toLowerCase().includes(q))
      )
      .slice(0, 250);
  }, [airfoilsCatalog, filterText]);

  const primaryPolarSummary = activePolars[0]?.summary ?? null;

  const geometryTraces: Data[] = useMemo(
    () =>
      activeAirfoils.map((af, idx) => ({
        x: af.coordinates.map((pt) => pt[0]),
        y: af.coordinates.map((pt) => pt[1]),
        type: "scatter",
        mode: "lines",
        name: af.name.toUpperCase(),
        line: {
          color: TRACE_COLORS[idx % TRACE_COLORS.length],
          width: 2.2,
        },
      })),
    [activeAirfoils]
  );

  const clAlphaTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        x: p.alpha,
        y: p.cl,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars]
  );

  const ldAlphaTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        x: p.alpha,
        y: p.cl_cd,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars]
  );

  const dragPolarTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        x: p.cd,
        y: p.cl,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars]
  );

  const handleDownloadDat = (af: AirfoilDetail) => {
    const content = buildSeligDatContent(af);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${af.name}.dat`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      onTabChange(TAB_ITEMS[(idx + 1) % TAB_ITEMS.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      onTabChange(
        TAB_ITEMS[(idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length].id
      );
    }
  };

  const handleManualSizing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSizingSubmitting(true);
    try {
      await onComputeWingSizing({
        mtow_kg: parseFloat(mtowKg),
        wingspan_cm: parseFloat(wingspanCm),
        chord_cm: parseFloat(chordCm),
        cruise_speed_ms: parseFloat(cruiseMs),
      });
    } finally {
      setSizingSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Interactive Aerodynamics Canvas"
      className="flex h-full min-h-0 flex-col bg-[#000000]"
    >
      {/* Explorer & Reynolds Control Strip */}
      <div className="min-w-0 shrink-0 border-b border-[#222226] bg-[#0C0C0E] px-4 py-2.5">
        <div className="flex min-w-0 flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative flex min-w-[150px] flex-1 items-center sm:flex-none">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#71717A]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={filterText}
                onChange={(e) => {
                  const val = e.target.value;
                  setFilterText(val);
                  if (val.trim()) setSelectedInput(val.trim());
                }}
                placeholder="Find airfoil or enter NACA 2412"
                aria-label="Filter airfoils or enter NACA code"
                className="w-full rounded-[4px] border border-[#27272A] bg-[#141417] py-1.5 pr-2.5 pl-8 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#3F3F46] focus:outline-none sm:w-48"
              />
            </div>

            <select
              aria-label="Select seeded airfoil"
              value={selectedInput}
              onChange={(e) => setSelectedInput(e.target.value)}
              className="telemetry-num min-w-0 max-w-[185px] rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#3F3F46] focus:outline-none"
            >
              {!filteredCatalog.some((a) => a.name === selectedInput) && (
                <option value={selectedInput}>
                  {selectedInput} (custom / NACA)
                </option>
              )}
              {filteredCatalog.map((af) => (
                <option key={af.name} value={af.name}>
                  {af.name} ({(af.max_thickness * 100).toFixed(1)}%t /{" "}
                  {(af.max_camber * 100).toFixed(1)}%c)
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={isSolving || !selectedInput.trim()}
              onClick={() => onSelectAirfoil(selectedInput, false)}
              className="inline-flex items-center gap-1 rounded-[4px] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#000000] transition hover:bg-zinc-200 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add to comparison</span>
            </button>

            <button
              type="button"
              disabled={isSolving || !selectedInput.trim()}
              onClick={() => onSelectAirfoil(selectedInput, true)}
              className="rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22] disabled:opacity-50"
            >
              Analyze only this airfoil
            </button>

            {activeAirfoils.length > 0 && (
              <button
                type="button"
                onClick={onClearActive}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[#27272A] bg-[#141417] text-[#71717A] transition hover:border-[#EF4444]/60 hover:text-[#EF4444]"
                title="Clear active airfoils"
                aria-label="Clear active airfoils"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Reynolds Slider */}
          <div className="flex items-center gap-2.5">
            <label
              htmlFor="reynolds-slider"
              className="shrink-0 font-mono text-xs text-[#A1A1AA]"
            >
              Re:{" "}
              <strong className="telemetry-num text-[#FAFAFA]">
                {reynolds.toLocaleString()}
              </strong>
            </label>
            <input
              id="reynolds-slider"
              type="range"
              min={50000}
              max={1000000}
              step={10000}
              value={reynolds}
              onChange={(e) => onReynoldsChange(Number(e.target.value))}
              className="h-1.5 w-36 cursor-pointer appearance-none rounded-[4px] bg-[#27272A] accent-[#FAFAFA] sm:w-44"
            />
          </div>
        </div>

        {/* Active Airfoils & Solving Telemetry Line */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {activeAirfoils.map((af, idx) => (
            <span
              key={af.name}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#27272A] bg-[#141417] px-2 py-0.5 font-mono text-[11px] text-[#FAFAFA]"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: TRACE_COLORS[idx % TRACE_COLORS.length],
                }}
                aria-hidden="true"
              />
              <span>{af.name.toUpperCase()}</span>
              <button
                type="button"
                onClick={() => onRemoveAirfoil(af.name)}
                aria-label={`Remove ${af.name}`}
                className="ml-0.5 text-[#71717A] transition hover:text-[#EF4444]"
              >
                ×
              </button>
            </span>
          ))}
          {isSolving && (
            <span role="status" aria-live="polite" className="ml-1 text-[11px]">
              <ShinyText text="Querying UIUC Airfoils & solving NeuralFoil..." />
            </span>
          )}
          {solverError && (
            <span className="font-mono text-[11px] text-[#EF4444]">
              {solverError}
            </span>
          )}
        </div>
      </div>

      {/* Sleek Monochrome Engineering Toolbar */}
      <div className="shrink-0 border-b border-[#222226] bg-[#0C0C0E] px-4 py-2">
        <div
          role="tablist"
          aria-label="Aerodynamics workbench views"
          className="inline-flex max-w-full overflow-x-auto rounded-[4px] border border-[#27272A] bg-[#141417] p-0.5"
        >
          {TAB_ITEMS.map((tab, idx) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={tab.domId}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`aero-tab inline-flex shrink-0 items-center gap-1.5 rounded-[3px] px-3 py-1.5 text-xs font-medium transition ${
                  selected
                    ? "bg-[#1C1C21] text-[#FFFFFF]"
                    : "text-[#A1A1AA] hover:text-[#FAFAFA]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Telemetry & Canvas Scrollport */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-[#000000] p-4">
          <AeroShardsHero
            className="mb-4"
            onComparePolars={() => onTabChange("polars")}
            onDesignAircraft={() => onTabChange("studio3d")}
          />
          {activeAirfoils.length === 2 &&
            activeAirfoils.some((a) => a.name === "goe506") &&
            activeAirfoils.some((a) => a.name === "s3021") && (
              <p className="mb-4 rounded-md border border-[#27272A] bg-[#0C0C0E] px-3 py-2 text-xs text-[#A1A1AA]">
                Starter comparison: GOE 506 and S3021 at Re {reynolds.toLocaleString()}.
                Curves are computed by NeuralFoil. Choose another section above to compare your own candidates.
              </p>
            )}

          {/* TAB: 3D Aircraft Studio */}
          <div
            role="tabpanel"
            aria-labelledby="tab-studio3d"
            hidden={activeTab !== "studio3d"}
          >
            <Aircraft3DStudio
              data={aircraft3dData}
              tradeStudyData={tradeStudyData}
              airfoilsCatalog={airfoilsCatalog}
              onSynthesize={onSynthesize3D}
              onRunTradeStudy={onRunTradeStudy}
              onExportXflr5={onExportXflr5}
              onExportReport={onExportReport}
              onInspectAirfoil={onSwitchToStudioAirfoil}
            />
          </div>

          {/* TAB: Geometry & .dat */}
          <div
            role="tabpanel"
            aria-labelledby="tab-geometry"
            hidden={activeTab !== "geometry"}
          >
            <div className="space-y-4">
              {primaryPolarSummary && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                      Max C<sub>l</sub> ({activePolars[0].airfoil_name.toUpperCase()})
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                      <CountUp to={primaryPolarSummary.max_cl} decimals={3} />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                      Stall at α = {primaryPolarSummary.stall_alpha.toFixed(1)}°
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                      Peak L/D Efficiency
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                      <CountUp to={primaryPolarSummary.max_ld} decimals={2} />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                      Best L/D at α = {primaryPolarSummary.best_ld_alpha.toFixed(1)}°
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                      Zero-Lift α
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                      {primaryPolarSummary.zero_lift_alpha !== null ? (
                        <CountUp
                          to={primaryPolarSummary.zero_lift_alpha}
                          decimals={2}
                          suffix="°"
                        />
                      ) : (
                        <span className="telemetry-num">N/A</span>
                      )}
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                      Re {Math.round(activePolars[0].reynolds).toLocaleString()}
                    </div>
                  </SpotlightCard>
                </div>
              )}

              <div className="rounded-md border border-[#222226] bg-[#09090B] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
                    Normalized Airfoil Profiles (Equal Aspect Ratio 1:1)
                  </h3>
                  <span className="telemetry-num text-[11px] text-[#71717A]">
                    x/c ∈ [0, 1]
                  </span>
                </div>
                {geometryTraces.length > 0 ? (
                  <PlotlyChart
                    data={geometryTraces}
                    className="h-72 w-full"
                    layout={{
                      xaxis: {
                        title: { text: "x / c" },
                        gridcolor: "#1C1C21",
                        zerolinecolor: "#27272A",
                        range: [-0.04, 1.04],
                      },
                      yaxis: {
                        title: { text: "y / c" },
                        gridcolor: "#1C1C21",
                        zerolinecolor: "#27272A",
                        scaleanchor: "x",
                        scaleratio: 1,
                      },
                    }}
                  />
                ) : (
                  <div className="flex h-56 items-center justify-center text-xs text-[#71717A]">
                    Select an airfoil above or run a chat query to inspect normalized coordinates.
                  </div>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                {activeAirfoils.map((af, idx) => (
                  <SpotlightCard key={af.name}>
                    <div className="flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{
                              backgroundColor:
                                TRACE_COLORS[idx % TRACE_COLORS.length],
                            }}
                            aria-hidden="true"
                          />
                          <h4 className="font-mono text-sm font-semibold text-[#FAFAFA]">
                            {af.name.toUpperCase()}
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadDat(af)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1 text-[11px] font-medium text-[#E4E4E7] transition hover:border-[#3F3F46] hover:bg-[#1E1E22]"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>Download .dat</span>
                        </button>
                      </div>

                      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-[4px] border border-[#222226] bg-[#141417] px-2.5 py-1.5">
                          <span className="block text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                            Max Thickness
                          </span>
                          <div className="mt-0.5 text-sm font-semibold text-[#FAFAFA]">
                            <CountUp
                              to={af.max_thickness * 100}
                              decimals={2}
                              suffix="% c"
                            />
                          </div>
                        </div>
                        <div className="rounded-[4px] border border-[#222226] bg-[#141417] px-2.5 py-1.5">
                          <span className="block text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                            Max Camber
                          </span>
                          <div className="mt-0.5 text-sm font-semibold text-[#FAFAFA]">
                            <CountUp
                              to={af.max_camber * 100}
                              decimals={2}
                              suffix="% c"
                            />
                          </div>
                        </div>
                      </div>

                      {af.category_tags && af.category_tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {af.category_tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[4px] border border-[#27272A] bg-[#141417] px-1.5 py-0.5 font-mono text-[10px] text-[#A1A1AA]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {af.description && (
                        <p className="mt-2 text-xs leading-relaxed text-[#71717A]">
                          {af.description}
                        </p>
                      )}
                    </div>
                  </SpotlightCard>
                ))}
              </div>
            </div>
          </div>

          {/* TAB: 2D Polars */}
          <div
            role="tabpanel"
            aria-labelledby="tab-polars"
            hidden={activeTab !== "polars"}
          >
            <div className="space-y-4">
              {activePolars.length > 0 ? (
                <>
                  <div className="grid gap-3.5 xl:grid-cols-2">
                    <div className="rounded-md border border-[#222226] bg-[#09090B] p-3">
                      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
                        Lift Curve (C<sub>l</sub> vs α)
                      </h3>
                      <PlotlyChart
                        data={clAlphaTraces}
                        className="h-64 w-full"
                        layout={{
                          xaxis: {
                            title: { text: "α (deg)" },
                            gridcolor: "#1C1C21",
                            zerolinecolor: "#27272A",
                          },
                          yaxis: {
                            title: { text: "C_l" },
                            gridcolor: "#1C1C21",
                            zerolinecolor: "#27272A",
                          },
                        }}
                      />
                    </div>

                    <div className="rounded-md border border-[#222226] bg-[#09090B] p-3">
                      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
                        Aerodynamic Efficiency (C<sub>l</sub>/C<sub>d</sub> vs α)
                      </h3>
                      <PlotlyChart
                        data={ldAlphaTraces}
                        className="h-64 w-full"
                        layout={{
                          xaxis: {
                            title: { text: "α (deg)" },
                            gridcolor: "#1C1C21",
                            zerolinecolor: "#27272A",
                          },
                          yaxis: {
                            title: { text: "L / D" },
                            gridcolor: "#1C1C21",
                            zerolinecolor: "#27272A",
                          },
                        }}
                      />
                    </div>
                  </div>

                  <div className="rounded-md border border-[#222226] bg-[#09090B] p-3">
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
                      Drag Polar (C<sub>l</sub> vs C<sub>d</sub>)
                    </h3>
                    <PlotlyChart
                      data={dragPolarTraces}
                      className="h-64 w-full"
                      layout={{
                        xaxis: {
                          title: { text: "C_d" },
                          gridcolor: "#1C1C21",
                          zerolinecolor: "#27272A",
                        },
                        yaxis: {
                          title: { text: "C_l" },
                          gridcolor: "#1C1C21",
                          zerolinecolor: "#27272A",
                        },
                      }}
                    />
                  </div>

                  <PolarGuardrailPills polars={activePolars} />

                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Polar summary comparison table"
                    className="overflow-x-auto rounded-md border border-[#222226] bg-[#09090B]"
                  >
                    <table className="telemetry-num w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 bg-[#141417] text-[11px] uppercase tracking-wider text-[#A1A1AA]">
                        <tr>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Airfoil
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Reynolds
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Max C<sub>l</sub>
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Stall α
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Max L/D
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Best L/D α
                          </th>
                          <th scope="col" className="border-b border-[#222226] px-3.5 py-2.5">
                            Zero-Lift α
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#222226]">
                        {activePolars.map((p) => (
                          <tr
                            key={`${p.airfoil_name}-${p.reynolds}`}
                            className="hover:bg-[#18181B]"
                          >
                            <th scope="row" className="px-3.5 py-2 font-semibold text-[#FAFAFA]">
                              {p.airfoil_name.toUpperCase()}
                            </th>
                            <td className="px-3.5 py-2 text-[#A1A1AA]">
                              {p.reynolds.toLocaleString()}
                            </td>
                            <td className="px-3.5 py-2 text-[#FAFAFA]">
                              {p.summary.max_cl.toFixed(3)}
                            </td>
                            <td className="px-3.5 py-2 text-[#E4E4E7]">
                              {p.summary.stall_alpha.toFixed(1)}°
                            </td>
                            <td className="px-3.5 py-2 text-[#FAFAFA]">
                              {p.summary.max_ld.toFixed(2)}
                            </td>
                            <td className="px-3.5 py-2 text-[#E4E4E7]">
                              {p.summary.best_ld_alpha.toFixed(1)}°
                            </td>
                            <td className="px-3.5 py-2 text-[#A1A1AA]">
                              {p.summary.zero_lift_alpha !== null
                                ? `${p.summary.zero_lift_alpha.toFixed(2)}°`
                                : "N/A"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-[#27272A] bg-[#09090B] text-xs text-[#71717A]">
                  No polar curves loaded yet. Select an airfoil above or run a comparison via chat.
                </div>
              )}
            </div>
          </div>

          {/* TAB: Wing Sizing */}
          <div
            role="tabpanel"
            aria-labelledby="tab-sizing"
            hidden={activeTab !== "sizing"}
          >
            <div className="space-y-4">
              {sizingData ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Wing Area (S)
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={sizingData.wing_area_m2}
                          decimals={4}
                          suffix=" m²"
                        />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        {(sizingData.wing_area_m2 * 100).toFixed(1)} dm²
                      </div>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Aspect Ratio (AR)
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp to={sizingData.aspect_ratio} decimals={2} />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        Span² / Area
                      </div>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Wing Loading
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={sizingData.wing_loading_g_dm2}
                          decimals={2}
                          suffix=" g/dm²"
                        />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        MTOW / Wing Area
                      </div>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Reynolds Number
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={Math.round(sizingData.reynolds_number)}
                          decimals={0}
                        />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        ν ={" "}
                        {sizingData.assumptions.kinematic_viscosity_m2_s.toExponential(
                          2
                        )}{" "}
                        m²/s
                      </div>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Stall Speed (V<sub>stall</sub>)
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={sizingData.stall_speed_ms}
                          decimals={2}
                          suffix=" m/s"
                        />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        C<sub>L,max</sub> = {sizingData.assumptions.cl_max}
                      </div>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        BLDC Motor Thrust (0.6:1)
                      </div>
                      <div className="mt-1 text-xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={Math.round(
                            sizingData.recommended_thrust.trainer_cargo.thrust_g
                          )}
                          decimals={0}
                          suffix=" g"
                        />
                      </div>
                      <div className="telemetry-num mt-1 text-[11px] text-[#71717A]">
                        {sizingData.recommended_thrust.trainer_cargo.thrust_n.toFixed(
                          1
                        )}{" "}
                        N (
                        {sizingData.recommended_thrust.trainer_cargo.thrust_kgf.toFixed(
                          2
                        )}{" "}
                        kgf)
                      </div>
                    </SpotlightCard>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <SpotlightCard>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                        Cargo / Trainer Target (0.6:1 T/W)
                      </div>
                      <div className="mt-1.5 text-2xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={Math.round(
                            sizingData.recommended_thrust.trainer_cargo.thrust_g
                          )}
                          decimals={0}
                          suffix=" g thrust"
                        />
                      </div>
                      <p className="telemetry-num mt-1 text-xs text-[#71717A]">
                        {sizingData.recommended_thrust.trainer_cargo.thrust_kgf.toFixed(
                          3
                        )}{" "}
                        kgf ·{" "}
                        {sizingData.recommended_thrust.trainer_cargo.thrust_n.toFixed(
                          2
                        )}{" "}
                        N
                      </p>
                    </SpotlightCard>

                    <SpotlightCard>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
                        Aerobatic Target (1.1:1 T/W)
                      </div>
                      <div className="mt-1.5 text-2xl font-bold text-[#FAFAFA]">
                        <CountUp
                          to={Math.round(
                            sizingData.recommended_thrust.aerobatic.thrust_g
                          )}
                          decimals={0}
                          suffix=" g thrust"
                        />
                      </div>
                      <p className="telemetry-num mt-1 text-xs text-[#71717A]">
                        {sizingData.recommended_thrust.aerobatic.thrust_kgf.toFixed(
                          3
                        )}{" "}
                        kgf ·{" "}
                        {sizingData.recommended_thrust.aerobatic.thrust_n.toFixed(
                          2
                        )}{" "}
                        N
                      </p>
                    </SpotlightCard>
                  </div>
                </>
              ) : (
                <div className="rounded-md border border-dashed border-[#27272A] bg-[#09090B] p-5 text-xs text-[#71717A]">
                  Ask AeroCopilot to size a wing or run the deterministic calculator below.
                </div>
              )}

              {/* Direct Deterministic Sizing Calculator */}
              <form
                onSubmit={handleManualSizing}
                className="rounded-md border border-[#222226] bg-[#09090B] p-4"
              >
                <div className="mb-3 flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-[#A1A1AA]" aria-hidden="true" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#FAFAFA]">
                    Direct Deterministic Wing Sizing Calculator
                  </h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <label
                      htmlFor="sizing-mtow"
                      className="mb-1 block text-[11px] text-[#A1A1AA]"
                    >
                      MTOW (kg)
                    </label>
                    <input
                      id="sizing-mtow"
                      type="number"
                      step="0.1"
                      min="0.05"
                      required
                      value={mtowKg}
                      onChange={(e) => setMtowKg(e.target.value)}
                      className="telemetry-num w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#3F3F46] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sizing-span"
                      className="mb-1 block text-[11px] text-[#A1A1AA]"
                    >
                      Wingspan (cm)
                    </label>
                    <input
                      id="sizing-span"
                      type="number"
                      step="1"
                      min="10"
                      required
                      value={wingspanCm}
                      onChange={(e) => setWingspanCm(e.target.value)}
                      className="telemetry-num w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#3F3F46] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sizing-chord"
                      className="mb-1 block text-[11px] text-[#A1A1AA]"
                    >
                      Mean Chord (cm)
                    </label>
                    <input
                      id="sizing-chord"
                      type="number"
                      step="0.5"
                      min="2"
                      required
                      value={chordCm}
                      onChange={(e) => setChordCm(e.target.value)}
                      className="telemetry-num w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#3F3F46] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="sizing-speed"
                      className="mb-1 block text-[11px] text-[#A1A1AA]"
                    >
                      Cruise Speed (m/s)
                    </label>
                    <input
                      id="sizing-speed"
                      type="number"
                      step="0.5"
                      min="1"
                      required
                      value={cruiseMs}
                      onChange={(e) => setCruiseMs(e.target.value)}
                      className="telemetry-num w-full rounded-[4px] border border-[#27272A] bg-[#141417] px-2.5 py-1.5 text-xs text-[#FAFAFA] focus:border-[#3F3F46] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={sizingSubmitting}
                    className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#000000] transition hover:bg-zinc-200 disabled:opacity-50"
                  >
                    <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {sizingSubmitting
                        ? "Calculating..."
                        : "Calculate Wing Sizing"}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>
  );
}
