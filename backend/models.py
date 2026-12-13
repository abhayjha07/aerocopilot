"""SQL DDL definitions and Pydantic models for AeroCopilot."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

EMBEDDING_DIM = 768

CREATE_VECTOR_EXTENSION_SQL = "CREATE EXTENSION IF NOT EXISTS vector;"

CREATE_AIRFOILS_TABLE_SQL = f"""
CREATE TABLE IF NOT EXISTS airfoils (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    max_thickness DOUBLE PRECISION NOT NULL,
    max_camber DOUBLE PRECISION NOT NULL,
    coordinates JSONB NOT NULL,
    description TEXT,
    category_tags TEXT[] NOT NULL DEFAULT ARRAY['general']::TEXT[],
    embedding VECTOR({EMBEDDING_DIM})
);
"""

MIGRATE_AIRFOILS_TABLE_SQL = (
    "ALTER TABLE airfoils ADD COLUMN IF NOT EXISTS category_tags TEXT[] NOT NULL DEFAULT ARRAY['general']::TEXT[];",
)

CREATE_AERO_DOCS_TABLE_SQL = f"""
CREATE TABLE IF NOT EXISTS aero_docs (
    id SERIAL PRIMARY KEY,
    source_file TEXT NOT NULL,
    chunk_text TEXT NOT NULL,
    embedding VECTOR({EMBEDDING_DIM})
);
"""

CREATE_RAG_METADATA_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS rag_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""

CREATE_INDEXES_SQL = (
    "CREATE INDEX IF NOT EXISTS idx_airfoils_name ON airfoils (name);",
    "CREATE INDEX IF NOT EXISTS idx_airfoils_category_tags ON airfoils USING GIN (category_tags);",
    "CREATE INDEX IF NOT EXISTS idx_airfoils_tsv ON airfoils USING GIN (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(description, '')));",
    "CREATE INDEX IF NOT EXISTS idx_airfoils_embedding_hnsw ON airfoils USING hnsw (embedding vector_cosine_ops);",
    "CREATE INDEX IF NOT EXISTS idx_aero_docs_source_file ON aero_docs (source_file);",
    "CREATE INDEX IF NOT EXISTS idx_aero_docs_tsv ON aero_docs USING GIN (to_tsvector('english', chunk_text));",
    "CREATE INDEX IF NOT EXISTS idx_aero_docs_embedding_hnsw ON aero_docs USING hnsw (embedding vector_cosine_ops);",
)


class AirfoilSummary(BaseModel):
    """Lightweight metadata summary for a stored airfoil."""

    id: int
    name: str
    max_thickness: float
    max_camber: float
    category_tags: list[str] = Field(default_factory=lambda: ["general"])
    description: str | None = None
    point_count: int


class AirfoilRecord(BaseModel):
    """Full database record representation for an airfoil."""

    id: int | None = None
    name: str
    max_thickness: float
    max_camber: float
    coordinates: list[list[float]]
    category_tags: list[str] = Field(default_factory=lambda: ["general"])
    description: str | None = None
    embedding: list[float] | None = None


class AeroDocRecord(BaseModel):
    """Document chunk record for aerodynamics RAG storage."""

    id: int | None = None
    source_file: str
    chunk_text: str
    embedding: list[float] | None = None


class GuardrailCheck(BaseModel):
    """Deterministic aerospace sanity check readout."""

    id: str
    severity: Literal["pass", "warn", "fail"]
    category: str
    title: str
    metric: str
    detail: str
    recommendation: str


class PolarSummary(BaseModel):
    """Summary aerodynamic metrics extracted from a deterministic polar sweep."""

    max_cl: float
    stall_alpha: float
    max_ld: float
    best_ld_alpha: float
    zero_lift_alpha: float | None = None


class PolarAnalysisResponse(BaseModel):
    """Deterministic polar sweep output returned by the NeuralFoil solver."""

    airfoil_name: str
    reynolds: float
    alpha: list[float]
    cl: list[float]
    cd: list[float]
    cm: list[float]
    cl_cd: list[float]
    analysis_confidence: list[float] | None = None
    summary: PolarSummary
    guardrails: list[GuardrailCheck] = Field(default_factory=list)


class WingSizingRequest(BaseModel):
    """Input geometry and mission parameters for RC wing sizing."""

    model_config = {"allow_inf_nan": False}

    mtow_kg: float = Field(..., gt=0, description="Maximum takeoff weight in kilograms")
    wingspan_cm: float = Field(..., gt=0, description="Wingspan in centimeters")
    chord_cm: float = Field(..., gt=0, description="Mean aerodynamic chord in centimeters")
    cruise_speed_ms: float = Field(..., gt=0, description="Target cruise airspeed in m/s")


class ThrustRecommendation(BaseModel):
    """Recommended static motor thrust for a target thrust-to-weight ratio."""

    tw_ratio: float
    thrust_kgf: float
    thrust_g: float
    thrust_n: float


class WingSizingResponse(BaseModel):
    """Deterministic RC wing sizing and propulsion estimates."""

    wing_area_m2: float
    aspect_ratio: float
    wing_loading_g_dm2: float
    reynolds_number: float
    stall_speed_ms: float
    recommended_thrust: dict[str, ThrustRecommendation]
    assumptions: dict[str, float]


class IngestResponse(BaseModel):
    """Result summary for document ingestion into aero_docs."""

    source_file: str
    chunks_stored: int
    characters_processed: int


class ChatHistoryMessage(BaseModel):
    """Single message turn in conversation history."""

    role: str = Field(..., description="'user' or 'assistant'/'model'")
    content: str


class ChatRequest(BaseModel):
    """Input payload for POST /api/chat."""

    message: str = Field(..., min_length=1)
    history: list[ChatHistoryMessage] = Field(default_factory=list)
    provider: Literal["auto", "groq", "gemini"] = Field(
        "auto",
        description="LLM router preference: 'auto' (Groq primary + Gemini fallback), 'groq', or 'gemini'.",
    )


class VisualPayload(BaseModel):
    """Structured physics and geometry objects extracted during agent tool calls."""

    airfoils: list[dict[str, Any]] = Field(default_factory=list)
    polars: list[dict[str, Any]] = Field(default_factory=list)
    sizing: dict[str, Any] | None = None
    aircraft_3d: dict[str, Any] | None = None
    trade_study: dict[str, Any] | None = None


class Synthesize3DRequest(BaseModel):
    """Input mission brief for 3D conceptual aircraft synthesis, VLM, and XFLR5 export."""

    mission_type: str = Field(
        "cargo_lifter",
        description=(
            "Mission profile: cargo_lifter, endurance_glider, trainer, aerobatic, "
            "sae_aero_regular, fpv_mapping_uav, or stol_utility"
        ),
    )
    model_config = {"allow_inf_nan": False}

    mtow_kg: float = Field(..., gt=0, description="Maximum takeoff weight in kg")
    max_wingspan_cm: float = Field(..., gt=20, description="Maximum wingspan constraint in cm")
    cruise_speed_ms: float = Field(..., gt=2, description="Design cruise airspeed in m/s")
    stall_speed_ms: float = Field(..., gt=1, description="Target stall airspeed in m/s")
    taper_ratio: float = Field(1.0, ge=0.25, le=1.0, description="Wing taper ratio (tip/root)")
    dihedral_deg: float = Field(3.0, ge=-5.0, le=15.0, description="Main wing dihedral in degrees")
    altitude_m: float = Field(0.0, ge=0.0, le=10000.0, description="Operating altitude in meters (ISA)")
    battery_cells: int = Field(4, ge=1, le=12, description="LiPo series cell count (e.g. 3S/4S/6S)")
    battery_mah: int = Field(2200, ge=200, le=50000, description="LiPo battery capacity in mAh")
    prop_efficiency: float = Field(
        0.65, gt=0.2, le=0.95, description="Cruise propeller aerodynamic efficiency"
    )
    runway_surface: Literal["paved", "short_grass", "long_grass"] = Field(
        "paved",
        description="Runway rolling resistance surface: paved (mu=0.04), short_grass (mu=0.10), or long_grass (mu=0.20)",
    )
    cg_pct_mac: float | None = Field(
        None,
        ge=15.0,
        le=40.0,
        description="Optional center-of-gravity % MAC override (defaults to mission preset in 25%-33% MAC)",
    )
    airfoil_override: str | None = Field(
        None,
        description="Optional airfoil name override (e.g., goe506, e423, NACA 2412) or 'auto'",
    )


class TradeStudyRequest(BaseModel):
    """Side-by-side Baseline A vs Variant B trade study mission brief pair."""

    label_a: str = Field("Baseline A", min_length=1, max_length=60)
    label_b: str = Field("Variant B", min_length=1, max_length=60)
    config_a: Synthesize3DRequest
    config_b: Synthesize3DRequest


class TradeStudyDeltas(BaseModel):
    """Signed deterministic performance deltas (Variant B minus Baseline A)."""

    ld_delta: float
    cl_delta: float
    cd_total_delta: float
    static_margin_delta_pct: float
    endurance_delta_min: float
    range_delta_km: float
    climb_rate_delta_m_s: float
    takeoff_roll_delta_m: float
    wing_loading_delta_g_dm2: float
    guardrail_counts_a: dict[str, int]
    guardrail_counts_b: dict[str, int]


class TradeStudyResponse(BaseModel):
    """Full side-by-side 3D VLM payloads plus Variant B minus Baseline A deltas."""

    label_a: str
    label_b: str
    config_a: dict[str, Any]
    config_b: dict[str, Any]
    deltas: TradeStudyDeltas
    trade_summary: str


class LatencyMetrics(BaseModel):
    """Breakdown of deterministic tool, LLM, and total wall-clock latency in ms."""

    tool_ms: float = 0.0
    llm_ms: float = 0.0
    total_ms: float = 0.0


class ChatResponse(BaseModel):
    """Response returned by POST /api/chat."""

    reply: str
    tool_calls_used: list[dict[str, Any]] = Field(default_factory=list)
    visual_payload: VisualPayload = Field(default_factory=VisualPayload)
    latency_ms: LatencyMetrics = Field(default_factory=LatencyMetrics)
    provider_used: str = "gemini"
    model_used: str = "gemini-3.5-flash-lite"
    numeric_grounding_status: str = "not_applicable"


class HealthResponse(BaseModel):
    """Backend health check response."""

    status: str
    database: str
    pgvector_enabled: bool
    airfoils_count: int
    aero_docs_count: int
