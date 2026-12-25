"use client";
import { demo } from "@/lib/demo";

import { useEffect, useId, useMemo, useState } from "react";
import type { Data } from "plotly.js";
import {
  AlertCircle,
  BatteryCharging,
  Box,
  ChevronDown,
  Download,
  FileText,
  Info,
  Mountain,
  Pin,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { Orbit } from "./Orbit";
import { Planform } from "./Planform";
import { PlotlyChart } from "./PlotlyChart";
import { GuardrailsDiagnosticPanel } from "./GuardrailsPanel";
import { TradeStudyPanel, type VariantBFormState } from "./TradeStudyPanel";
import { CountUp } from "@/components/ui/CountUp";
import { DecryptedText } from "@/components/ui/DecryptedText";
import { ShinyText } from "@/components/ui/ShinyText";
import { SpotlightCard } from "@/components/ui/SpotlightCard";
import { StaggerItem, StaggerList } from "@/components/ui/StaggerList";
import type {
  Aircraft3DData,
  AirfoilSummary,
  RunwaySurface,
  StaticMarginThresholds,
  Synthesize3DInput,
  TradeStudyRequest,
  TradeStudyResponse,
} from "@/lib/types";

const RUNWAY_SURFACE_META: Record<
  RunwaySurface,
  { label: string; mu: number }
> = {
  paved: { label: "Paved", mu: 0.04 },
  short_grass: { label: "Short Grass", mu: 0.1 },
  long_grass: { label: "Long Grass", mu: 0.2 },
};

const CANONICAL_SM_THRESHOLDS: StaticMarginThresholds = {
  unstable_max_pct: 5.0,
  sensitive_max_pct: 8.0,
  nominal_max_pct: 20.0,
  bands: [
    {
      id: "unstable",
      label: "UNSTABLE (<5%)",
      min_pct: null,
      max_pct: 5.0,
      severity: "fail",
    },
    {
      id: "sensitive",
      label: "SENSITIVE (5-8%)",
      min_pct: 5.0,
      max_pct: 8.0,
      severity: "warn",
    },
    {
      id: "nominal",
      label: "NOMINAL (8-20%)",
      min_pct: 8.0,
      max_pct: 20.0,
      severity: "pass",
    },
    {
      id: "nose_heavy",
      label: "NOSE-HEAVY (>20%)",
      min_pct: 20.0,
      max_pct: null,
      severity: "warn",
    },
  ],
};

interface Aircraft3DStudioProps {
  data: Aircraft3DData | null;
  tradeStudyData?: TradeStudyResponse | null;
  airfoilsCatalog?: AirfoilSummary[];
  onSynthesize: (params: Synthesize3DInput) => Promise<void>;
  onRunTradeStudy?: (payload: TradeStudyRequest) => Promise<TradeStudyResponse>;
  onExportXflr5: (params: Synthesize3DInput) => Promise<void>;
  onExportReport: (
    payload: Synthesize3DInput | Aircraft3DData,
  ) => Promise<void>;
  onInspectAirfoil?: (airfoilName: string) => void;
}

interface MissionPresetDefaults {
  mtowKg: string;
  maxSpanCm: string;
  cruiseMs: string;
  stallMs: string;
  taperRatio: string;
  dihedralDeg: string;
  batteryCells: string;
  batteryMah: string;
  propEfficiency: string;
}

const MISSION_LABELS: Record<string, string> = {
  cargo_lifter: "CARGO",
  endurance_glider: "GLIDER",
  trainer: "TRAINER",
  aerobatic: "AEROBATIC",
  sae_aero_regular: "SAE AERO",
  fpv_mapping_uav: "FPV MAP",
  stol_utility: "STOL",
};

const MISSION_PRESETS: Record<string, MissionPresetDefaults> = {
  cargo_lifter: {
    mtowKg: "3.0",
    maxSpanCm: "200",
    cruiseMs: "14.0",
    stallMs: "8.5",
    taperRatio: "1.0",
    dihedralDeg: "3.0",
    batteryCells: "4",
    batteryMah: "3300",
    propEfficiency: "0.65",
  },
  endurance_glider: {
    mtowKg: "1.8",
    maxSpanCm: "240",
    cruiseMs: "11.5",
    stallMs: "6.5",
    taperRatio: "0.65",
    dihedralDeg: "5.0",
    batteryCells: "3",
    batteryMah: "4000",
    propEfficiency: "0.70",
  },
  trainer: {
    mtowKg: "1.6",
    maxSpanCm: "150",
    cruiseMs: "13.0",
    stallMs: "7.5",
    taperRatio: "1.0",
    dihedralDeg: "4.0",
    batteryCells: "3",
    batteryMah: "2200",
    propEfficiency: "0.65",
  },
  aerobatic: {
    mtowKg: "2.0",
    maxSpanCm: "140",
    cruiseMs: "20.0",
    stallMs: "10.0",
    taperRatio: "0.55",
    dihedralDeg: "0.0",
    batteryCells: "6",
    batteryMah: "2600",
    propEfficiency: "0.68",
  },
  sae_aero_regular: {
    mtowKg: "5.0",
    maxSpanCm: "305",
    cruiseMs: "14.0",
    stallMs: "8.0",
    taperRatio: "0.85",
    dihedralDeg: "3.0",
    batteryCells: "4",
    batteryMah: "3300",
    propEfficiency: "0.65",
  },
  fpv_mapping_uav: {
    mtowKg: "2.2",
    maxSpanCm: "180",
    cruiseMs: "16.0",
    stallMs: "9.0",
    taperRatio: "0.75",
    dihedralDeg: "3.0",
    batteryCells: "4",
    batteryMah: "5000",
    propEfficiency: "0.68",
  },
  stol_utility: {
    mtowKg: "2.5",
    maxSpanCm: "175",
    cruiseMs: "12.0",
    stallMs: "6.0",
    taperRatio: "0.95",
    dihedralDeg: "3.5",
    batteryCells: "4",
    batteryMah: "3300",
    propEfficiency: "0.65",
  },
};

function normalizeAirfoilOverride(raw: string): string | undefined {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.toLowerCase() === "auto") return undefined;
  return cleaned;
}

function inputsToVariantBState(
  inputs: Aircraft3DData["inputs"],
  missionType: string,
  label = "Variant B",
  airfoilOverride = "auto",
): VariantBFormState {
  return {
    label,
    missionType,
    mtowKg: String(inputs.mtow_kg),
    maxSpanCm: String(inputs.max_wingspan_cm),
    cruiseMs: String(inputs.cruise_speed_ms),
    stallMs: String(inputs.stall_speed_ms),
    taperRatio: String(inputs.taper_ratio),
    dihedralDeg: String(inputs.dihedral_deg),
    altitudeM: String(inputs.altitude_m ?? 0),
    batteryCells: String(inputs.battery_cells ?? 4),
    batteryMah: String(inputs.battery_mah ?? 2200),
    propEfficiency: String(inputs.prop_efficiency ?? 0.65),
    runwaySurface: inputs.runway_surface ?? "paved",
    airfoilOverride,
  };
}

export function Aircraft3DStudio({
  data,
  tradeStudyData = null,
  airfoilsCatalog = [],
  onSynthesize,
  onRunTradeStudy,
  onExportXflr5,
  onExportReport,
  onInspectAirfoil,
}: Aircraft3DStudioProps) {
  const formHeadingId = useId();
  const briefFormId = useId();
  const cgSliderId = useId();
  const briefAirfoilListId = useId();

  const [missionType, setMissionType] = useState("cargo_lifter");
  const [mtowKg, setMtowKg] = useState("3.0");
  const [maxSpanCm, setMaxSpanCm] = useState("200");
  const [cruiseMs, setCruiseMs] = useState("14.0");
  const [stallMs, setStallMs] = useState("8.5");
  const [taperRatio, setTaperRatio] = useState("1.0");
  const [dihedralDeg, setDihedralDeg] = useState("3.0");
  const [altitudeM, setAltitudeM] = useState("0");
  const [batteryCells, setBatteryCells] = useState("4");
  const [batteryMah, setBatteryMah] = useState("2200");
  const [propEfficiency, setPropEfficiency] = useState("0.65");
  const [runwaySurface, setRunwaySurface] = useState<RunwaySurface>("paved");
  const [airfoilOverride, setAirfoilOverride] = useState("auto");
  const [liveCgPctMac, setLiveCgPctMac] = useState<number>(29.5);

  const [notice, setNotice] = useState("");
  const fields = [
    missionType,
    mtowKg,
    maxSpanCm,
    cruiseMs,
    stallMs,
    taperRatio,
    dihedralDeg,
    altitudeM,
    batteryCells,
    batteryMah,
    propEfficiency,
    runwaySurface,
    airfoilOverride,
  ];
  function saveBrief() {
    try {
      localStorage.setItem("aero-brief", JSON.stringify(fields));
      setNotice("Draft saved on this device");
    } catch {
      setNotice("Local storage unavailable");
    }
  }
  function restoreBrief() {
    try {
      const raw = JSON.parse(localStorage.getItem("aero-brief") || "null");
      if (
        !Array.isArray(raw) ||
        raw.length !== fields.length ||
        !raw.every((v) => typeof v === "string") ||
        !Object.hasOwn(MISSION_PRESETS, raw[0]) ||
        !Object.hasOwn(RUNWAY_SURFACE_META, raw[11])
      )
        throw Error();
      const [
        mission,
        mass,
        span,
        cruise,
        stall,
        taper,
        dihedral,
        alt,
        cells,
        mah,
        eff,
        runway,
        foil,
      ] = raw;
      setMissionType(mission);
      setMtowKg(mass);
      setMaxSpanCm(span);
      setCruiseMs(cruise);
      setStallMs(stall);
      setTaperRatio(taper);
      setDihedralDeg(dihedral);
      setAltitudeM(alt);
      setBatteryCells(cells);
      setBatteryMah(mah);
      setPropEfficiency(eff);
      setRunwaySurface(runway as RunwaySurface);
      setAirfoilOverride(foil);
      setDirty(true);
      setNotice("Loaded draft");
    } catch {
      setNotice("No saved draft available");
    }
  }
  const [dirty, setDirty] = useState(false);
  const [briefExpanded, setBriefExpanded] = useState(true);
  const [solveSeq, setSolveSeq] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Side-by-Side Trade Study state (Pinned Baseline A vs Editable Variant B)
  const [tradePanelOpen, setTradePanelOpen] = useState(false);
  const [pinnedBaselineLabel, setPinnedBaselineLabel] = useState("Baseline A");
  const [pinnedBaselineInput, setPinnedBaselineInput] =
    useState<Synthesize3DInput | null>(null);
  const [pinnedBaselineData, setPinnedBaselineData] =
    useState<Aircraft3DData | null>(null);
  const [activeTradeResult, setActiveTradeResult] =
    useState<TradeStudyResponse | null>(null);
  const [isRunningTrade, setIsRunningTrade] = useState(false);
  const [tradeErrorMsg, setTradeErrorMsg] = useState<string | null>(null);
  const [variantB, setVariantB] = useState<VariantBFormState>({
    label: "Variant B",
    missionType: "cargo_lifter",
    mtowKg: "3.0",
    maxSpanCm: "200",
    cruiseMs: "14.0",
    stallMs: "8.5",
    taperRatio: "1.0",
    dihedralDeg: "3.0",
    altitudeM: "0",
    batteryCells: "4",
    batteryMah: "2200",
    propEfficiency: "0.65",
    runwaySurface: "paved",
    airfoilOverride: "e423",
  });

  // Sync Mission Brief form inputs and collapse drawer to maximize 3D viewport when a solve arrives
  useEffect(() => {
    if (!data) return;
    setDirty(false);
    setMissionType(data.mission_type);
    setMtowKg(String(data.inputs.mtow_kg));
    setMaxSpanCm(String(data.inputs.max_wingspan_cm));
    setCruiseMs(String(data.inputs.cruise_speed_ms));
    setStallMs(String(data.inputs.stall_speed_ms));
    setTaperRatio(String(data.inputs.taper_ratio));
    setDihedralDeg(String(data.inputs.dihedral_deg));
    setAltitudeM(
      String(data.inputs.altitude_m ?? data.flight_envelope?.altitude_m ?? 0),
    );
    setBatteryCells(
      String(
        data.inputs.battery_cells ?? data.flight_envelope?.battery_cells ?? 4,
      ),
    );
    setBatteryMah(
      String(
        data.inputs.battery_mah ?? data.flight_envelope?.battery_mah ?? 2200,
      ),
    );
    setPropEfficiency(
      String(
        data.inputs.prop_efficiency ??
          data.flight_envelope?.prop_efficiency ??
          0.65,
      ),
    );
    setRunwaySurface(
      data.inputs.runway_surface ??
        data.flight_envelope?.runway_surface ??
        "paved",
    );
    setAirfoilOverride(data.inputs.airfoil_override ?? "auto");
    setLiveCgPctMac(data.sizing.cg_pct_mac ?? 29.5);
    setSolveSeq((s) => s + 1);
    setBriefExpanded(false);
  }, [data]);

  // Sync Trade Study results coming directly from Co-pilot chat (compare_3d_designs)
  useEffect(() => {
    if (!tradeStudyData) return;
    setActiveTradeResult(tradeStudyData);
    setTradePanelOpen(true);
    setTradeErrorMsg(null);
    setPinnedBaselineLabel(tradeStudyData.label_a);
    setPinnedBaselineData(tradeStudyData.config_a);
    setPinnedBaselineInput({
      mission_type: tradeStudyData.config_a.mission_type,
      mtow_kg: tradeStudyData.config_a.inputs.mtow_kg,
      max_wingspan_cm: tradeStudyData.config_a.inputs.max_wingspan_cm,
      cruise_speed_ms: tradeStudyData.config_a.inputs.cruise_speed_ms,
      stall_speed_ms: tradeStudyData.config_a.inputs.stall_speed_ms,
      taper_ratio: tradeStudyData.config_a.inputs.taper_ratio,
      dihedral_deg: tradeStudyData.config_a.inputs.dihedral_deg,
      altitude_m: tradeStudyData.config_a.inputs.altitude_m ?? 0,
      battery_cells: tradeStudyData.config_a.inputs.battery_cells ?? 4,
      battery_mah: tradeStudyData.config_a.inputs.battery_mah ?? 2200,
      prop_efficiency: tradeStudyData.config_a.inputs.prop_efficiency ?? 0.65,
      runway_surface:
        tradeStudyData.config_a.inputs.runway_surface ??
        tradeStudyData.config_a.flight_envelope?.runway_surface ??
        "paved",
      airfoil_override:
        tradeStudyData.config_a.inputs.airfoil_override ??
        tradeStudyData.config_a.airfoil_selected,
    });
    setVariantB(
      inputsToVariantBState(
        tradeStudyData.config_b.inputs,
        tradeStudyData.config_b.mission_type,
        tradeStudyData.label_b,
        tradeStudyData.config_b.inputs.airfoil_override ??
          tradeStudyData.config_b.airfoil_selected,
      ),
    );
  }, [tradeStudyData]);

  const briefAirfoilOptions = useMemo(() => {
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
    const merged = [...quick];
    for (const af of airfoilsCatalog.slice(0, 300)) {
      if (!seen.has(af.name)) {
        seen.add(af.name);
        merged.push(af.name);
      }
    }
    return merged;
  }, [airfoilsCatalog]);

  const handleMissionPresetChange = (nextMission: string) => {
    setMissionType(nextMission);
    const preset = MISSION_PRESETS[nextMission];
    if (!preset) return;
    setMtowKg(preset.mtowKg);
    setMaxSpanCm(preset.maxSpanCm);
    setCruiseMs(preset.cruiseMs);
    setStallMs(preset.stallMs);
    setTaperRatio(preset.taperRatio);
    setDihedralDeg(preset.dihedralDeg);
    setBatteryCells(preset.batteryCells);
    setBatteryMah(preset.batteryMah);
    setPropEfficiency(preset.propEfficiency);
    setAirfoilOverride("auto");
  };

  const buildParams = (): Synthesize3DInput | null => {
    const mtow = parseFloat(mtowKg);
    const span = parseFloat(maxSpanCm);
    const cruise = parseFloat(cruiseMs);
    const stall = parseFloat(stallMs);
    const taper = parseFloat(taperRatio);
    const dihedral = parseFloat(dihedralDeg);
    const altitude = parseFloat(altitudeM);
    const cells = parseInt(batteryCells, 10);
    const mah = parseInt(batteryMah, 10);
    const propEff = parseFloat(propEfficiency);

    if (
      !Number.isFinite(mtow) ||
      !Number.isFinite(span) ||
      !Number.isFinite(cruise) ||
      !Number.isFinite(stall) ||
      !Number.isFinite(taper) ||
      !Number.isFinite(dihedral) ||
      !Number.isFinite(altitude) ||
      !Number.isFinite(cells) ||
      !Number.isFinite(mah) ||
      !Number.isFinite(propEff)
    ) {
      setErrorMsg("All mission parameters must be valid numbers.");
      return null;
    }
    if (cruise <= stall) {
      setErrorMsg("Cruise speed must be strictly greater than stall speed.");
      return null;
    }
    if (altitude < 0 || altitude > 10000) {
      setErrorMsg("Altitude must be between 0 m and 10,000 m.");
      return null;
    }
    if (propEff <= 0.2 || propEff > 0.95) {
      setErrorMsg("Prop efficiency must be between 0.21 and 0.95.");
      return null;
    }
    return {
      mission_type: missionType,
      mtow_kg: mtow,
      max_wingspan_cm: span,
      cruise_speed_ms: cruise,
      stall_speed_ms: stall,
      taper_ratio: taper,
      dihedral_deg: dihedral,
      altitude_m: altitude,
      battery_cells: cells,
      battery_mah: mah,
      prop_efficiency: propEff,
      runway_surface: runwaySurface,
      airfoil_override: normalizeAirfoilOverride(airfoilOverride),
    };
  };

  const handleSynthesizeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const params = buildParams();
    if (!params) return;

    setIsRunning(true);
    try {
      await onSynthesize(params);
      setTradePanelOpen(false);
      setActiveTradeResult(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "3D VLM synthesis failed.",
      );
    } finally {
      setIsRunning(false);
    }
  };

  const handlePinBaselineA = () => {
    if (!data) return;
    const pinnedParams: Synthesize3DInput = {
      mission_type: data.mission_type,
      mtow_kg: data.inputs.mtow_kg,
      max_wingspan_cm: data.inputs.max_wingspan_cm,
      cruise_speed_ms: data.inputs.cruise_speed_ms,
      stall_speed_ms: data.inputs.stall_speed_ms,
      taper_ratio: data.inputs.taper_ratio,
      dihedral_deg: data.inputs.dihedral_deg,
      altitude_m:
        data.inputs.altitude_m ?? data.flight_envelope?.altitude_m ?? 0,
      battery_cells:
        data.inputs.battery_cells ?? data.flight_envelope?.battery_cells ?? 4,
      battery_mah:
        data.inputs.battery_mah ?? data.flight_envelope?.battery_mah ?? 2200,
      prop_efficiency:
        data.inputs.prop_efficiency ??
        data.flight_envelope?.prop_efficiency ??
        0.65,
      runway_surface:
        data.inputs.runway_surface ??
        data.flight_envelope?.runway_surface ??
        "paved",
      airfoil_override: data.inputs.airfoil_override ?? data.airfoil_selected,
    };
    const nextSuggestedB =
      data.top_airfoil_candidates.find(
        (c) => c.toLowerCase() !== data.airfoil_selected.toLowerCase(),
      ) ?? "e423";

    setPinnedBaselineLabel(
      `Baseline A (${data.airfoil_selected.toUpperCase()})`,
    );
    setPinnedBaselineInput(pinnedParams);
    setPinnedBaselineData(data);
    setVariantB(
      inputsToVariantBState(
        data.inputs,
        data.mission_type,
        "Variant B",
        nextSuggestedB,
      ),
    );
    setActiveTradeResult(null);
    setTradeErrorMsg(null);
    setTradePanelOpen(true);
  };

  const handleRunTradeStudyClick = async () => {
    if (!pinnedBaselineInput || !onRunTradeStudy) return;
    setTradeErrorMsg(null);

    const mtowB = parseFloat(variantB.mtowKg);
    const spanB = parseFloat(variantB.maxSpanCm);
    const cruiseB = parseFloat(variantB.cruiseMs);
    const stallB = parseFloat(variantB.stallMs);
    const taperB = parseFloat(variantB.taperRatio);
    const dihedralB = parseFloat(variantB.dihedralDeg);
    const altB = parseFloat(variantB.altitudeM);
    const cellsB = parseInt(variantB.batteryCells, 10);
    const mahB = parseInt(variantB.batteryMah, 10);
    const effB = parseFloat(variantB.propEfficiency);

    if (
      !Number.isFinite(mtowB) ||
      !Number.isFinite(spanB) ||
      !Number.isFinite(cruiseB) ||
      !Number.isFinite(stallB) ||
      !Number.isFinite(taperB) ||
      !Number.isFinite(dihedralB) ||
      !Number.isFinite(altB) ||
      !Number.isFinite(cellsB) ||
      !Number.isFinite(mahB) ||
      !Number.isFinite(effB)
    ) {
      setTradeErrorMsg("All Variant B parameters must be valid numbers.");
      return;
    }
    if (effB <= 0.2 || effB > 0.95) {
      setTradeErrorMsg(
        "Propeller efficiency must exceed 0.20 and be at most 0.95.",
      );
      return;
    }
    if (cruiseB <= stallB) {
      setTradeErrorMsg("Variant B cruise speed must exceed stall speed.");
      return;
    }

    const overrideB = normalizeAirfoilOverride(variantB.airfoilOverride);
    const labelB = overrideB
      ? `Variant B (${overrideB.toUpperCase()})`
      : variantB.label || "Variant B";

    setIsRunningTrade(true);
    try {
      const res = await onRunTradeStudy({
        label_a: pinnedBaselineLabel,
        label_b: labelB,
        config_a: pinnedBaselineInput,
        config_b: {
          mission_type: variantB.missionType,
          mtow_kg: mtowB,
          max_wingspan_cm: spanB,
          cruise_speed_ms: cruiseB,
          stall_speed_ms: stallB,
          taper_ratio: taperB,
          dihedral_deg: dihedralB,
          altitude_m: altB,
          battery_cells: cellsB,
          battery_mah: mahB,
          prop_efficiency: effB,
          runway_surface: variantB.runwaySurface,
          airfoil_override: overrideB,
        },
      });
      setActiveTradeResult(res);
    } catch (err) {
      setTradeErrorMsg(
        err instanceof Error ? err.message : "Trade study failed.",
      );
    } finally {
      setIsRunningTrade(false);
    }
  };

  const handleExportClick = async () => {
    setErrorMsg(null);
    const params = buildParams();
    if (!params) return;
    setIsExporting(true);
    try {
      await onExportXflr5(
        data
          ? {
              ...data.inputs,
              mission_type: data.mission_type,
              airfoil_override: data.airfoil_selected,
              cg_pct_mac: data.sizing.cg_pct_mac,
            }
          : params,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "XFLR5 export failed.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportPdfClick = async () => {
    setErrorMsg(null);
    if (!data || dirty) return;
    setIsExportingPdf(true);
    try {
      await onExportReport(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "PDF report export failed.",
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const solvedCgPctMac = data?.sizing.cg_pct_mac ?? 29.5;
  const isCgAdjusted =
    data !== null && Math.abs(liveCgPctMac - solvedCgPctMac) > 0.05;

  const liveCgXM = useMemo(() => {
    if (!data) return 0;
    const macM = data.sizing.mac_m;
    const xLeMac =
      data.sizing.x_le_mac_m ??
      data.sizing.cg_x_m - (solvedCgPctMac / 100) * macM;
    return xLeMac + (liveCgPctMac / 100) * macM;
  }, [data, liveCgPctMac, solvedCgPctMac]);

  const liveStaticMarginPct = useMemo(() => {
    if (!data) return 0;
    if (!isCgAdjusted) return data.sizing.static_margin_pct;
    const macM = data.sizing.mac_m;
    if (macM <= 0) return data.sizing.static_margin_pct;
    return ((data.sizing.neutral_point_x_m - liveCgXM) / macM) * 100;
  }, [data, isCgAdjusted, liveCgXM]);

  const smThresholds =
    data?.static_margin_thresholds ?? CANONICAL_SM_THRESHOLDS;

  const liveStability = useMemo(() => {
    const unstableBand = smThresholds.bands.find((b) => b.id === "unstable");
    const sensitiveBand = smThresholds.bands.find((b) => b.id === "sensitive");
    const nominalBand = smThresholds.bands.find((b) => b.id === "nominal");
    const noseHeavyBand = smThresholds.bands.find((b) => b.id === "nose_heavy");

    if (liveStaticMarginPct < smThresholds.unstable_max_pct) {
      return {
        badgeText:
          unstableBand?.label ??
          `UNSTABLE (<${smThresholds.unstable_max_pct}%)`,
        tone: "red" as const,
        valueClass: "text-[#ef4444]",
        badgeClass: "border border-[#ef4444]/40 bg-[#ef4444]/15 text-[#ef4444]",
        isDanger: true,
      };
    }
    if (liveStaticMarginPct < smThresholds.sensitive_max_pct) {
      return {
        badgeText:
          sensitiveBand?.label ??
          `SENSITIVE (${smThresholds.unstable_max_pct}-${smThresholds.sensitive_max_pct}%)`,
        tone: "amber" as const,
        valueClass: "text-[#f59e0b]",
        badgeClass: "border border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#f59e0b]",
        isDanger: false,
      };
    }
    if (liveStaticMarginPct <= smThresholds.nominal_max_pct) {
      return {
        badgeText:
          nominalBand?.label ??
          `NOMINAL (${smThresholds.sensitive_max_pct}-${smThresholds.nominal_max_pct}%)`,
        tone: "emerald" as const,
        valueClass: "text-[#10b981]",
        badgeClass: "border border-[#10b981]/40 bg-[#10b981]/15 text-[#10b981]",
        isDanger: false,
      };
    }
    return {
      badgeText:
        noseHeavyBand?.label ??
        `NOSE-HEAVY (>${smThresholds.nominal_max_pct}%)`,
      tone: "amber" as const,
      valueClass: "text-[#f59e0b]",
      badgeClass: "border border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#f59e0b]",
      isDanger: false,
    };
  }, [liveStaticMarginPct, smThresholds]);

  const liveEnvelope = useMemo(() => {
    if (!data) return null;
    const env = data.flight_envelope;
    const solvedCells = data.inputs.battery_cells ?? env?.battery_cells ?? 4;
    const solvedMah = data.inputs.battery_mah ?? env?.battery_mah ?? 2200;
    const solvedEff =
      data.inputs.prop_efficiency ?? env?.prop_efficiency ?? 0.65;
    const solvedSurface: RunwaySurface =
      data.inputs.runway_surface ?? env?.runway_surface ?? "paved";

    const parsedCells = parseInt(batteryCells, 10);
    const cells =
      Number.isFinite(parsedCells) && parsedCells >= 1
        ? parsedCells
        : solvedCells;

    const parsedMah = parseInt(batteryMah, 10);
    const mah =
      Number.isFinite(parsedMah) && parsedMah >= 100 ? parsedMah : solvedMah;

    const parsedEff = parseFloat(propEfficiency);
    const eff =
      Number.isFinite(parsedEff) && parsedEff > 0.2 && parsedEff <= 0.95
        ? parsedEff
        : solvedEff;

    const batteryModified =
      cells !== solvedCells ||
      mah !== solvedMah ||
      Math.abs(eff - solvedEff) > 1e-4;
    const surfaceModified = runwaySurface !== solvedSurface;

    const batteryVoltageV = cells * 3.7;
    const usableEnergyWh = batteryVoltageV * (mah / 1000) * 0.8;
    const elecPowerW =
      data.propulsion.cruise_elec_power_w * (solvedEff / Math.max(eff, 0.1));

    const enduranceMin =
      batteryModified || !env
        ? elecPowerW > 0
          ? (usableEnergyWh / elecPowerW) * 60
          : 0
        : env.endurance_min;

    const rangeKm =
      batteryModified || !env
        ? (data.inputs.cruise_speed_ms * enduranceMin * 60) / 1000
        : env.range_km;

    const surfaceMeta = RUNWAY_SURFACE_META[runwaySurface];
    const activeMu = surfaceModified
      ? surfaceMeta.mu
      : (env?.rolling_friction_mu ?? surfaceMeta.mu);

    let takeoffRollM: number | null = env?.takeoff_roll_m ?? null;
    if (surfaceModified || takeoffRollM === null) {
      const gravity = 9.80665;
      const rho = env?.air_density_kg_m3 ?? 1.225;
      const weightN = data.inputs.mtow_kg * gravity;
      const wingArea = data.sizing.wing_area_m2;
      const aspectRatio = data.sizing.aspect_ratio;
      const vLof = 1.15 * data.inputs.stall_speed_ms;
      const vMean = vLof / Math.SQRT2;
      const clRoll = 0.35;
      const qRoll = 0.5 * rho * vMean * vMean;
      const liftRoll = qRoll * wingArea * clRoll;
      const cdRoll =
        data.aero_3d.cd_profile +
        (clRoll * clRoll) / (Math.PI * aspectRatio * 0.8);
      const dragRoll = qRoll * wingArea * cdRoll;
      const thrustRoll = 0.85 * data.propulsion.static_thrust_n;
      const frictionRoll = activeMu * Math.max(0.0, weightN - liftRoll);
      const aMean = Math.max(
        0.4,
        (gravity * (thrustRoll - dragRoll - frictionRoll)) / weightN,
      );
      takeoffRollM = (vLof * vLof) / (2.0 * aMean);
    }

    return {
      altitudeM: env?.altitude_m ?? data.inputs.altitude_m ?? 0,
      airDensityKgM3: env?.air_density_kg_m3 ?? 1.225,
      cells,
      mah,
      batteryVoltageV,
      usableEnergyWh,
      eff,
      enduranceMin,
      rangeKm,
      climbRateMs: env?.climb_rate_m_s ?? null,
      takeoffRollM,
      runwaySurface,
      runwayLabel: surfaceMeta.label,
      rollingFrictionMu: activeMu,
      isLiveRecalc: batteryModified || surfaceModified,
    };
  }, [data, batteryCells, batteryMah, propEfficiency, runwaySurface]);

  const mesh3dTraces: Data[] = useMemo(() => {
    if (!data) return [];
    const traces: Data[] = [];
    const airframeShades = ["#E4E4E7", "#b0bfd0", "#93a5b9"];

    data.mesh_3d.surfaces.forEach((surf, sIdx) => {
      traces.push({
        type: "mesh3d",
        name: surf.name,
        x: surf.x,
        y: surf.y,
        z: surf.z,
        i: surf.i,
        j: surf.j,
        k: surf.k,
        color: airframeShades[sIdx % airframeShades.length],
        opacity: 0.84,
        flatshading: true,
        showlegend: true,
        hoverinfo: "name",
      } as unknown as Data);

      surf.outlines.forEach((poly, pIdx) => {
        traces.push({
          type: "scatter3d",
          mode: "lines",
          name: `${surf.name} Edge`,
          x: poly.map((p) => p[0]),
          y: poly.map((p) => p[1]),
          z: poly.map((p) => p[2]),
          line: { color: "#51d9fa", width: 2.6 },
          showlegend: pIdx === 0 && false,
          hoverinfo: "skip",
        } as unknown as Data);
      });
    });

    const [, cgy, cgz] = data.mesh_3d.cg;
    traces.push({
      type: "scatter3d",
      mode: "markers+text",
      name: `CG (${liveCgPctMac.toFixed(0)}% MAC)`,
      x: [liveCgXM],
      y: [cgy],
      z: [cgz],
      text: ["CG"],
      textposition: "top center",
      textfont: { color: "#EF4444", size: 11 },
      marker: { size: 6, color: "#EF4444", symbol: "diamond" },
    } as unknown as Data);

    const [npx, npy, npz] = data.mesh_3d.neutral_point;
    traces.push({
      type: "scatter3d",
      mode: "markers+text",
      name: "Neutral Point (NP)",
      x: [npx],
      y: [npy],
      z: [npz],
      text: ["NP"],
      textposition: "bottom center",
      textfont: { color: "#10B981", size: 11 },
      marker: { size: 5, color: "#10B981", symbol: "circle" },
    } as unknown as Data);

    return traces;
  }, [data, liveCgXM, liveCgPctMac]);

  const spanwiseTraces: Data[] = useMemo(() => {
    if (!data) return [];
    return [
      {
        x: data.spanwise_distribution.map((s) => s.y_span_m),
        y: data.spanwise_distribution.map((s) => s.local_cl),
        type: "scatter",
        mode: "lines+markers",
        name: "Local Wing C_l(y)",
        line: { color: "#51d9fa", width: 2.3 },
        marker: { size: 4.5, color: "#51d9fa" },
        fill: "tozeroy",
        fillcolor: "rgba(250, 250, 250, 0.06)",
      },
    ];
  }, [data]);

  const polar3dTraces: Data[] = useMemo(() => {
    if (!data) return [];
    return [
      {
        x: data.polar_3d.alpha,
        y: data.polar_3d.cl,
        type: "scatter",
        mode: "lines+markers",
        name: "3D C_L",
        line: { color: "#51d9fa", width: 2.2 },
        marker: { size: 4, color: "#51d9fa" },
      },
      {
        x: data.polar_3d.alpha,
        y: data.polar_3d.ld,
        type: "scatter",
        mode: "lines+markers",
        name: "3D L/D",
        yaxis: "y2",
        line: { color: "#F59E0B", width: 2.2 },
        marker: { size: 4, color: "#F59E0B" },
      },
    ];
  }, [data]);

  return (
    <div className="space-y-3.5">
      {!data && (
        <p className="text-sm leading-relaxed text-secondary">
          {demo
            ? "Choose a mission and load its saved AeroSandbox solution. Custom VLM, reports and trade studies require the local app."
            : "Adjust the example mission or run it as shown to estimate stability, lift and range."}
        </p>
      )}
      {/* Collapsible Mission Brief Top Bar */}
      <section
        aria-labelledby={formHeadingId}
        className="rounded-md border border-hairline bg-panel p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={briefExpanded}
              onClick={() => setBriefExpanded((prev) => !prev)}
              className="inline-flex items-center gap-2 rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs font-medium text-primary transition hover:border-[#4c6176] hover:bg-[#202e3d]"
            >
              <SlidersHorizontal
                className="h-3.5 w-3.5 text-secondary"
                aria-hidden="true"
              />
              <span id={formHeadingId} className="font-semibold tracking-tight">
                Mission Brief
              </span>
              <span className="hidden font-mono text-[11px] tabular-nums text-muted sm:inline">
                {MISSION_LABELS[missionType] ?? missionType} · {mtowKg}kg ·{" "}
                {maxSpanCm}cm · {cruiseMs}m/s · {altitudeM}m · {batteryCells}S{" "}
                {batteryMah}mAh ·{" "}
                {normalizeAirfoilOverride(airfoilOverride)?.toUpperCase() ??
                  "AUTO"}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-muted transition-transform ${
                  briefExpanded ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {isRunning && (
              <div role="status" aria-live="polite" className="text-xs">
                <ShinyText
                  text={
                    demo
                      ? "Loading saved solution…"
                      : "Running AeroSandbox 3D VLM..."
                  }
                  className="text-[11px]"
                />
              </div>
            )}
          </div>

          {/* Action Controls */}
          <div className="studio-actions flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!data || dirty || isRunning || isRunningTrade}
              onClick={handlePinBaselineA}
              title={
                data
                  ? "Snapshot current Mission Brief & solved aircraft as Baseline A for trade study"
                  : "Run 3D VLM first to pin Baseline A"
              }
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-45 ${
                tradePanelOpen && pinnedBaselineData
                  ? "border-primary/60 bg-[#22303e] text-[#FFFFFF]"
                  : "border-line bg-elevated text-[#E4E4E7] hover:border-[#4c6176] hover:bg-[#202e3d]"
              }`}
            >
              <Pin className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
              <span>Pin baseline A</span>
            </button>

            <button
              type="button"
              disabled={
                dirty ||
                !data ||
                isExportingPdf ||
                isExporting ||
                isRunning ||
                isRunningTrade
              }
              onClick={() => void handleExportPdfClick()}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] border border-line bg-elevated px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#4c6176] hover:bg-[#202e3d] disabled:opacity-50"
            >
              <FileText
                className="h-3.5 w-3.5 text-secondary"
                aria-hidden="true"
              />
              <span>
                {isExportingPdf ? "Generating PDF..." : "Report (.pdf)"}
              </span>
            </button>

            <button
              type="button"
              disabled={
                dirty ||
                !data ||
                isExporting ||
                isExportingPdf ||
                isRunning ||
                isRunningTrade
              }
              onClick={() => void handleExportClick()}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] border border-line bg-elevated px-3 py-1.5 text-xs font-medium text-[#E4E4E7] transition hover:border-[#4c6176] hover:bg-[#202e3d] disabled:opacity-50"
            >
              <Download
                className="h-3.5 w-3.5 text-secondary"
                aria-hidden="true"
              />
              <span>{isExporting ? "Packaging ZIP..." : "XFLR5 (.zip)"}</span>
            </button>

            <button
              type="submit"
              form={briefFormId}
              disabled={isRunning || isRunningTrade}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-medium text-canvas transition hover:bg-cyan-200 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {demo
                  ? "Load VLM result"
                  : isRunning
                    ? "Solving VLM..."
                    : "Run 3D VLM"}
              </span>
            </button>
          </div>
        </div>

        {/* Collapsible Form Body */}
        <form
          onChange={() => {
            setDirty(true);
            setNotice("");
          }}
          id={briefFormId}
          onSubmit={handleSynthesizeSubmit}
          className={
            briefExpanded ? "mt-3 border-t border-hairline pt-3" : "hidden"
          }
        >
          <fieldset disabled={isRunning || isRunningTrade}>
            <Planform
              mission={missionType}
              values={[
                mtowKg,
                maxSpanCm,
                stallMs,
                taperRatio,
                altitudeM,
                cruiseMs,
                dihedralDeg,
              ]}
            />
            <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
              <div>
                <label
                  htmlFor="studio-mission"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Mission Type
                </label>
                <select
                  id="studio-mission"
                  name="mission_type"
                  value={missionType}
                  onChange={(e) => handleMissionPresetChange(e.target.value)}
                  className="w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                >
                  <option value="cargo_lifter">Cargo Lifter</option>
                  <option value="endurance_glider">Endurance Glider</option>
                  <option value="trainer">Trainer</option>
                  <option value="aerobatic">Aerobatic</option>
                  <option value="sae_aero_regular">SAE Aero Regular</option>
                  <option value="fpv_mapping_uav">FPV Mapping UAV</option>
                  <option value="stol_utility">STOL Utility</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="studio-mtow"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  MTOW (kg)
                </label>
                <input
                  id="studio-mtow"
                  name="mtow_kg"
                  type="number"
                  step="0.1"
                  min="0.1"
                  required
                  value={mtowKg}
                  onChange={(e) => setMtowKg(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="mtow adjustment"
                  min="0.1"
                  max={Math.max(20, Number(mtowKg) || 0)}
                  step="0.1"
                  value={mtowKg}
                  onChange={(e) => setMtowKg(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-span"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Max Span (cm)
                </label>
                <input
                  id="studio-span"
                  name="max_wingspan_cm"
                  type="number"
                  step="1"
                  min="25"
                  required
                  value={maxSpanCm}
                  onChange={(e) => setMaxSpanCm(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="span adjustment"
                  min="25"
                  max={Math.max(600, Number(maxSpanCm) || 0)}
                  step="1"
                  value={maxSpanCm}
                  onChange={(e) => setMaxSpanCm(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-cruise"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Cruise (m/s)
                </label>
                <input
                  id="studio-cruise"
                  name="cruise_speed_ms"
                  type="number"
                  step="0.5"
                  min="3"
                  required
                  value={cruiseMs}
                  onChange={(e) => setCruiseMs(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="cruise adjustment"
                  min="3"
                  max={Math.max(60, Number(cruiseMs) || 0)}
                  step="0.5"
                  value={cruiseMs}
                  onChange={(e) => setCruiseMs(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-stall"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Stall (m/s)
                </label>
                <input
                  id="studio-stall"
                  name="stall_speed_ms"
                  type="number"
                  step="0.5"
                  min="2"
                  required
                  value={stallMs}
                  onChange={(e) => setStallMs(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="stall adjustment"
                  min="2"
                  max={Math.max(30, Number(stallMs) || 0)}
                  step="0.5"
                  value={stallMs}
                  onChange={(e) => setStallMs(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-taper"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Taper Ratio (λ)
                </label>
                <input
                  id="studio-taper"
                  name="taper_ratio"
                  type="number"
                  step="0.05"
                  min="0.25"
                  max="1.0"
                  required
                  value={taperRatio}
                  onChange={(e) => setTaperRatio(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="taper adjustment"
                  min="0.25"
                  max={Math.max(1, Number(taperRatio) || 0)}
                  step="0.05"
                  value={taperRatio}
                  onChange={(e) => setTaperRatio(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-dihedral"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Dihedral (°)
                </label>
                <input
                  id="studio-dihedral"
                  name="dihedral_deg"
                  type="number"
                  step="0.5"
                  min="-5"
                  max="15"
                  required
                  value={dihedralDeg}
                  onChange={(e) => setDihedralDeg(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="dihedral adjustment"
                  min="-5"
                  max={Math.max(15, Number(dihedralDeg) || 0)}
                  step="0.5"
                  value={dihedralDeg}
                  onChange={(e) => setDihedralDeg(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-altitude"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Altitude (m ASL)
                </label>
                <input
                  id="studio-altitude"
                  name="altitude_m"
                  type="number"
                  step="50"
                  min="0"
                  max="10000"
                  required
                  value={altitudeM}
                  onChange={(e) => setAltitudeM(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
                <input
                  type="range"
                  className="w-full"
                  aria-label="altitude adjustment"
                  min="0"
                  max={Math.max(10000, Number(altitudeM) || 0)}
                  step="50"
                  value={altitudeM}
                  onChange={(e) => setAltitudeM(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="studio-battery-cells"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  LiPo Pack (S)
                </label>
                <select
                  id="studio-battery-cells"
                  name="battery_cells"
                  value={batteryCells}
                  onChange={(e) => setBatteryCells(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                >
                  <option value="3">3S (11.1V)</option>
                  <option value="4">4S (14.8V)</option>
                  <option value="6">6S (22.2V)</option>
                  {!["3", "4", "6"].includes(batteryCells) && (
                    <option value={batteryCells}>
                      {batteryCells}S ({(Number(batteryCells) * 3.7).toFixed(1)}
                      V)
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="studio-battery-mah"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Capacity (mAh)
                </label>
                <input
                  id="studio-battery-mah"
                  name="battery_mah"
                  type="number"
                  step="100"
                  min="300"
                  max="30000"
                  required
                  value={batteryMah}
                  onChange={(e) => setBatteryMah(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="studio-prop-eff"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Prop Eff (η)
                </label>
                <input
                  id="studio-prop-eff"
                  name="prop_efficiency"
                  type="number"
                  step="0.01"
                  min="0.21"
                  max="0.95"
                  required
                  value={propEfficiency}
                  onChange={(e) => setPropEfficiency(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="studio-runway-surface"
                  className="mb-1 block text-[11px] font-medium text-secondary"
                >
                  Runway Surface
                </label>
                <select
                  id="studio-runway-surface"
                  name="runway_surface"
                  value={runwaySurface}
                  onChange={(e) =>
                    setRunwaySurface(e.target.value as RunwaySurface)
                  }
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary focus:border-[#4c6176] focus:outline-none"
                >
                  <option value="paved">Paved (μ=0.04)</option>
                  <option value="short_grass">Short Grass (μ=0.10)</option>
                  <option value="long_grass">Long Grass (μ=0.20)</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-1">
                  <label
                    htmlFor="studio-airfoil-override"
                    className="block text-[11px] font-medium text-secondary"
                  >
                    Airfoil Override
                  </label>
                  {normalizeAirfoilOverride(airfoilOverride) && (
                    <button
                      type="button"
                      onClick={() => setAirfoilOverride("auto")}
                      className="font-mono text-[10px] text-primary underline underline-offset-2"
                    >
                      Auto
                    </button>
                  )}
                </div>
                <input
                  id="studio-airfoil-override"
                  name="airfoil_override"
                  type="text"
                  list={briefAirfoilListId}
                  placeholder="auto (optimal DB pick)"
                  value={airfoilOverride}
                  onChange={(e) => setAirfoilOverride(e.target.value)}
                  className="telemetry-num w-full rounded-[4px] border border-line bg-elevated px-2.5 py-1.5 text-xs text-primary placeholder:text-muted focus:border-[#4c6176] focus:outline-none"
                />
                <datalist id={briefAirfoilListId}>
                  <option value="auto">Auto-Select Optimal</option>
                  {briefAirfoilOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="rail">
              <button type="button" onClick={saveBrief}>
                Save draft
              </button>
              <button type="button" onClick={restoreBrief}>
                Load draft
              </button>
              <button
                type="button"
                onClick={() => {
                  handleMissionPresetChange(missionType);
                  setAltitudeM("0");
                  setRunwaySurface("paved");
                  setDirty(true);
                  setNotice("");
                }}
              >
                Reset preset
              </button>
              <span aria-live="polite">{notice}</span>
            </div>
          </fieldset>
        </form>
        {dirty && (
          <div role="status">
            Draft changes · Run 3D VLM to refresh the solved aircraft and enable
            exports.
          </div>
        )}
        {data && !dirty && (
          <p className="caption">
            Exports use the solved configuration. Live CG adjustments are
            previews only.
          </p>
        )}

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
      </section>

      {tradePanelOpen && (
        <TradeStudyPanel
          baselineLabel={pinnedBaselineLabel}
          baselineInput={pinnedBaselineInput}
          baselineData={pinnedBaselineData}
          tradeResult={activeTradeResult}
          airfoilsCatalog={airfoilsCatalog}
          variantB={variantB}
          isRunning={isRunningTrade}
          errorMsg={tradeErrorMsg}
          onChangeVariantB={(patch) => {
            setActiveTradeResult(null);
            setVariantB((prev) => ({ ...prev, ...patch }));
          }}
          onRunTradeStudy={() => void handleRunTradeStudyClick()}
          onClose={() => setTradePanelOpen(false)}
        />
      )}

      {data && !tradePanelOpen && (
        <>
          <div className="chart-title">
            <h3>{dirty ? "Last solved aircraft" : "Aircraft geometry"}</h3>
            <span>{data.mission_type.replaceAll("_", " ")}</span>
          </div>
          <Orbit a={data} />
        </>
      )}
      {data ? (
        <>
          {/* Top 4 Telemetry SpotlightCards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <SpotlightCard>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                  Static Margin
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider ${liveStability.badgeClass}`}
                >
                  {!liveStability.isDanger ? (
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                  )}
                  {isCgAdjusted ? (
                    <span>{liveStability.badgeText}</span>
                  ) : (
                    <DecryptedText
                      text={liveStability.badgeText}
                      triggerKey={solveSeq}
                    />
                  )}
                </span>
              </div>
              <div className="mt-1.5 text-xl font-bold text-primary">
                {isCgAdjusted ? (
                  <span className="font-mono tabular-nums">
                    {liveStaticMarginPct.toFixed(1)}% MAC
                  </span>
                ) : (
                  <CountUp
                    to={liveStaticMarginPct}
                    decimals={1}
                    suffix="% MAC"
                  />
                )}
              </div>
              <div className="telemetry-num mt-1 text-[11px] text-muted">
                dC<sub>m</sub>/dα {data.aero_3d.dcm_dalpha_per_deg.toFixed(4)}/°
                · NP {data.sizing.neutral_point_x_m.toFixed(3)} m
              </div>
            </SpotlightCard>

            <SpotlightCard>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                  3D VLM L/D
                </span>
                <span className="telemetry-num text-[10px] text-muted">
                  α={data.aero_3d.cruise_alpha_deg.toFixed(1)}°
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 text-xl font-bold text-primary">
                <CountUp to={data.aero_3d.ld_3d} decimals={2} />
                <span className="telemetry-num text-xs font-medium text-secondary">
                  · C<sub>L</sub>{" "}
                  <CountUp to={data.aero_3d.cl_3d} decimals={3} />
                </span>
              </div>
              <div className="telemetry-num mt-1 text-[11px] text-muted">
                C<sub>D,i</sub> {data.aero_3d.cd_induced.toFixed(4)} · C
                <sub>D</sub> {data.aero_3d.cd_total.toFixed(4)}
              </div>
            </SpotlightCard>

            <SpotlightCard>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                  Wing Loading
                </span>
                <span className="telemetry-num text-[10px] text-primary">
                  {data.airfoil_selected.toUpperCase()}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 text-xl font-bold text-primary">
                <CountUp
                  to={data.sizing.wing_loading_g_dm2}
                  decimals={1}
                  suffix=" g/dm²"
                />
              </div>
              <div className="telemetry-num mt-1 text-[11px] text-muted">
                S={data.sizing.wing_area_m2.toFixed(3)}m² · AR{" "}
                {data.sizing.aspect_ratio.toFixed(2)} · S<sub>H</sub>=
                {data.sizing.h_tail_area_m2.toFixed(3)}m²
              </div>
            </SpotlightCard>

            <SpotlightCard>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                  Motor Thrust
                </span>
                <span className="telemetry-num text-[10px] text-muted">
                  {data.propulsion.recommended_tw_ratio.toFixed(1)}:1 T/W
                </span>
              </div>
              <div className="mt-1.5 text-xl font-bold text-primary">
                <CountUp
                  to={Math.round(data.propulsion.static_thrust_g)}
                  decimals={0}
                  suffix=" g"
                />
              </div>
              <div className="telemetry-num mt-1 text-[11px] text-muted">
                CG {liveCgXM.toFixed(3)}m ({liveCgPctMac.toFixed(1)}% MAC) · P
                <sub>elec</sub> {data.propulsion.cruise_elec_power_w.toFixed(0)}{" "}
                W
              </div>
            </SpotlightCard>
          </div>

          {/* Flight Envelope Telemetry Strip */}
          {liveEnvelope && (
            <section
              aria-label="Flight Envelope Telemetry"
              className="rounded-md border border-hairline bg-panel p-3"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BatteryCharging
                    className="h-3.5 w-3.5 text-secondary"
                    aria-hidden="true"
                  />
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                    Flight Envelope · {liveEnvelope.cells}S {liveEnvelope.mah}
                    mAh LiPo ({liveEnvelope.usableEnergyWh.toFixed(1)} Wh
                    usable)
                  </h3>
                  {liveEnvelope.isLiveRecalc && (
                    <span className="rounded-[4px] border border-line bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-primary">
                      LIVE PACK RECALC
                    </span>
                  )}
                </div>
                <span className="telemetry-num inline-flex items-center gap-1 text-[11px] text-secondary">
                  <Mountain className="h-3 w-3 text-muted" aria-hidden="true" />
                  ISA h={liveEnvelope.altitudeM.toFixed(0)}m · ρ=
                  {liveEnvelope.airDensityKgM3.toFixed(3)} kg/m³
                </span>
              </div>

              <div className="grid gap-2.5 grid-cols-2 xl:grid-cols-4">
                <div className="rounded-[4px] border border-hairline bg-elevated px-3 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-secondary">
                    Endurance
                  </div>
                  <div className="telemetry-num mt-0.5 text-base font-bold text-primary">
                    {liveEnvelope.enduranceMin.toFixed(1)}{" "}
                    <span className="text-xs font-normal text-secondary">
                      min
                    </span>
                  </div>
                  <div className="telemetry-num text-[10px] text-muted">
                    η={liveEnvelope.eff.toFixed(2)} · 80% DoD reserve
                  </div>
                </div>

                <div className="rounded-[4px] border border-hairline bg-elevated px-3 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-secondary">
                    Mission Range
                  </div>
                  <div className="telemetry-num mt-0.5 text-base font-bold text-primary">
                    {liveEnvelope.rangeKm.toFixed(1)}{" "}
                    <span className="text-xs font-normal text-secondary">
                      km
                    </span>
                  </div>
                  <div className="telemetry-num text-[10px] text-muted">
                    V<sub>cruise</sub> {data.inputs.cruise_speed_ms.toFixed(1)}{" "}
                    m/s
                  </div>
                </div>

                <div className="rounded-[4px] border border-hairline bg-elevated px-3 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-secondary">
                    Climb Rate (ROC)
                  </div>
                  <div className="telemetry-num mt-0.5 text-base font-bold text-primary">
                    {liveEnvelope.climbRateMs !== null
                      ? liveEnvelope.climbRateMs.toFixed(2)
                      : "—"}{" "}
                    <span className="text-xs font-normal text-secondary">
                      m/s
                    </span>
                  </div>
                  <div className="telemetry-num text-[10px] text-muted">
                    Excess thrust at V<sub>cruise</sub>
                  </div>
                </div>

                <div className="rounded-[4px] border border-hairline bg-elevated px-3 py-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-secondary">
                    Takeoff Roll
                  </div>
                  <div className="telemetry-num mt-0.5 text-base font-bold text-primary">
                    {liveEnvelope.takeoffRollM !== null
                      ? liveEnvelope.takeoffRollM.toFixed(1)
                      : "—"}{" "}
                    <span className="text-xs font-normal text-secondary">
                      m
                    </span>
                  </div>
                  <div className="telemetry-num text-[10px] text-muted">
                    {liveEnvelope.runwayLabel} μ=
                    {liveEnvelope.rollingFrictionMu.toFixed(2)} · 1.15× V
                    <sub>stall</sub>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Interactive Live CG & Static Margin Slider */}
          <section
            aria-labelledby={cgSliderId}
            className="rounded-md border border-hairline bg-panel p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  id={cgSliderId}
                  htmlFor={`${cgSliderId}-input`}
                  className="text-xs font-semibold uppercase tracking-wider text-primary"
                >
                  Interactive CG &amp; Static Margin
                </label>
                <span className="telemetry-num rounded-[4px] border border-line bg-elevated px-2 py-0.5 text-[11px] text-primary">
                  CG {liveCgPctMac.toFixed(1)}% MAC ({liveCgXM.toFixed(3)} m)
                </span>
                <span className="telemetry-num text-[11px] text-secondary">
                  → SM{" "}
                  <strong className="text-primary">
                    {liveStaticMarginPct.toFixed(1)}%
                  </strong>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider ${liveStability.badgeClass}`}
                >
                  {liveStability.badgeText}
                </span>
              </div>

              <button
                type="button"
                disabled={!isCgAdjusted}
                onClick={() => setLiveCgPctMac(solvedCgPctMac)}
                className="inline-flex items-center gap-1 rounded-[4px] border border-line bg-elevated px-2.5 py-1 text-[11px] font-medium text-[#E4E4E7] transition hover:border-[#4c6176] hover:bg-[#202e3d] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset CG ({solvedCgPctMac.toFixed(0)}%)</span>
              </button>
            </div>

            <div className="mt-2.5 flex items-center gap-3">
              <span className="telemetry-num shrink-0 text-[10px] text-muted">
                15% Fwd
              </span>
              <input
                id={`${cgSliderId}-input`}
                type="range"
                min={15}
                max={40}
                step={0.5}
                value={liveCgPctMac}
                onChange={(e) => setLiveCgPctMac(parseFloat(e.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-[4px] bg-line accent-primary"
              />
              <span className="telemetry-num shrink-0 text-[10px] text-muted">
                40% Aft
              </span>
            </div>
          </section>

          {/* Flight-Readiness & Aerodynamic Guardrails Panel */}
          {data.guardrails && data.guardrails.length > 0 && (
            <GuardrailsDiagnosticPanel checks={data.guardrails} />
          )}

          {/* 1. Interactive 3D Aircraft Viewport + Staggered Top 3 Matched Airfoils */}
          <div className="rounded-md border border-hairline bg-panel p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Box
                  className="h-3.5 w-3.5 text-secondary"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                  3D VLM Viewport · {data.airfoil_selected.toUpperCase()} +{" "}
                  {data.tail_airfoil.toUpperCase()}
                </h3>
                <span className="telemetry-num hidden text-[11px] text-muted sm:inline">
                  Span {data.sizing.wingspan_cm.toFixed(0)}cm · MAC{" "}
                  {(data.sizing.mac_m * 100).toFixed(1)}cm · Tail Arm{" "}
                  {(data.sizing.tail_arm_m * 100).toFixed(1)}cm
                </span>
              </div>

              <StaggerList
                ariaLabel="Top matched database airfoils"
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                  Top 3 Match:
                </span>
                {data.top_airfoil_candidates.slice(0, 3).map((afName, idx) => {
                  const isActive =
                    afName.toLowerCase() ===
                    data.airfoil_selected.toLowerCase();
                  return (
                    <StaggerItem key={`${afName}-${solveSeq}`} index={idx}>
                      <button
                        type="button"
                        onClick={() => onInspectAirfoil?.(afName)}
                        className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono text-[10px] transition ${
                          isActive
                            ? "border-primary/60 bg-[#22303e] text-[#FFFFFF]"
                            : "border-line bg-elevated text-secondary hover:border-[#4c6176] hover:bg-[#202e3d] hover:text-primary"
                        }`}
                        title={`Inspect ${afName.toUpperCase()} geometry and 2D polars`}
                      >
                        <span className="text-muted">#{idx + 1}</span>
                        <span>{afName.toUpperCase()}</span>
                      </button>
                    </StaggerItem>
                  );
                })}
              </StaggerList>
            </div>

            <PlotlyChart
              data={mesh3dTraces}
              className="h-[370px] w-full"
              layout={{
                uirevision: String(solveSeq),
                margin: { l: 0, r: 0, t: 32, b: 0 },
                legend: {
                  orientation: "h",
                  yanchor: "bottom",
                  y: 1.0,
                  xanchor: "left",
                  x: 0,
                  bgcolor: "rgba(0,0,0,0)",
                  font: { color: "#b0bfd0", size: 10 },
                },
                scene: {
                  bgcolor: "#101720",
                  aspectmode: "data",
                  camera: { eye: { x: 1.5, y: 1.5, z: 0.85 } },
                  xaxis: {
                    title: { text: "X (m)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                    color: "#b0bfd0",
                  },
                  yaxis: {
                    title: { text: "Y (m)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                    color: "#b0bfd0",
                  },
                  zaxis: {
                    title: { text: "Z (m)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                    color: "#b0bfd0",
                  },
                },
              }}
            />
          </div>

          {/* 2. Spanwise Lift Distribution & 3D VLM Polar */}
          <div className="grid gap-3.5 xl:grid-cols-2">
            <div className="rounded-md border border-hairline bg-panel p-3">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                  Spanwise Lift Distribution (Half-Span)
                </h3>
                <span className="rounded-[4px] border border-line bg-elevated px-2 py-0.5 font-mono text-[10px] text-secondary">
                  {data.aero_3d.tip_stall_risk}
                </span>
              </div>
              <PlotlyChart
                data={spanwiseTraces}
                className="h-60 w-full"
                layout={{
                  xaxis: {
                    title: { text: "Half-Span Station y (m)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                  yaxis: {
                    title: { text: "Section C_l(y)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                }}
              />
            </div>

            <div className="rounded-md border border-hairline bg-panel p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                  3D Aircraft VLM Polar (α ∈ [-4°, 14°])
                </h3>
                <span className="telemetry-num text-[10px] text-muted">
                  CL &amp; L/D Sweep
                </span>
              </div>
              <PlotlyChart
                data={polar3dTraces}
                className="h-60 w-full"
                layout={{
                  xaxis: {
                    title: { text: "α (deg)" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                  yaxis: {
                    title: { text: "3D C_L" },
                    gridcolor: "#22303e",
                    zerolinecolor: "#2c3a4a",
                  },
                  yaxis2: {
                    title: { text: "3D L/D" },
                    overlaying: "y",
                    side: "right",
                    showgrid: false,
                  },
                }}
              />
            </div>
          </div>
        </>
      ) : (
        <div className="rounded-md border border-dashed border-line bg-panel p-10 text-center text-xs text-muted">
          {demo ? (
            "Select a mission and load the precomputed VLM result to inspect the model."
          ) : (
            <>
              Configure the Mission Brief above and click{" "}
              <strong className="font-mono text-primary">Run 3D VLM</strong> (or
              ask the Co-pilot) to solve AeroSandbox 3D VLM polars, static
              margin, and export XFLR5 XML bundles.
            </>
          )}
        </div>
      )}

      {/* Explicit Model Limitations Disclosure */}
      <aside
        aria-label="Model Limitations"
        className="rounded-md border border-hairline bg-panel px-3.5 py-3 text-[11px] leading-relaxed text-secondary"
      >
        <div className="mb-1.5 flex items-center gap-2">
          <Info
            className="h-3.5 w-3.5 shrink-0 text-muted"
            aria-hidden="true"
          />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#E4E4E7]">
            Model Limitations (Conceptual Design Only)
          </span>
        </div>
        <p className="text-secondary">
          AeroCopilot computes aerodynamic and performance metrics for{" "}
          <strong className="font-medium text-[#E4E4E7]">
            conceptual aircraft sizing and trade studies only
          </strong>{" "}
          (not structural design or flight certification):
        </p>
        <ul className="mt-1.5 space-y-1 text-muted">
          <li>
            • <span className="text-secondary">Inviscid Thin-Surface VLM:</span>{" "}
            AeroSandbox Vortex Lattice Method omits fuselage
            parasitic/interference drag, wing-body fairings, and 3D
            boundary-layer flow separation.
          </li>
          <li>
            •{" "}
            <span className="text-secondary">
              2D Stall &amp; Drag Approximation:
            </span>{" "}
            Stall onset and section profile drag are interpolated from 2D
            NeuralFoil polars at MAC Reynolds number without 3D cross-flow
            separation or compressibility effects.
          </li>
          <li>
            •{" "}
            <span className="text-secondary">
              1st-Order Performance Models:
            </span>{" "}
            Ground takeoff roll, climb rate, and LiPo endurance use analytical
            quasi-steady models (fixed rolling lift/μ, constant drivetrain
            efficiency, and 80% usable capacity).
          </li>
        </ul>
      </aside>
    </div>
  );
}
