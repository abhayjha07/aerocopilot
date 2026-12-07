"""FastAPI entrypoint for AeroCopilot's deterministic aerodynamics & RAG backend."""

from __future__ import annotations

from contextlib import asynccontextmanager
import logging
import os
import time
from typing import AsyncIterator

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import ValidationError

from aero_solver import (
    AirfoilNotFoundError,
    calculate_wing_sizing,
    load_airfoil_record,
    run_polar_analysis,
    save_custom_airfoil_from_dat,
)
from agent import (
    run_chat,
    validate_configured_models,
    warmup_gemini_client,
    warmup_groq_client,
)
from aircraft_3d_solver import (
    build_xflr5_zip_bundle,
    run_trade_study,
    synthesize_and_solve_3d,
)
from database import get_db_connection, init_db
from guardrails import evaluate_aero_guardrails
from models import (
    AirfoilRecord,
    AirfoilSummary,
    ChatRequest,
    ChatResponse,
    HealthResponse,
    IngestResponse,
    PolarAnalysisResponse,
    Synthesize3DRequest,
    TradeStudyRequest,
    TradeStudyResponse,
    WingSizingRequest,
    WingSizingResponse,
)
from rag_engine import (
    extract_text_from_bytes,
    get_embedder,
    hybrid_search_docs,
    ingest_document,
    reembed_aero_docs,
    seed_starter_knowledge,
)
from report_generator import build_engineering_pdf_report

if not logging.getLogger().handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

logger = logging.getLogger("main")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize Postgres, verify aero_docs Gemini embeddings, and warm LLM clients."""
    t0 = time.perf_counter()
    init_db()
    get_embedder()
    seed_starter_knowledge()
    reembed_aero_docs(force=False)
    warmup_groq_client()
    warmup_gemini_client()
    validate_configured_models()
    logger.info(
        "AeroCopilot startup warmup completed in %.1f ms (Gemini embeddings + DB + Groq/Gemini model check).",
        (time.perf_counter() - t0) * 1000.0,
    )
    yield


app = FastAPI(
    title="AeroCopilot Computational Aerodynamics Workbench API",
    version="0.2.0",
    description=(
        "Deterministic NeuralFoil polar solver, dynamic NACA 4/5-digit generator, "
        "Hybrid RAG knowledge engine (gemini-embedding-001 + pgvector + tsvector/ILIKE RRF), "
        "and Multi-LLM tool-calling aerodynamics copilot."
    ),
    lifespan=lifespan,
)

def _parse_allowed_origins() -> list[str]:
    """Parse comma-separated ALLOWED_ORIGINS env var, defaulting to '*' if unset."""
    raw = (os.getenv("ALLOWED_ORIGINS") or "").strip()
    if not raw:
        return ["*"]
    origins = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return origins or ["*"]


_allowed_origins = _parse_allowed_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials="*" not in _allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    """Verify PostgreSQL connectivity, pgvector extension, and seeded row counts."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT current_database();")
                db_name = str(cur.fetchone()[0])

                cur.execute(
                    "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector');"
                )
                pgvector_enabled = bool(cur.fetchone()[0])

                cur.execute("SELECT COUNT(*) FROM airfoils;")
                airfoils_count = int(cur.fetchone()[0])

                cur.execute("SELECT COUNT(*) FROM aero_docs;")
                aero_docs_count = int(cur.fetchone()[0])
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Database unavailable: {exc}") from exc

    return HealthResponse(
        status="ok",
        database=db_name,
        pgvector_enabled=pgvector_enabled,
        airfoils_count=airfoils_count,
        aero_docs_count=aero_docs_count,
    )


@app.get("/api/airfoils", response_model=list[AirfoilSummary])
def list_airfoils(
    category: str | None = Query(None, description="Optional category tag filter"),
    limit: int = Query(100, ge=1, le=10000),
    offset: int = Query(0, ge=0),
) -> list[AirfoilSummary]:
    """List seeded airfoils with geometric summary metrics and category tags."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if category:
                cur.execute(
                    """
                    SELECT id, name, max_thickness, max_camber, category_tags, description,
                           jsonb_array_length(coordinates) AS point_count
                    FROM airfoils
                    WHERE %s = ANY(category_tags)
                    ORDER BY name ASC
                    LIMIT %s OFFSET %s;
                    """,
                    (category.strip().lower(), limit, offset),
                )
            else:
                cur.execute(
                    """
                    SELECT id, name, max_thickness, max_camber, category_tags, description,
                           jsonb_array_length(coordinates) AS point_count
                    FROM airfoils
                    ORDER BY name ASC
                    LIMIT %s OFFSET %s;
                    """,
                    (limit, offset),
                )
            rows = cur.fetchall()

    return [
        AirfoilSummary(
            id=row[0],
            name=row[1],
            max_thickness=row[2],
            max_camber=row[3],
            category_tags=list(row[4] or ["general"]),
            description=row[5],
            point_count=row[6],
        )
        for row in rows
    ]


@app.get("/api/airfoils/{airfoil_name}", response_model=AirfoilRecord)
def get_airfoil_detail(airfoil_name: str) -> AirfoilRecord:
    """Fetch full airfoil geometry and metadata (supports dynamic NACA 4/5-digit)."""
    try:
        record = load_airfoil_record(airfoil_name)
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/design/trade-study", response_model=TradeStudyResponse)
def post_trade_study(payload: TradeStudyRequest) -> dict[str, object]:
    """Run a side-by-side 3D VLM & flight-envelope trade study (Baseline A vs Variant B)."""
    try:
        return run_trade_study(
            label_a=payload.label_a,
            label_b=payload.label_b,
            params_a=payload.config_a.model_dump(),
            params_b=payload.config_b.model_dump(),
        )
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AirfoilRecord(
        id=record["id"],
        name=record["name"],
        max_thickness=record["max_thickness"],
        max_camber=record["max_camber"],
        coordinates=record["coordinates"],
        category_tags=record["category_tags"],
        description=record["description"],
    )


@app.post("/api/airfoils/upload", response_model=AirfoilSummary)
async def upload_airfoil(
    file: UploadFile = File(..., description="Selig or Lednicer .dat airfoil coordinate file"),
    name: str | None = Form(None, description="Optional canonical airfoil name override"),
    description: str | None = Form(None, description="Optional airfoil description"),
) -> AirfoilSummary:
    """Upload a custom .dat airfoil (from XFLR5 or UIUC), parse, normalize, and upsert."""
    filename = file.filename or "custom.dat"
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded .dat file is empty.")

    try:
        raw_text = raw_bytes.decode("utf-8", errors="replace")
        saved = save_custom_airfoil_from_dat(
            filename=filename,
            raw_text=raw_text,
            name=name,
            description=description,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return AirfoilSummary(
        id=saved["id"],
        name=saved["name"],
        max_thickness=saved["max_thickness"],
        max_camber=saved["max_camber"],
        category_tags=saved["category_tags"],
        description=saved["description"],
        point_count=saved["point_count"],
    )


@app.get("/api/polar/{airfoil_name}", response_model=PolarAnalysisResponse)
def get_airfoil_polar(
    airfoil_name: str,
    reynolds: float = Query(250000.0, gt=0, description="Chord Reynolds number"),
    alpha_min: float = Query(-5.0, description="Minimum angle of attack (deg)"),
    alpha_max: float = Query(16.0, description="Maximum angle of attack (deg)"),
    step: float = Query(0.5, gt=0, description="Angle of attack step size (deg)"),
) -> PolarAnalysisResponse:
    """Compute a deterministic NeuralFoil polar sweep (supports dynamic NACA 4/5-digit)."""
    try:
        result = run_polar_analysis(
            airfoil_name=airfoil_name,
            reynolds=reynolds,
            alpha_min=alpha_min,
            alpha_max=alpha_max,
            step=step,
        )
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return PolarAnalysisResponse(**result)


@app.post("/api/wing-sizing", response_model=WingSizingResponse)
def post_wing_sizing(payload: WingSizingRequest) -> WingSizingResponse:
    """Compute deterministic RC wing sizing and static motor thrust recommendations."""
    try:
        result = calculate_wing_sizing(
            mtow_kg=payload.mtow_kg,
            wingspan_cm=payload.wingspan_cm,
            chord_cm=payload.chord_cm,
            cruise_speed_ms=payload.cruise_speed_ms,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return WingSizingResponse(**result)


@app.post("/api/design/synthesize-3d")
def post_synthesize_3d(payload: Synthesize3DRequest) -> dict[str, object]:
    """Synthesize a 3D aircraft and run AeroSandbox VLM + NeuralFoil drag analysis."""
    try:
        return synthesize_and_solve_3d(
            mission_type=payload.mission_type,
            mtow_kg=payload.mtow_kg,
            max_wingspan_cm=payload.max_wingspan_cm,
            cruise_speed_ms=payload.cruise_speed_ms,
            stall_speed_ms=payload.stall_speed_ms,
            taper_ratio=payload.taper_ratio,
            dihedral_deg=payload.dihedral_deg,
            altitude_m=payload.altitude_m,
            battery_cells=payload.battery_cells,
            battery_mah=payload.battery_mah,
            prop_efficiency=payload.prop_efficiency,
            runway_surface=payload.runway_surface,
            cg_pct_mac=payload.cg_pct_mac,
            airfoil_override=payload.airfoil_override,
        )
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/design/trade-study", response_model=TradeStudyResponse)
def post_trade_study(payload: TradeStudyRequest) -> dict[str, object]:
    """Run a side-by-side 3D VLM & flight-envelope trade study (Baseline A vs Variant B)."""
    try:
        return run_trade_study(
            label_a=payload.label_a,
            label_b=payload.label_b,
            params_a=payload.config_a.model_dump(),
            params_b=payload.config_b.model_dump(),
        )
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/design/export-xflr5")
def post_export_xflr5(payload: Synthesize3DRequest) -> Response:
    """Export XFLR5 v6 <explane> XML + .dat airfoil files + IMPORT_GUIDE.txt ZIP."""
    try:
        zip_bytes, zip_filename, _ = build_xflr5_zip_bundle(
            mission_type=payload.mission_type,
            mtow_kg=payload.mtow_kg,
            max_wingspan_cm=payload.max_wingspan_cm,
            cruise_speed_ms=payload.cruise_speed_ms,
            stall_speed_ms=payload.stall_speed_ms,
            taper_ratio=payload.taper_ratio,
            dihedral_deg=payload.dihedral_deg,
            altitude_m=payload.altitude_m,
            cg_pct_mac=payload.cg_pct_mac,
            airfoil_override=payload.airfoil_override,
        )
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.post("/api/design/export-report")
def post_export_report(payload: dict[str, object] = Body(...)) -> Response:
    """Export a multi-section PDF engineering report from Synthesize3DRequest or synthesized 3D data."""
    try:
        if (
            isinstance(payload.get("sizing"), dict)
            and isinstance(payload.get("aero_3d"), dict)
            and isinstance(payload.get("propulsion"), dict)
        ):
            design = dict(payload)
            if not design.get("guardrails"):
                design["guardrails"] = evaluate_aero_guardrails(design)
        else:
            req = Synthesize3DRequest(**payload)
            design = synthesize_and_solve_3d(
                mission_type=req.mission_type,
                mtow_kg=req.mtow_kg,
                max_wingspan_cm=req.max_wingspan_cm,
                cruise_speed_ms=req.cruise_speed_ms,
                stall_speed_ms=req.stall_speed_ms,
                taper_ratio=req.taper_ratio,
                dihedral_deg=req.dihedral_deg,
                altitude_m=req.altitude_m,
                battery_cells=req.battery_cells,
                battery_mah=req.battery_mah,
                prop_efficiency=req.prop_efficiency,
                runway_surface=req.runway_surface,
                cg_pct_mac=req.cg_pct_mac,
                airfoil_override=req.airfoil_override,
            )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc
    except AirfoilNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    pdf_bytes, pdf_filename = build_engineering_pdf_report(design)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{pdf_filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.post("/api/ingest", response_model=IngestResponse)
async def ingest_knowledge_file(
    file: UploadFile = File(..., description="Aerodynamics document (.pdf, .md, or .txt)"),
) -> IngestResponse:
    """Chunk, embed via gemini-embedding-001 (with SQL fallback), and store document in aero_docs."""
    filename = file.filename or "document.txt"
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded document is empty.")

    try:
        text = extract_text_from_bytes(filename, content)
        result = ingest_document(source_file=filename, text=text)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return IngestResponse(**result)


@app.get("/api/knowledge/search")
def search_knowledge_endpoint(
    q: str = Query(..., min_length=1, description="Aerodynamics knowledge query"),
    top_k: int = Query(5, ge=1, le=20),
) -> dict[str, object]:
    """Query aerodynamics knowledge docs using Hybrid pgvector + tsvector RRF search."""
    hits = hybrid_search_docs(query=q, top_k=top_k)
    return {"query": q, "results": hits}


@app.post("/api/chat", response_model=ChatResponse)
def post_chat(payload: ChatRequest) -> ChatResponse:
    """Run Multi-LLM tool-calling orchestrator (Groq primary + Gemini fallback)."""
    try:
        history = [{"role": h.role, "content": h.content} for h in payload.history]
        result = run_chat(
            message=payload.message,
            history=history,
            provider=payload.provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Chat orchestration error: {exc}") from exc

    return ChatResponse(**result)
