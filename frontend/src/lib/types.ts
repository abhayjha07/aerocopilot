export interface HealthResponse {
  status: string;
  database: string;
  pgvector_enabled: boolean;
  airfoils_count: number;
  aero_docs_count: number;
}

export interface AirfoilSummary {
  id: number;
  name: string;
  max_thickness: number;
  max_camber: number;
  category_tags: string[];
  description?: string | null;
  point_count: number;
}

export interface AirfoilDetail {
  id?: number | null;
  name: string;
  max_thickness: number;
  max_camber: number;
  coordinates: number[][];
  category_tags: string[];
  description?: string | null;
}

export type GuardrailSeverity = "pass" | "warn" | "fail";

export interface GuardrailCheck {
  id: string;
  severity: GuardrailSeverity;
  category: string;
  title: string;
  metric: string;
  detail: string;
  recommendation: string;
}

export interface PolarSummary {
  max_cl: number;
  stall_alpha: number;
  max_ld: number;
  best_ld_alpha: number;
  zero_lift_alpha: number | null;
}

export interface PolarData {
  airfoil_name: string;
  reynolds: number;
  alpha: number[];
  cl: number[];
  cd: number[];
  cm: number[];
  cl_cd: number[];
  analysis_confidence?: number[] | null;
  summary: PolarSummary;
  guardrails?: GuardrailCheck[];
}

export interface ThrustRecommendation {
  tw_ratio: number;
  thrust_kgf: number;
  thrust_g: number;
  thrust_n: number;
}

export interface WingSizingData {
  wing_area_m2: number;
  aspect_ratio: number;
  wing_loading_g_dm2: number;
  reynolds_number: number;
  stall_speed_ms: number;
  recommended_thrust: {
    trainer_cargo: ThrustRecommendation;
    aerobatic: ThrustRecommendation;
  };
  assumptions: {
    air_density_kg_m3: number;
    kinematic_viscosity_m2_s: number;
    cl_max: number;
    gravity_m_s2: number;
  };
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
}

export interface Aircraft3DMeshSurface {
  name: string;
  color: string;
  x: number[];
  y: number[];
  z: number[];
  i: number[];
  j: number[];
  k: number[];
  outlines: number[][][];
}

export interface SpanwiseStrip {
  y_span_m: number;
  y_norm: number;
  local_cl: number;
  chord_m: number;
  cl_c: number;
  lift_n_per_m: number;
}

export type RunwaySurface = "paved" | "short_grass" | "long_grass";

export interface StaticMarginThresholdBand {
  id: "unstable" | "sensitive" | "nominal" | "nose_heavy";
  label: string;
  min_pct: number | null;
  max_pct: number | null;
  severity: "fail" | "warn" | "pass";
}

export interface StaticMarginThresholds {
  unstable_max_pct: number;
  sensitive_max_pct: number;
  nominal_max_pct: number;
  bands: StaticMarginThresholdBand[];
}

export interface Synthesize3DInput {
  mission_type: string;
  mtow_kg: number;
  max_wingspan_cm: number;
  cruise_speed_ms: number;
  stall_speed_ms: number;
  taper_ratio: number;
  dihedral_deg?: number;
  altitude_m?: number;
  battery_cells?: number;
  battery_mah?: number;
  prop_efficiency?: number;
  runway_surface?: RunwaySurface;
  cg_pct_mac?: number;
  airfoil_override?: string | null;
}

export interface FlightEnvelope {
  altitude_m: number;
  air_density_kg_m3: number;
  battery_cells: number;
  battery_mah: number;
  battery_voltage_v: number;
  usable_energy_wh: number;
  prop_efficiency: number;
  endurance_min: number;
  range_km: number;
  climb_rate_m_s: number;
  takeoff_roll_m: number;
  runway_surface?: RunwaySurface;
  rolling_friction_mu?: number;
}

export interface Aircraft3DData {
  mission_type: string;
  airfoil_selected: string;
  top_airfoil_candidates: string[];
  tail_airfoil: string;
  inputs: {
    mtow_kg: number;
    max_wingspan_cm: number;
    cruise_speed_ms: number;
    stall_speed_ms: number;
    taper_ratio: number;
    dihedral_deg: number;
    altitude_m?: number;
    battery_cells?: number;
    battery_mah?: number;
    prop_efficiency?: number;
    runway_surface?: RunwaySurface;
    airfoil_override?: string | null;
  };
  sizing: {
    wing_area_m2: number;
    wingspan_m: number;
    wingspan_cm: number;
    aspect_ratio: number;
    root_chord_m: number;
    tip_chord_m: number;
    mac_m: number;
    wing_loading_g_dm2: number;
    design_cruise_cl: number;
    reynolds_mac: number;
    cg_x_m: number;
    cg_pct_mac: number;
    x_le_mac_m?: number;
    neutral_point_x_m: number;
    static_margin_pct: number;
    tail_arm_m: number;
    h_tail_area_m2: number;
    h_tail_span_m: number;
    h_tail_chord_m: number;
    v_tail_area_m2: number;
    v_tail_height_m: number;
    v_tail_chord_m: number;
    v_h: number;
    v_v: number;
  };
  propulsion: {
    recommended_tw_ratio: number;
    static_thrust_kgf: number;
    static_thrust_g: number;
    static_thrust_n: number;
    cruise_drag_n: number;
    cruise_aero_power_w: number;
    cruise_elec_power_w: number;
  };
  aero_3d: {
    cruise_alpha_deg: number;
    cl_3d: number;
    cd_induced: number;
    cd_profile: number;
    cd_total: number;
    ld_3d: number;
    cm_cruise: number;
    dcm_dalpha_per_rad: number;
    dcm_dalpha_per_deg: number;
    stability_verdict: string;
    tip_stall_risk: string;
    tip_to_root_cl_ratio: number;
  };
  spanwise_distribution: SpanwiseStrip[];
  polar_3d: {
    alpha: number[];
    cl: number[];
    cd_induced: number[];
    cd_total: number[];
    ld: number[];
    cm: number[];
  };
  mesh_3d: {
    surfaces: Aircraft3DMeshSurface[];
    cg: number[];
    neutral_point: number[];
  };
  flight_envelope?: FlightEnvelope;
  static_margin_thresholds?: StaticMarginThresholds;
  guardrails?: GuardrailCheck[];
}

export interface GuardrailSeverityCounts {
  PASS: number;
  WARN: number;
  FAIL: number;
}

export interface TradeStudyDeltas {
  ld_delta: number;
  cl_delta: number;
  cd_total_delta: number;
  static_margin_delta_pct: number;
  endurance_delta_min: number;
  range_delta_km: number;
  climb_rate_delta_m_s: number;
  takeoff_roll_delta_m: number;
  wing_loading_delta_g_dm2: number;
  guardrail_counts_a: GuardrailSeverityCounts;
  guardrail_counts_b: GuardrailSeverityCounts;
}

export interface TradeStudyRequest {
  label_a?: string;
  label_b?: string;
  config_a: Synthesize3DInput;
  config_b: Synthesize3DInput;
}

export interface TradeStudyResponse {
  label_a: string;
  label_b: string;
  config_a: Aircraft3DData;
  config_b: Aircraft3DData;
  deltas: TradeStudyDeltas;
  trade_summary: string;
}

export interface VisualPayload {
  airfoils: AirfoilDetail[];
  polars: PolarData[];
  sizing: WingSizingData | null;
  aircraft_3d?: Aircraft3DData | null;
  trade_study?: TradeStudyResponse | null;
}

export type LLMProviderPreference = "auto" | "groq" | "gemini";

export interface ChatLatencyMetrics {
  tool_ms: number;
  llm_ms: number;
  total_ms: number;
}

export interface ChatResponse {
  reply: string;
  tool_calls_used: ToolCallRecord[];
  visual_payload: VisualPayload;
  latency_ms?: ChatLatencyMetrics;
  provider_used?: string;
  model_used?: string;
  numeric_grounding_status?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallRecord[];
  providerUsed?: string;
  modelUsed?: string;
  latencyMs?: ChatLatencyMetrics;
  error?: boolean;
}

export interface IngestResponse {
  source_file: string;
  chunks_stored: number;
  characters_processed: number;
}
