"use client";

import Aurora from "./bits/Aurora";
import { Tunnel } from "./Tunnel";
import { useEffect, useMemo, useState } from "react";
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
  Star,
  Trash2,
} from "lucide-react";
import { PlotlyChart } from "./PlotlyChart";
import { Aircraft3DStudio } from "./Aircraft3DStudio";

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
  "#51d9fa",
  "#ffad61",
  "#bca1ff",
  "#10B981", // 4th series emerald
  "#b0bfd0", // 5th neutral silver
  "#FB7185", // 6th rose
];

type WorkbenchTab = "geometry" | "polars" | "sizing" | "studio3d";

const TAB_ITEMS: {
  id: WorkbenchTab;
  domId: string;
  label: string;
  icon: typeof Box;
}[] = [
  { id: "geometry", domId: "tab-geometry", label: "Geometry", icon: Layers },
  { id: "polars", domId: "tab-polars", label: "2D Polars", icon: LineChart },
  { id: "sizing", domId: "tab-sizing", label: "Wing sizing", icon: Ruler },
  { id: "studio3d", domId: "tab-studio3d", label: "3D Studio", icon: Box },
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
  onExportReport: (
    payload: Synthesize3DInput | Aircraft3DData,
  ) => Promise<void>;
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
  const selectedInput = filterText.trim();

  // Local state for manual sizing form
  const [mtowKg, setMtowKg] = useState("3.0");
  const [wingspanCm, setWingspanCm] = useState("200");
  const [chordCm, setChordCm] = useState("26");
  const [cruiseMs, setCruiseMs] = useState("14");
  const [sizingSubmitting, setSizingSubmitting] = useState(false);

  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [sizingDirty, setSizingDirty] = useState(false);
  useEffect(() => setSizingDirty(false), [sizingData]);
  useEffect(() => {
    function read(key: string): string[] {
      try {
        const arr = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(arr)
          ? arr.filter((n) => typeof n === "string")
          : [];
      } catch {
        return [];
      }
    }
    setFavorites(read("aero-stars"));
    setRecent(read("aero-recent"));
  }, []);
  useEffect(() => {
    if (!activeAirfoils.length) return;
    setRecent((old) =>
      [...new Set([...activeAirfoils.map((a) => a.name), ...old])].slice(0, 8),
    );
  }, [activeAirfoils]);
  useEffect(() => {
    if (recent.length)
      try {
        localStorage.setItem("aero-recent", JSON.stringify(recent));
      } catch {}
  }, [recent]);
  function star(name: string) {
    const next = favorites.includes(name)
      ? favorites.filter((v) => v !== name)
      : [...favorites, name];
    setFavorites(next);
    try {
      localStorage.setItem("aero-stars", JSON.stringify(next));
    } catch {}
  }
  const filteredCatalog = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) {
      const names = [...new Set([...favorites, ...recent])];
      return [
        ...names.flatMap((n) => airfoilsCatalog.filter((a) => a.name === n)),
        ...airfoilsCatalog.filter((a) => !names.includes(a.name)),
      ].slice(0, 250);
    }
    return airfoilsCatalog
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.category_tags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, 250);
  }, [airfoilsCatalog, filterText, favorites, recent]);

  const [intro, setIntro] = useState(false);
  useEffect(() => {
    try {
      setIntro(localStorage.getItem("aero-intro") !== "skip");
    } catch {
      setIntro(true);
    }
  }, []);
  const clAlphaTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        customdata: p.alpha,
        x: p.alpha,
        y: p.cl,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        hovertemplate:
          "α %{customdata}°<br>Cl %{y:.5g}<extra>%{fullData.name}</extra>",
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars],
  );

  const ldAlphaTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        customdata: p.alpha,
        x: p.alpha,
        y: p.cl_cd,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        hovertemplate:
          "α %{customdata}°<br>L/D %{y:.5g}<extra>%{fullData.name}</extra>",
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars],
  );

  const dragPolarTraces: Data[] = useMemo(
    () =>
      activePolars.map((p, idx) => ({
        customdata: p.alpha,
        x: p.cd,
        y: p.cl,
        type: "scatter",
        mode: "lines+markers",
        marker: { size: 4 },
        hovertemplate:
          "α %{customdata}°<br>Cd %{x:.5g} · Cl %{y:.5g}<extra>%{fullData.name}</extra>",
        name: `${p.airfoil_name.toUpperCase()} (Re ${(p.reynolds / 1000).toFixed(0)}k)`,
        line: { color: TRACE_COLORS[idx % TRACE_COLORS.length], width: 2.2 },
      })),
    [activePolars],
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
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TAB_ITEMS[(idx + step + TAB_ITEMS.length) % TAB_ITEMS.length];
    onTabChange(next.id);
    document.getElementById(next.domId)?.focus();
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
      className="flex h-full min-h-0 flex-col bg-canvas"
    >
      <div className="views" role="tablist" aria-label="Workbench views">
        {TAB_ITEMS.map((tab, idx) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={tab.domId}
              type="button"
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              onClick={() => onTabChange(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`aero-tab inline-flex shrink-0 items-center gap-1.5 rounded-[3px] px-3 py-1.5 text-xs font-medium transition ${
                selected
                  ? "bg-[#22303e] text-[#FFFFFF]"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
      <div
        className="workspace min-h-0 flex-1 overflow-y-auto"
        ref={(node) => {
          if (node && node.dataset.view !== activeTab) {
            node.dataset.view = activeTab;
            node.scrollTop = 0;
          }
        }}
      >
        {activeTab === "geometry" && intro ? (
          <div className="opening">
            <div aria-hidden="true" className="sky-glow">
              <Aurora
                dpr={1}
                speed={1.15}
                height={0.78}
                brightness={1.35}
                colorStops={["#8263ee", "#f674ac", "#ffcb79"]}
                mouseInteraction
              />
            </div>
            <svg
              aria-hidden="true"
              className="flyby"
              viewBox="0 0 260 105"
              fill="none"
            >
              <path
                d="M2 96 Q86 101 173 52"
                stroke="#fff1d8"
                strokeWidth="1.5"
                strokeDasharray="5 6"
              />
              <g transform="translate(202 38) rotate(-24)">
                <path
                  d="M-37 1 -50-12 -43-12 -31-4 -9-5 -32-35 -22-35 13-5 34-5 Q55 0 34 5 L13 5 -22 35 -32 35 -9 5 -31 4 -43 12 -50 12Z"
                  fill="#382749"
                />
                <path d="M-32-35h10l5 5h-11zm0 70h10l5-5h-11z" fill="#ff7649" />
              </g>
            </svg>
            <div>
              <small>SECTION ANALYSIS / NEURALFOIL</small>
              <h2>
                Explore <em>aerodynamics.</em>
              </h2>
              <p>
                Inspect airfoils, compare lift and drag, or solve a 3D aircraft
                mission.
              </p>
            </div>
            <div>
              <button className="action" onClick={() => onTabChange("polars")}>
                Compare polars ↗
              </button>
              <button
                className="skip"
                onClick={() => {
                  setIntro(false);
                  try {
                    localStorage.setItem("aero-intro", "skip");
                  } catch {}
                }}
              >
                Skip welcome
              </button>
            </div>
          </div>
        ) : (
          <div className="heading">
            <h2>
              {
                {
                  geometry: "Airfoil comparison",
                  polars: "Aerodynamic polars",
                  sizing: "Wing sizing",
                  studio3d: "3D aircraft studio",
                }[activeTab]
              }
            </h2>
            <span>
              {
                {
                  geometry: "NeuralFoil",
                  polars: "NeuralFoil",
                  sizing: "Flight mechanics",
                  studio3d: "AeroSandbox · VLM",
                }[activeTab]
              }
            </span>
          </div>
        )}
        {(activeTab === "geometry" || activeTab === "polars") && (
          <>
            <form
              className="tools"
              onSubmit={(e) => {
                e.preventDefault();
                if (selectedInput && !isSolving)
                  onSelectAirfoil(selectedInput, false);
              }}
            >
              <label>
                <Search size={16} />
                <input
                  aria-label="Search airfoils or enter NACA code"
                  placeholder="Airfoil or NACA"
                  list="catalog"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </label>
              <datalist id="catalog">
                {filteredCatalog.map((af) => (
                  <option key={af.name} value={af.name}>
                    {(af.max_thickness * 100).toFixed(1)}% thick ·{" "}
                    {(af.max_camber * 100).toFixed(1)}% camber
                  </option>
                ))}
              </datalist>
              <button
                className="primary"
                disabled={!selectedInput || isSolving}
              >
                <Plus size={16} />
                Compare
              </button>
              <button
                className="action"
                type="button"
                disabled={!selectedInput || isSolving}
                title="Replace comparison with this airfoil"
                onClick={() => onSelectAirfoil(selectedInput, true)}
              >
                Solo
              </button>
            </form>
            <div className="conditions">
              <div className="chips">
                {activeAirfoils.map((af, idx) => (
                  <span
                    key={af.name}
                    className="inline-flex items-center gap-1.5 rounded-[4px] border border-line bg-elevated px-2 py-0.5 font-mono text-[11px] text-primary"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor:
                          TRACE_COLORS[idx % TRACE_COLORS.length],
                      }}
                      aria-hidden="true"
                    />
                    <span>{af.name.toUpperCase()}</span>
                    <button
                      title="Prioritize in airfoil search"
                      aria-label={"Favorite " + af.name}
                      aria-pressed={favorites.includes(af.name)}
                      onClick={() => star(af.name)}
                    >
                      <Star
                        size={13}
                        fill={favorites.includes(af.name) ? "#ffbb58" : "none"}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveAirfoil(af.name)}
                      disabled={isSolving}
                      aria-label={`Remove ${af.name}`}
                      className="ml-0.5 text-muted transition hover:text-[#EF4444]"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {activeAirfoils.length > 0 && (
                  <button
                    aria-label="Clear active airfoils"
                    title="Clear active airfoils"
                    onClick={onClearActive}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              <label>
                Re <strong>{reynolds.toLocaleString()}</strong>
                <input
                  aria-label="Reynolds number"
                  type="range"
                  min={50000}
                  max={1000000}
                  step={10000}
                  value={reynolds}
                  onChange={(e) => onReynoldsChange(Number(e.target.value))}
                />
              </label>
            </div>
          </>
        )}
        {isSolving && (
          <div role="status">
            <ShinyText text="Solving airfoil profiles…" />
          </div>
        )}
        {solverError && <div role="alert">{solverError}</div>}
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
            {activeTab === "geometry" && activeAirfoils.length > 0 ? (
              <Tunnel profiles={activeAirfoils} colors={TRACE_COLORS} />
            ) : (
              <div className={"empty " + (isSolving ? "pending" : "")}>
                {isSolving
                  ? "Loading section coordinates…"
                  : "Search for an airfoil or enter a NACA code to begin."}
              </div>
            )}

            <div className="profile-cards grid gap-3 md:grid-cols-2">
              {activeAirfoils.map((af, idx) => (
                <SpotlightCard key={af.name} className="section-card">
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
                        <h4 className="font-mono text-sm font-semibold text-primary">
                          {af.name.toUpperCase()}
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadDat(af)}
                        className="inline-flex items-center gap-1 rounded-[4px] border border-line bg-elevated px-2.5 py-1 text-[11px] font-medium text-[#E4E4E7] transition hover:border-[#4c6176] hover:bg-[#202e3d]"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>Download .dat</span>
                      </button>
                    </div>

                    {activePolars
                      .filter((p) => p.airfoil_name === af.name)
                      .map(({ summary: m, reynolds: r }) => (
                        <dl
                          key={af.name}
                          className="metrics"
                          title={"Re " + r.toLocaleString()}
                        >
                          <div>
                            <dt>
                              Max C<sub>l</sub>
                            </dt>
                            <dd>{m.max_cl.toFixed(3)}</dd>
                            <small>Stall {m.stall_alpha.toFixed(1)}°</small>
                          </div>
                          <div>
                            <dt>Peak L/D</dt>
                            <dd>{m.max_ld.toFixed(2)}</dd>
                            <small>α {m.best_ld_alpha.toFixed(1)}°</small>
                          </div>
                          <div>
                            <dt>Zero lift</dt>
                            <dd>
                              {m.zero_lift_alpha === null
                                ? "—"
                                : m.zero_lift_alpha.toFixed(2) + "°"}
                            </dd>
                            <small>Re {r.toLocaleString()}</small>
                          </div>
                        </dl>
                      ))}
                    <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-[4px] border border-hairline bg-elevated px-2.5 py-1.5">
                        <span className="block text-[10px] uppercase tracking-wider text-secondary">
                          Max Thickness
                        </span>
                        <div className="mt-0.5 text-sm font-semibold text-primary">
                          <CountUp
                            to={af.max_thickness * 100}
                            decimals={2}
                            suffix="% c"
                          />
                        </div>
                      </div>
                      <div className="rounded-[4px] border border-hairline bg-elevated px-2.5 py-1.5">
                        <span className="block text-[10px] uppercase tracking-wider text-secondary">
                          Max Camber
                        </span>
                        <div className="mt-0.5 text-sm font-semibold text-primary">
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
                            className="rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-secondary"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {af.description && (
                      <p className="mt-2 text-xs leading-relaxed text-muted">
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
            {activeTab === "polars" && activePolars.length > 0 ? (
              <>
                <div className="grid gap-3.5 xl:grid-cols-2">
                  <div className="rounded-md border border-hairline bg-panel p-3">
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-primary">
                      Lift Curve (C<sub>l</sub> vs α)
                    </h3>
                    <PlotlyChart
                      linked
                      data={clAlphaTraces}
                      className="h-64 w-full"
                      layout={{
                        xaxis: {
                          title: { text: "α (deg)" },
                          gridcolor: "#22303e",
                          zerolinecolor: "#2c3a4a",
                        },
                        yaxis: {
                          title: { text: "C_l" },
                          gridcolor: "#22303e",
                          zerolinecolor: "#2c3a4a",
                        },
                      }}
                    />
                  </div>

                  <div className="rounded-md border border-hairline bg-panel p-3">
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-primary">
                      Aerodynamic Efficiency (C<sub>l</sub>/C<sub>d</sub> vs α)
                    </h3>
                    <PlotlyChart
                      linked
                      data={ldAlphaTraces}
                      className="h-64 w-full"
                      layout={{
                        xaxis: {
                          title: { text: "α (deg)" },
                          gridcolor: "#22303e",
                          zerolinecolor: "#2c3a4a",
                        },
                        yaxis: {
                          title: { text: "L / D" },
                          gridcolor: "#22303e",
                          zerolinecolor: "#2c3a4a",
                        },
                      }}
                    />
                  </div>
                </div>

                <div className="rounded-md border border-hairline bg-panel p-3">
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-primary">
                    Drag Polar (C<sub>l</sub> vs C<sub>d</sub>)
                  </h3>
                  <PlotlyChart
                    linked
                    data={dragPolarTraces}
                    className="h-64 w-full"
                    layout={{
                      xaxis: {
                        title: { text: "C_d" },
                        gridcolor: "#22303e",
                        zerolinecolor: "#2c3a4a",
                      },
                      yaxis: {
                        title: { text: "C_l" },
                        gridcolor: "#22303e",
                        zerolinecolor: "#2c3a4a",
                      },
                    }}
                  />
                </div>

                <PolarGuardrailPills polars={activePolars} />

                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Polar summary comparison table"
                  className="polar-table overflow-x-auto rounded-md border border-hairline bg-panel"
                >
                  <table className="telemetry-num w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-elevated text-[11px] uppercase tracking-wider text-secondary">
                      <tr>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Airfoil
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Reynolds
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Max C<sub>l</sub>
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Stall α
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Max L/D
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Best L/D α
                        </th>
                        <th
                          scope="col"
                          className="border-b border-hairline px-3.5 py-2.5"
                        >
                          Zero-Lift α
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {activePolars.map((p) => (
                        <tr
                          key={`${p.airfoil_name}-${p.reynolds}`}
                          className="hover:bg-[#18181B]"
                        >
                          <th
                            scope="row"
                            className="px-3.5 py-2 font-semibold text-primary"
                          >
                            {p.airfoil_name.toUpperCase()}
                          </th>
                          <td
                            data-label="Reynolds"
                            className="px-3.5 py-2 text-secondary"
                          >
                            {p.reynolds.toLocaleString()}
                          </td>
                          <td
                            data-label="Max Cl"
                            className="px-3.5 py-2 text-primary"
                          >
                            {p.summary.max_cl.toFixed(3)}
                          </td>
                          <td
                            data-label="Stall α"
                            className="px-3.5 py-2 text-[#E4E4E7]"
                          >
                            {p.summary.stall_alpha.toFixed(1)}°
                          </td>
                          <td
                            data-label="Max L/D"
                            className="px-3.5 py-2 text-primary"
                          >
                            {p.summary.max_ld.toFixed(2)}
                          </td>
                          <td
                            data-label="Best L/D α"
                            className="px-3.5 py-2 text-[#E4E4E7]"
                          >
                            {p.summary.best_ld_alpha.toFixed(1)}°
                          </td>
                          <td
                            data-label="Zero lift α"
                            className="px-3.5 py-2 text-secondary"
                          >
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
              <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-line bg-panel text-xs text-muted">
                No polar curves loaded yet. Select an airfoil above or run a
                comparison via chat.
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
            {sizingData && sizingDirty && (
              <div role="status">
                Last calculated values · recalculate after editing inputs.
              </div>
            )}
            {sizingData ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Wing Area (S)
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp
                        to={sizingData.wing_area_m2}
                        decimals={4}
                        suffix=" m²"
                      />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      {(sizingData.wing_area_m2 * 100).toFixed(1)} dm²
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Aspect Ratio (AR)
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp to={sizingData.aspect_ratio} decimals={2} />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      Span² / Area
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Wing Loading
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp
                        to={sizingData.wing_loading_g_dm2}
                        decimals={2}
                        suffix=" g/dm²"
                      />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      MTOW / Wing Area
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Reynolds Number
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp
                        to={Math.round(sizingData.reynolds_number)}
                        decimals={0}
                      />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      ν ={" "}
                      {sizingData.assumptions.kinematic_viscosity_m2_s.toExponential(
                        2,
                      )}{" "}
                      m²/s
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Stall Speed (V<sub>stall</sub>)
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp
                        to={sizingData.stall_speed_ms}
                        decimals={2}
                        suffix=" m/s"
                      />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      C<sub>L,max</sub> = {sizingData.assumptions.cl_max}
                    </div>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                      BLDC Motor Thrust (0.6:1)
                    </div>
                    <div className="mt-1 text-xl font-bold text-primary">
                      <CountUp
                        to={Math.round(
                          sizingData.recommended_thrust.trainer_cargo.thrust_g,
                        )}
                        decimals={0}
                        suffix=" g"
                      />
                    </div>
                    <div className="telemetry-num mt-1 text-[11px] text-muted">
                      {sizingData.recommended_thrust.trainer_cargo.thrust_n.toFixed(
                        1,
                      )}{" "}
                      N (
                      {sizingData.recommended_thrust.trainer_cargo.thrust_kgf.toFixed(
                        2,
                      )}{" "}
                      kgf)
                    </div>
                  </SpotlightCard>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <SpotlightCard>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
                      Cargo / Trainer Target (0.6:1 T/W)
                    </div>
                    <div className="mt-1.5 text-2xl font-bold text-primary">
                      <CountUp
                        to={Math.round(
                          sizingData.recommended_thrust.trainer_cargo.thrust_g,
                        )}
                        decimals={0}
                        suffix=" g thrust"
                      />
                    </div>
                    <p className="telemetry-num mt-1 text-xs text-muted">
                      {sizingData.recommended_thrust.trainer_cargo.thrust_kgf.toFixed(
                        3,
                      )}{" "}
                      kgf ·{" "}
                      {sizingData.recommended_thrust.trainer_cargo.thrust_n.toFixed(
                        2,
                      )}{" "}
                      N
                    </p>
                  </SpotlightCard>

                  <SpotlightCard>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
                      Aerobatic Target (1.1:1 T/W)
                    </div>
                    <div className="mt-1.5 text-2xl font-bold text-primary">
                      <CountUp
                        to={Math.round(
                          sizingData.recommended_thrust.aerobatic.thrust_g,
                        )}
                        decimals={0}
                        suffix=" g thrust"
                      />
                    </div>
                    <p className="telemetry-num mt-1 text-xs text-muted">
                      {sizingData.recommended_thrust.aerobatic.thrust_kgf.toFixed(
                        3,
                      )}{" "}
                      kgf ·{" "}
                      {sizingData.recommended_thrust.aerobatic.thrust_n.toFixed(
                        2,
                      )}{" "}
                      N
                    </p>
                  </SpotlightCard>
                </div>
              </>
            ) : (
              <div className="rounded-md border border-dashed border-line bg-panel p-5 text-xs text-muted">
                Enter the aircraft mass, wing dimensions and cruise speed to
                estimate loading, stall speed and thrust.
              </div>
            )}

            {/* Direct Deterministic Sizing Calculator */}
            <form
              onChange={() => setSizingDirty(true)}
              onSubmit={handleManualSizing}
              className="rounded-md border border-hairline bg-panel p-4"
            >
              <div className="mb-3 flex items-center gap-2">
                <Calculator
                  className="h-4 w-4 text-secondary"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                  Wing parameters
                </h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label
                    htmlFor="sizing-mtow"
                    className="mb-1 block text-[11px] text-secondary"
                  >
                    MTOW (kg)
                  </label>
                  <input
                    id="sizing-mtow"
                    type="number"
                    step="0.05"
                    min="0.05"
                    required
                    value={mtowKg}
                    onChange={(e) => setMtowKg(e.target.value)}
                    className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sizing-span"
                    className="mb-1 block text-[11px] text-secondary"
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
                    className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sizing-chord"
                    className="mb-1 block text-[11px] text-secondary"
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
                    className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sizing-speed"
                    className="mb-1 block text-[11px] text-secondary"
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
                    className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={sizingSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-canvas transition hover:bg-cyan-200 disabled:opacity-50"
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
        <p className="disclosure">
          Conceptual design estimates · Validate against measured flight data.
        </p>
      </div>
    </section>
  );
}
