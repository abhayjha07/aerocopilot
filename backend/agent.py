"""Multi-LLM Deterministic Tool-Calling Agent for AeroCopilot (Groq + Gemini)."""

from __future__ import annotations

import json
import logging
import math
import os
import re
import threading
import time
from typing import Any

import httpx
from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from groq import APIError as GroqAPIError
from groq import APITimeoutError as GroqTimeoutError
from groq import Groq

from aero_solver import (
    AIR_DENSITY_SEA_LEVEL_KG_M3,
    GRAVITY_M_S2,
    KINEMATIC_VISCOSITY_SEA_LEVEL_M2_S,
    calculate_wing_sizing,
    load_airfoil_record,
    run_polar_analysis,
    select_mission_airfoils,
)
from models import Synthesize3DRequest
from aircraft_3d_solver import run_trade_study, synthesize_and_solve_3d
from rag_engine import hybrid_search_airfoils, hybrid_search_docs

logger = logging.getLogger("agent")

GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
FALLBACK_GROQ_MODELS = (
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
)
GROQ_TIMEOUT_SECONDS = 15.0  # Strict 15s timeout per Groq completion call

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
)
GEMINI_TIMEOUT_MS = 20_000  # Strict 20s per-request timeout in ms

_gemini_client_lock = threading.Lock()
_cached_gemini_client: genai.Client | None = None
_cached_gemini_key: str | None = None

_groq_client_lock = threading.Lock()
_cached_groq_client: Groq | None = None
_cached_groq_key: str | None = None

_model_catalog_lock = threading.Lock()
_invalid_groq_models: set[str] = set()
_invalid_gemini_models: set[str] = set()


def _format_exc_fallback_context(exc: Exception) -> tuple[str, str, str]:
    """Return structured (http_status_or_timeout, exception_class, clean_snippet) for fallback logs."""
    if isinstance(exc, (GroqTimeoutError, httpx.TimeoutException, TimeoutError)):
        status_label = "TIMEOUT"
    else:
        raw_status = getattr(exc, "status_code", getattr(exc, "code", None))
        status_label = str(raw_status) if raw_status is not None else "N/A"
    exc_cls = type(exc).__name__
    snippet = " ".join(str(exc).split())[:180]
    return status_label, exc_cls, snippet


def _get_groq_model_candidates() -> list[str]:
    """Return deduplicated Groq model fallback chain excluding any validated invalid IDs."""
    configured = [GROQ_MODEL] + [m for m in FALLBACK_GROQ_MODELS if m != GROQ_MODEL]
    with _model_catalog_lock:
        valid = [m for m in configured if m not in _invalid_groq_models]
    return valid or configured


def _get_gemini_model_candidates() -> list[str]:
    """Return deduplicated Gemini model fallback chain excluding any validated invalid IDs."""
    configured = [GEMINI_MODEL] + [m for m in FALLBACK_GEMINI_MODELS if m != GEMINI_MODEL]
    with _model_catalog_lock:
        valid = [m for m in configured if m not in _invalid_gemini_models]
    return valid or configured


def validate_configured_models(
    groq_client: Any | None = None,
    gemini_client: Any | None = None,
    groq_candidates: list[str] | tuple[str, ...] | None = None,
    gemini_candidates: list[str] | tuple[str, ...] | None = None,
    prune_invalid: bool = True,
) -> dict[str, dict[str, list[str]]]:
    """Verify configured Groq and Gemini model IDs against live provider catalogs."""
    groq_chain = list(
        groq_candidates
        if groq_candidates is not None
        else ([GROQ_MODEL] + [m for m in FALLBACK_GROQ_MODELS if m != GROQ_MODEL])
    )
    gemini_chain = list(
        gemini_candidates
        if gemini_candidates is not None
        else ([GEMINI_MODEL] + [m for m in FALLBACK_GEMINI_MODELS if m != GEMINI_MODEL])
    )
    report: dict[str, dict[str, list[str]]] = {
        "groq": {"checked": groq_chain, "valid": [], "invalid": []},
        "gemini": {"checked": gemini_chain, "valid": [], "invalid": []},
    }

    has_groq_key = groq_client is not None or bool((os.getenv("GROQ_API_KEY") or "").strip())
    if has_groq_key:
        try:
            active_groq = groq_client if groq_client is not None else _get_groq_client()
            catalog = active_groq.models.list()
            available_groq = {
                getattr(item, "id", "")
                for item in getattr(catalog, "data", []) or []
                if getattr(item, "id", "")
            }
            valid_g = [m for m in groq_chain if m in available_groq]
            invalid_g = [m for m in groq_chain if m not in available_groq]
            report["groq"]["valid"] = valid_g
            report["groq"]["invalid"] = invalid_g
            for bad_id in invalid_g:
                logger.warning(
                    "[startup-model-check] Groq model '%s' does NOT exist on configured GROQ_API_KEY catalog%s.",
                    bad_id,
                    " (marked invalid & excluded from fallback chain)" if prune_invalid else "",
                )
            if valid_g:
                logger.info(
                    "[startup-model-check] Groq validated %d/%d configured models: %s",
                    len(valid_g),
                    len(groq_chain),
                    valid_g,
                )
            else:
                logger.warning(
                    "[startup-model-check] NONE of configured Groq models %s matched GROQ_API_KEY catalog!",
                    groq_chain,
                )
            if prune_invalid:
                with _model_catalog_lock:
                    _invalid_groq_models.clear()
                    if valid_g:
                        _invalid_groq_models.update(invalid_g)
        except Exception as exc:
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            logger.warning(
                "[startup-model-check] Groq model catalog check failed (status=%s exc=%s detail=%r); keeping configured models.",
                status_label,
                exc_cls,
                snippet,
            )

    has_gemini_key = gemini_client is not None or bool((os.getenv("GEMINI_API_KEY") or "").strip())
    if has_gemini_key:
        try:
            active_gemini = gemini_client if gemini_client is not None else _get_gemini_client()
            available_gemini: set[str] = set()
            for item in active_gemini.models.list():
                raw_name = getattr(item, "name", "") or ""
                if raw_name:
                    available_gemini.add(raw_name)
                    if raw_name.startswith("models/"):
                        available_gemini.add(raw_name[len("models/") :])
            valid_gem = [
                m for m in gemini_chain if m in available_gemini or f"models/{m}" in available_gemini
            ]
            invalid_gem = [m for m in gemini_chain if m not in valid_gem]
            report["gemini"]["valid"] = valid_gem
            report["gemini"]["invalid"] = invalid_gem
            for bad_id in invalid_gem:
                logger.warning(
                    "[startup-model-check] Gemini model '%s' does NOT exist on configured GEMINI_API_KEY catalog%s.",
                    bad_id,
                    " (marked invalid & excluded from fallback chain)" if prune_invalid else "",
                )
            if valid_gem:
                logger.info(
                    "[startup-model-check] Gemini validated %d/%d configured models: %s",
                    len(valid_gem),
                    len(gemini_chain),
                    valid_gem,
                )
            else:
                logger.warning(
                    "[startup-model-check] NONE of configured Gemini models %s matched GEMINI_API_KEY catalog!",
                    gemini_chain,
                )
            if prune_invalid:
                with _model_catalog_lock:
                    _invalid_gemini_models.clear()
                    if valid_gem:
                        _invalid_gemini_models.update(invalid_gem)
        except Exception as exc:
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            logger.warning(
                "[startup-model-check] Gemini model catalog check failed (status=%s exc=%s detail=%r); keeping configured models.",
                status_label,
                exc_cls,
                snippet,
            )

    return report


def _empty_visual_payload() -> dict[str, Any]:
    return {
        "airfoils": [],
        "polars": [],
        "sizing": None,
        "aircraft_3d": None,
        "trade_study": None,
    }


def _groq_extra_kwargs(model_name: str) -> dict[str, Any]:
    """Attach low-latency reasoning effort only for OpenAI GPT-OSS models on Groq."""
    if model_name.startswith("openai/gpt-oss-"):
        return {"reasoning_effort": "low"}
    return {}


def _groq_generate_with_fallback(
    groq_client: Any,
    model_candidates: list[str],
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> tuple[Any, str]:
    """Call Groq chat.completions.create, switching candidate models on 404/transient overload."""
    last_exc: Exception | None = None
    for idx, model_name in enumerate(model_candidates):
        try:
            resp = groq_client.chat.completions.create(
                model=model_name,
                messages=messages,
                tools=tools,
                tool_choice="auto",
                temperature=0.1,
                **_groq_extra_kwargs(model_name),
            )
            return resp, model_name
        except (GroqTimeoutError, httpx.TimeoutException, TimeoutError) as exc:
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            if idx + 1 < len(model_candidates):
                next_model = model_candidates[idx + 1]
                logger.warning(
                    "[fallback] provider=groq failed_model=%s status=%s exc=%s detail=%r -> next_model=%s",
                    model_name,
                    status_label,
                    exc_cls,
                    snippet,
                    next_model,
                )
                last_exc = exc
                continue
            logger.error(
                "[fallback] provider=groq failed_model=%s status=%s exc=%s detail=%r (no more Groq fallback models)",
                model_name,
                status_label,
                exc_cls,
                snippet,
            )
            raise
        except GroqAPIError as exc:
            status_code = getattr(exc, "status_code", None)
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            is_retryable = status_code in (400, 404, 429, 500, 502, 503, 504)
            if is_retryable and idx + 1 < len(model_candidates):
                next_model = model_candidates[idx + 1]
                logger.warning(
                    "[fallback] provider=groq failed_model=%s http_status=%s exc=%s detail=%r -> next_model=%s",
                    model_name,
                    status_label,
                    exc_cls,
                    snippet,
                    next_model,
                )
                last_exc = exc
                continue
            logger.error(
                "[fallback] provider=groq failed_model=%s http_status=%s exc=%s detail=%r (exhausted/non-retryable)",
                model_name,
                status_label,
                exc_cls,
                snippet,
            )
            raise
    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No Groq model candidates available.")


def _generate_with_fallback(
    genai_client: Any,
    model_candidates: list[str],
    contents: list[Any],
    config: Any,
) -> tuple[Any, str]:
    """Call generate_content, falling back cleanly on timeout, 404, or 503 overload."""
    last_exc: Exception | None = None
    for idx, model_name in enumerate(model_candidates):
        try:
            resp = genai_client.models.generate_content(
                model=model_name,
                contents=contents,
                config=config,
            )
            return resp, model_name
        except (httpx.TimeoutException, TimeoutError) as exc:
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            if idx + 1 < len(model_candidates):
                next_model = model_candidates[idx + 1]
                logger.warning(
                    "[fallback] provider=gemini failed_model=%s status=%s exc=%s detail=%r -> next_model=%s",
                    model_name,
                    status_label,
                    exc_cls,
                    snippet,
                    next_model,
                )
                last_exc = exc
                continue
            logger.error(
                "[fallback] provider=gemini failed_model=%s status=%s exc=%s detail=%r (no more Gemini fallback models)",
                model_name,
                status_label,
                exc_cls,
                snippet,
            )
            raise
        except (genai_errors.ClientError, genai_errors.ServerError) as exc:
            code = getattr(exc, "code", None)
            msg = str(exc)
            status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
            is_retryable = code in (404, 429, 500, 503, 504) or any(
                tag in msg
                for tag in ("NOT_FOUND", "UNAVAILABLE", "RESOURCE_EXHAUSTED", "DEADLINE_EXCEEDED")
            )
            if is_retryable and idx + 1 < len(model_candidates):
                next_model = model_candidates[idx + 1]
                logger.warning(
                    "[fallback] provider=gemini failed_model=%s http_status=%s exc=%s detail=%r -> next_model=%s",
                    model_name,
                    status_label,
                    exc_cls,
                    snippet,
                    next_model,
                )
                last_exc = exc
                continue
            logger.error(
                "[fallback] provider=gemini failed_model=%s http_status=%s exc=%s detail=%r (exhausted/non-retryable)",
                model_name,
                status_label,
                exc_cls,
                snippet,
            )
            raise
    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No Gemini model candidates available.")

SYSTEM_INSTRUCTION = """You are AeroCopilot, an expert Computational Aerodynamics & RC Aircraft Design Assistant running natively on macOS.

STRICT ENGINEERING RULES:
1. NEVER guess, recall from memory, estimate, or fabricate aerodynamic coefficients (Cl, Cd, Cm, L/D, stall angle, zero-lift angle), Reynolds numbers, wing loadings, stall speeds, or thrust figures.
2. ALWAYS call the provided deterministic Python tools before citing any numerical airfoil performance, wing sizing calculation, or aerodynamics theory reference.
3. For airfoil comparisons or specific NACA/UIUC checks, invoke `compare_airfoils`. If the user asks about a NACA 4-digit or 5-digit code (e.g., NACA 23012, NACA 6412, NACA 0009), `compare_airfoils` will dynamically generate and solve it.
4. For mission-based airfoil recommendations ("best airfoil for my 1.8m cargo plane / glider / flying wing / trainer / aerobatic model"), invoke `recommend_airfoil` and optionally `calculate_wing_sizing`.
5. When the user requests wing sizing (`calculate_wing_sizing`) and supplies MTOW and wingspan without specifying chord or cruise speed, infer sensible aerodynamic defaults consistent with the stated Reynolds number/mission (e.g., cargo/payload AR ~ 7-8 -> chord ~ 25-28 cm, and cruise speed matching Re ~ 250,000), execute `calculate_wing_sizing`, and state the assumed chord/cruise speed explicitly.
6. For complete 3D aircraft synthesis, VLM aerodynamics (3D CL, induced drag CD_i, spanwise lift distribution, tip-stall risk, static stability dCm/dalpha), or XFLR5-ready plane geometry, invoke `design_and_analyze_3d_aircraft`. If cruise or stall speed is omitted in the prompt, choose reasonable mission speeds (e.g., cargo_lifter: cruise=14 m/s, stall=8.5 m/s; endurance_glider: cruise=11 m/s, stall=6.5 m/s) and state the assumption explicitly.
For endurance optimization by wing taper, invoke optimize_taper. Report all trials, guardrail failures and assumptions. Never describe a sweep as proof of flight safety.
7. When the user asks to compare two airfoils or two design configurations side-by-side on a 3D aircraft mission (a mission trade study, e.g., "Compare S1223 vs E423 on my 3kg cargo lifter" or comparing wingspans/taper/batteries), ALWAYS invoke `compare_3d_designs` so the interactive Trade Study Comparison Matrix and overlaid spanwise lift plot are populated.
8. For aerodynamic principles (viscous vs inviscid flow, Reynolds regimes, static margin, tail volume, reflex stability, trade-offs), invoke `search_aero_knowledge`.
9. Present your final engineering advice concisely in clear structured markdown, quoting only verified values returned by the tools, noting the Reynolds number and any design trade-offs. Format equations in clean readable Unicode or backticks (avoid LaTeX \\(...\\) delimiters)."""


# ---------------------------------------------------------------------------
# 5 Deterministic Python Agent Tools
# ---------------------------------------------------------------------------

def search_airfoils(
    query: str,
    max_thickness_range: tuple[float, float] | list[float] | None = None,
    min_camber: float | None = None,
) -> list[dict[str, Any]]:
    """Hybrid semantic + SQL filter search across the 1,600+ airfoil database."""
    return hybrid_search_airfoils(
        query=query,
        max_thickness_range=max_thickness_range,
        min_camber=min_camber,
        limit=8,
    )


def compare_airfoils(airfoil_names: list[str], reynolds: float) -> list[dict[str, Any]]:
    """Run NeuralFoil deterministically on each airfoil and return summary + polar arrays."""
    if not airfoil_names:
        raise ValueError("airfoil_names must contain at least one airfoil.")
    if reynolds <= 0:
        raise ValueError("reynolds must be positive.")

    results: list[dict[str, Any]] = []
    for raw_name in airfoil_names:
        record = load_airfoil_record(raw_name)
        polar = run_polar_analysis(record["name"], reynolds=float(reynolds))
        polar["max_thickness"] = record["max_thickness"]
        polar["max_camber"] = record["max_camber"]
        polar["category_tags"] = record["category_tags"]
        polar["description"] = record["description"]
        polar["coordinates"] = record["coordinates"]
        results.append(polar)
    return results


def recommend_airfoil(
    mtow_kg: float,
    wingspan_cm: float,
    chord_cm: float,
    mission_type: str,
) -> dict[str, Any]:
    """Compute target Reynolds number, filter 1,600+ DB, and run NeuralFoil on top 3."""
    if mtow_kg <= 0 or wingspan_cm <= 0 or chord_cm <= 0:
        raise ValueError("mtow_kg, wingspan_cm, and chord_cm must be strictly positive.")

    span_m = wingspan_cm / 100.0
    chord_m = chord_cm / 100.0
    wing_area_m2 = span_m * chord_m
    v_stall = math.sqrt(
        (2.0 * mtow_kg * GRAVITY_M_S2)
        / (AIR_DENSITY_SEA_LEVEL_KG_M3 * wing_area_m2 * 1.2)
    )

    speed_multipliers = {
        "endurance_glider": (1.35, 9.0),
        "fpv_mapping_uav": (1.50, 13.0),
        "cargo_lifter": (1.40, 11.0),
        "sae_aero_regular": (1.40, 11.5),
        "stol_utility": (1.30, 10.0),
        "trainer": (1.45, 12.0),
        "flying-wing": (1.60, 15.0),
        "aerobatic": (1.85, 18.0),
    }
    probe_mission, _ = select_mission_airfoils(mission_type, 200000.0, top_n=1)
    mult, min_v = speed_multipliers.get(probe_mission, (1.45, 12.0))
    est_cruise_ms = round(max(min_v, mult * v_stall), 3)
    target_reynolds = round((est_cruise_ms * chord_m) / KINEMATIC_VISCOSITY_SEA_LEVEL_M2_S, 2)
    sizing = calculate_wing_sizing(mtow_kg, wingspan_cm, chord_cm, est_cruise_ms)

    canonical_mission, top_3 = select_mission_airfoils(
        mission_type=mission_type,
        target_reynolds=target_reynolds,
        top_n=3,
    )

    return {
        "mission_type": canonical_mission,
        "estimated_cruise_speed_ms": est_cruise_ms,
        "target_reynolds": target_reynolds,
        "wing_sizing": sizing,
        "candidates_evaluated": len(top_3),
        "recommendations": top_3,
    }


def design_and_analyze_3d_aircraft(
    mission_type: str,
    mtow_kg: float,
    max_wingspan_cm: float,
    cruise_speed_ms: float,
    stall_speed_ms: float,
    taper_ratio: float = 1.0,
    dihedral_deg: float = 3.0,
    altitude_m: float = 0.0,
    battery_cells: int = 4,
    battery_mah: int = 2200,
    prop_efficiency: float = 0.65,
    runway_surface: str = "paved",
    airfoil_override: str | None = None,
) -> dict[str, Any]:
    """Synthesize a 3D aircraft and execute AeroSandbox Vortex Lattice Method analysis."""
    return synthesize_and_solve_3d(
        mission_type=mission_type,
        mtow_kg=mtow_kg,
        max_wingspan_cm=max_wingspan_cm,
        cruise_speed_ms=cruise_speed_ms,
        stall_speed_ms=stall_speed_ms,
        taper_ratio=taper_ratio,
        dihedral_deg=dihedral_deg,
        altitude_m=altitude_m,
        battery_cells=battery_cells,
        battery_mah=battery_mah,
        prop_efficiency=prop_efficiency,
        runway_surface=runway_surface,
        airfoil_override=airfoil_override,
    )


def compare_3d_designs(
    mission_type: str,
    mtow_kg: float,
    max_wingspan_cm: float,
    cruise_speed_ms: float,
    stall_speed_ms: float,
    taper_ratio: float = 1.0,
    dihedral_deg: float = 3.0,
    altitude_m: float = 0.0,
    battery_cells: int = 4,
    battery_mah: int = 2200,
    prop_efficiency: float = 0.65,
    runway_surface: str = "paved",
    label_a: str | None = None,
    label_b: str | None = None,
    airfoil_a: str | None = None,
    airfoil_b: str | None = None,
    mission_type_b: str | None = None,
    mtow_b_kg: float | None = None,
    max_wingspan_b_cm: float | None = None,
    cruise_speed_b_ms: float | None = None,
    stall_speed_b_ms: float | None = None,
    taper_ratio_b: float | None = None,
    dihedral_b_deg: float | None = None,
    altitude_b_m: float | None = None,
    battery_b_cells: int | None = None,
    battery_b_mah: int | None = None,
    prop_efficiency_b: float | None = None,
    runway_surface_b: str | None = None,
) -> dict[str, Any]:
    """Run a side-by-side Baseline A vs Variant B 3D VLM + flight envelope trade study."""
    params_a: dict[str, Any] = {
        "mission_type": mission_type,
        "mtow_kg": mtow_kg,
        "max_wingspan_cm": max_wingspan_cm,
        "cruise_speed_ms": cruise_speed_ms,
        "stall_speed_ms": stall_speed_ms,
        "taper_ratio": taper_ratio,
        "dihedral_deg": dihedral_deg,
        "altitude_m": altitude_m,
        "battery_cells": battery_cells,
        "battery_mah": battery_mah,
        "prop_efficiency": prop_efficiency,
        "runway_surface": runway_surface,
        "airfoil_override": airfoil_a,
    }
    params_b: dict[str, Any] = {
        "mission_type": mission_type_b or mission_type,
        "mtow_kg": mtow_b_kg if mtow_b_kg is not None else mtow_kg,
        "max_wingspan_cm": (
            max_wingspan_b_cm if max_wingspan_b_cm is not None else max_wingspan_cm
        ),
        "cruise_speed_ms": (
            cruise_speed_b_ms if cruise_speed_b_ms is not None else cruise_speed_ms
        ),
        "stall_speed_ms": (
            stall_speed_b_ms if stall_speed_b_ms is not None else stall_speed_ms
        ),
        "taper_ratio": taper_ratio_b if taper_ratio_b is not None else taper_ratio,
        "dihedral_deg": dihedral_b_deg if dihedral_b_deg is not None else dihedral_deg,
        "altitude_m": altitude_b_m if altitude_b_m is not None else altitude_m,
        "battery_cells": (
            battery_b_cells if battery_b_cells is not None else battery_cells
        ),
        "battery_mah": battery_b_mah if battery_b_mah is not None else battery_mah,
        "prop_efficiency": (
            prop_efficiency_b if prop_efficiency_b is not None else prop_efficiency
        ),
        "runway_surface": runway_surface_b or runway_surface,
        "airfoil_override": airfoil_b if airfoil_b is not None else airfoil_a,
    }
    clean_label_a = label_a or (
        f"Baseline A ({airfoil_a.upper()})" if airfoil_a else "Baseline A"
    )
    clean_label_b = label_b or (
        f"Variant B ({airfoil_b.upper()})" if airfoil_b else "Variant B"
    )
    return run_trade_study(
        label_a=clean_label_a,
        label_b=clean_label_b,
        params_a=params_a,
        params_b=params_b,
    )


def search_aero_knowledge(query: str) -> list[dict[str, Any]]:
    """Query the Hybrid RAG engine (pgvector + tsvector RRF) on aero_docs."""
    return hybrid_search_docs(query=query, top_k=5)


# ---------------------------------------------------------------------------
# Gemini Function Calling Declarations & Orchestrator
# ---------------------------------------------------------------------------

def optimize_taper(args, visual_payload):
    """Hold the mission fixed and rank three VLM solutions by cruise endurance."""
    brief = Synthesize3DRequest.model_validate(args)
    if brief.cruise_speed_ms < 1.3 * brief.stall_speed_ms:
        return {"error": "Sweep requires cruise speed at least 1.3 times target stall speed."}
    trials = []
    winner = None
    for ratio in (0.4, 0.7, 1.0):
        mission = brief.model_dump()
        mission["taper_ratio"] = ratio
        result = synthesize_and_solve_3d(**mission)
        checks = result.get("guardrails", [])
        failures = [c["id"] for c in checks if c["severity"] == "fail"]
        minutes = result["flight_envelope"]["endurance_min"]
        trials.append({
            "taper_ratio": ratio, "minutes": minutes,
            "airfoil": result["airfoil_selected"],
            "span_cm": result["sizing"]["wingspan_cm"],
            "failed": failures,
            "warnings": [c["id"] for c in checks if c["severity"] == "warn"],
        })
        if (checks and not failures and 0 < minutes < float("inf")
                and result["sizing"]["wingspan_cm"] <= brief.max_wingspan_cm
                and (winner is None or minutes > winner["minutes"])):
            winner = trials[-1]
            visual_payload["aircraft_3d"] = result
    return {"mission": brief.model_dump(exclude={"taper_ratio"}),
            "trials": trials, "best_passing_trial": winner}


TOOL_DECLARATIONS = [
    types.FunctionDeclaration(
        name="optimize_taper",
        description="Optimize cruise endurance across three wing tapers using VLM and guardrails.",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "mission_type": {"type": "string"},
                **{k: {"type": "number"} for k in (
                    "mtow_kg", "max_wingspan_cm", "cruise_speed_ms", "stall_speed_ms",
                    "altitude_m", "prop_efficiency", "dihedral_deg", "cg_pct_mac")},
                "battery_cells": {"type": "integer"},
                "battery_mah": {"type": "integer"},
                "airfoil_override": {"type": "string"},
            },
            "required": ["mission_type", "mtow_kg", "max_wingspan_cm",
                         "cruise_speed_ms", "stall_speed_ms"],
        },
    ),
    types.FunctionDeclaration(
        name="search_airfoils",
        description=(
            "Search the 1,600+ UIUC & NACA airfoil PostgreSQL database using hybrid semantic "
            "similarity and numeric geometry filters."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Natural language query or airfoil designation (e.g., 'thin thermal glider', 'reflex flying wing', 's3021').",
                },
                "max_thickness_range": {
                    "type": "array",
                    "items": {"type": "number"},
                    "minItems": 2,
                    "maxItems": 2,
                    "description": "Optional [min_thickness, max_thickness] range as chord fraction (e.g., [0.08, 0.13]).",
                },
                "min_camber": {
                    "type": "number",
                    "description": "Optional minimum camber as chord fraction (e.g., 0.03 for 3% camber).",
                },
            },
            "required": ["query"],
        },
    ),
    types.FunctionDeclaration(
        name="compare_airfoils",
        description=(
            "Run deterministic NeuralFoil polar analysis across alpha=-5..16 deg on one or more "
            "airfoils (supports UIUC database airfoils and dynamic NACA 4/5-digit generation)."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "airfoil_names": {
                    "type": "array",
                    "items": {"type": "string"},
                    "minItems": 1,
                    "description": "List of airfoil names or NACA codes (e.g., ['goe506', 's3021', 'NACA 23012']).",
                },
                "reynolds": {
                    "type": "number",
                    "description": "Chord Reynolds number (e.g., 250000).",
                },
            },
            "required": ["airfoil_names", "reynolds"],
        },
    ),
    types.FunctionDeclaration(
        name="recommend_airfoil",
        description=(
            "Compute target Reynolds number from RC aircraft geometry/weight, filter the 1,600+ "
            "airfoil database for the mission, and run NeuralFoil on top candidates to return the top 3."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "mtow_kg": {"type": "number", "description": "Maximum takeoff weight in kg."},
                "wingspan_cm": {"type": "number", "description": "Wingspan in cm."},
                "chord_cm": {"type": "number", "description": "Mean chord in cm."},
                "mission_type": {
                    "type": "string",
                    "description": "One of: cargo/payload, glider/endurance, aerobatic, trainer, or flying-wing.",
                },
            },
            "required": ["mtow_kg", "wingspan_cm", "chord_cm", "mission_type"],
        },
    ),
    types.FunctionDeclaration(
        name="calculate_wing_sizing",
        description=(
            "Deterministically compute wing area, aspect ratio, wing loading (g/dm^2), sea-level "
            "Reynolds number, stall speed, and 0.6:1 trainer / 1.1:1 aerobatic thrust requirements."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "mtow_kg": {"type": "number", "description": "Maximum takeoff weight in kg."},
                "wingspan_cm": {"type": "number", "description": "Wingspan in cm."},
                "chord_cm": {"type": "number", "description": "Mean chord in cm."},
                "cruise_speed_ms": {"type": "number", "description": "Cruise airspeed in m/s."},
            },
            "required": ["mtow_kg", "wingspan_cm", "chord_cm", "cruise_speed_ms"],
        },
    ),
    types.FunctionDeclaration(
        name="search_aero_knowledge",
        description=(
            "Search the aerodynamics knowledge base (viscous/inviscid flow, Reynolds regimes, "
            "static margin, tail volume coefficients, reflex stability, trade-offs) via Hybrid RRF RAG."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Aerodynamics theory or design question."},
            },
            "required": ["query"],
        },
    ),
    types.FunctionDeclaration(
        name="design_and_analyze_3d_aircraft",
        description=(
            "Synthesize a complete 3D RC aircraft (main wing, H-tail, V-tail, mission-calibrated MAC CG, BLDC sizing) "
            "from mission requirements and run AeroSandbox 3D Vortex Lattice Method (VLM) for finite-wing "
            "CL, induced drag CD_i, total CD, 3D L/D, spanwise lift distribution, tip-stall risk, and "
            "longitudinal static stability derivative dCm/dalpha."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "mission_type": {
                    "type": "string",
                    "description": (
                        "One of: cargo_lifter, endurance_glider, trainer, aerobatic, "
                        "sae_aero_regular, fpv_mapping_uav, or stol_utility."
                    ),
                },
                "mtow_kg": {"type": "number", "description": "Maximum takeoff weight in kg."},
                "max_wingspan_cm": {"type": "number", "description": "Maximum allowed wingspan in cm."},
                "cruise_speed_ms": {"type": "number", "description": "Target cruise airspeed in m/s."},
                "stall_speed_ms": {"type": "number", "description": "Target stall airspeed in m/s."},
                "taper_ratio": {
                    "type": "number",
                    "description": "Optional wing taper ratio (tip chord / root chord, 0.25 to 1.0, default 1.0).",
                },
                "dihedral_deg": {
                    "type": "number",
                    "description": "Optional wing dihedral angle in degrees (default 3.0).",
                },
                "altitude_m": {
                    "type": "number",
                    "description": "Optional operating density altitude in meters (default 0.0).",
                },
                "battery_cells": {
                    "type": "integer",
                    "description": "Optional LiPo cell count (3, 4, 6; default 4).",
                },
                "battery_mah": {
                    "type": "integer",
                    "description": "Optional LiPo pack capacity in mAh (default 2200).",
                },
                "prop_efficiency": {
                    "type": "number",
                    "description": "Optional cruise propeller aerodynamic efficiency (default 0.65).",
                },
                "runway_surface": {
                    "type": "string",
                    "description": "Optional takeoff surface: 'paved' (mu=0.04), 'short_grass' (mu=0.10), or 'long_grass' (mu=0.20).",
                },
                "airfoil_override": {
                    "type": "string",
                    "description": "Optional airfoil name override (e.g., 'goe506', 'NACA 2412').",
                },
            },
            "required": [
                "mission_type",
                "mtow_kg",
                "max_wingspan_cm",
                "cruise_speed_ms",
                "stall_speed_ms",
            ],
        },
    ),
    types.FunctionDeclaration(
        name="compare_3d_designs",
        description=(
            "Run a deterministic side-by-side 3D aircraft trade study comparing Baseline A vs Variant B "
            "(two airfoils and/or wingspan, taper, speed, altitude, or battery modifications), computing "
            "deltas across 3D L/D, CL, CD, static margin, endurance, range, climb rate, takeoff roll, "
            "wing loading, and guardrails."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "mission_type": {
                    "type": "string",
                    "description": (
                        "Baseline mission profile: cargo_lifter, endurance_glider, trainer, aerobatic, "
                        "sae_aero_regular, fpv_mapping_uav, or stol_utility."
                    ),
                },
                "mtow_kg": {"type": "number", "description": "Baseline MTOW in kg."},
                "max_wingspan_cm": {"type": "number", "description": "Baseline max wingspan in cm."},
                "cruise_speed_ms": {"type": "number", "description": "Baseline cruise speed in m/s."},
                "stall_speed_ms": {"type": "number", "description": "Baseline stall speed in m/s."},
                "taper_ratio": {"type": "number", "description": "Baseline taper ratio (default 1.0)."},
                "dihedral_deg": {"type": "number", "description": "Baseline dihedral in deg (default 3.0)."},
                "altitude_m": {"type": "number", "description": "Baseline altitude in meters (default 0.0)."},
                "battery_cells": {"type": "integer", "description": "Baseline LiPo cells (default 4)."},
                "battery_mah": {"type": "integer", "description": "Baseline LiPo capacity mAh (default 2200)."},
                "prop_efficiency": {"type": "number", "description": "Baseline prop efficiency (default 0.65)."},
                "runway_surface": {
                    "type": "string",
                    "description": "Baseline runway surface: 'paved' (mu=0.04), 'short_grass' (mu=0.10), or 'long_grass' (mu=0.20).",
                },
                "label_a": {"type": "string", "description": "Optional label for Baseline A."},
                "label_b": {"type": "string", "description": "Optional label for Variant B."},
                "airfoil_a": {"type": "string", "description": "Airfoil for Baseline A (e.g. 's1223', or omit for auto)."},
                "airfoil_b": {"type": "string", "description": "Airfoil for Variant B (e.g. 'e423', 'goe506')."},
                "mission_type_b": {"type": "string", "description": "Optional mission preset override for Variant B."},
                "mtow_b_kg": {"type": "number", "description": "Optional Variant B MTOW in kg."},
                "max_wingspan_b_cm": {"type": "number", "description": "Optional Variant B wingspan in cm."},
                "cruise_speed_b_ms": {"type": "number", "description": "Optional Variant B cruise speed in m/s."},
                "stall_speed_b_ms": {"type": "number", "description": "Optional Variant B stall speed in m/s."},
                "taper_ratio_b": {"type": "number", "description": "Optional Variant B taper ratio."},
                "dihedral_b_deg": {"type": "number", "description": "Optional Variant B dihedral in deg."},
                "altitude_b_m": {"type": "number", "description": "Optional Variant B altitude in meters."},
                "battery_b_cells": {"type": "integer", "description": "Optional Variant B LiPo cells."},
                "battery_b_mah": {"type": "integer", "description": "Optional Variant B LiPo mAh."},
                "prop_efficiency_b": {"type": "number", "description": "Optional Variant B prop efficiency."},
                "runway_surface_b": {"type": "string", "description": "Optional Variant B runway surface ('paved', 'short_grass', 'long_grass')."},
            },
            "required": [
                "mission_type",
                "mtow_kg",
                "max_wingspan_cm",
                "cruise_speed_ms",
                "stall_speed_ms",
            ],
        },
    ),
]

# OpenAI/Groq-compatible tool schemas generated cleanly from the single source of truth above
OPENAI_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": decl.name,
            "description": decl.description,
            "parameters": decl.parameters_json_schema,
        },
    }
    for decl in TOOL_DECLARATIONS
]


def _compact_polar_for_llm(polar: dict[str, Any]) -> dict[str, Any]:
    """Compact polar dict for LLM context while keeping deterministic summary and key points."""
    alphas = polar["alpha"]
    # Sample every ~2 degrees so token usage stays tiny while full arrays go to visual_payload
    indices = [i for i, a in enumerate(alphas) if abs(a % 2.0) < 1e-6 or i in (0, len(alphas) - 1)]
    return {
        "airfoil_name": polar["airfoil_name"],
        "reynolds": polar["reynolds"],
        "max_thickness": polar.get("max_thickness"),
        "max_camber": polar.get("max_camber"),
        "category_tags": polar.get("category_tags"),
        "summary": polar["summary"],
        "sampled_points": [
            {
                "alpha": polar["alpha"][i],
                "cl": polar["cl"][i],
                "cd": polar["cd"][i],
                "cm": polar["cm"][i],
                "cl_cd": polar["cl_cd"][i],
            }
            for i in indices
        ],
    }


def _execute_tool_and_update_visual(
    tool_name: str,
    args: dict[str, Any],
    visual_payload: dict[str, Any],
) -> dict[str, Any]:
    """Invoke a deterministic tool and accumulate structured visual_payload artifacts."""
    seen_airfoils = {a["name"]: a for a in visual_payload["airfoils"]}
    seen_polars = {
        (p["airfoil_name"], p["reynolds"]): p for p in visual_payload["polars"]
    }

    if tool_name == "optimize_taper":
        return optimize_taper(args, visual_payload)

    if tool_name == "search_airfoils":
        matches = search_airfoils(
            query=str(args["query"]),
            max_thickness_range=args.get("max_thickness_range"),
            min_camber=args.get("min_camber"),
        )
        for m in matches[:5]:
            if m["name"] not in seen_airfoils:
                try:
                    rec = load_airfoil_record(m["name"])
                    seen_airfoils[m["name"]] = {
                        "name": rec["name"],
                        "max_thickness": rec["max_thickness"],
                        "max_camber": rec["max_camber"],
                        "category_tags": rec["category_tags"],
                        "description": rec["description"],
                        "coordinates": rec["coordinates"],
                    }
                except Exception:
                    seen_airfoils[m["name"]] = m
        visual_payload["airfoils"] = list(seen_airfoils.values())
        return {"matches": matches}

    if tool_name == "compare_airfoils":
        polars = compare_airfoils(
            airfoil_names=[str(x) for x in args["airfoil_names"]],
            reynolds=float(args["reynolds"]),
        )
        llm_items = []
        for item in polars:
            seen_airfoils[item["airfoil_name"]] = {
                "name": item["airfoil_name"],
                "max_thickness": item.get("max_thickness"),
                "max_camber": item.get("max_camber"),
                "category_tags": item.get("category_tags", []),
                "description": item.get("description"),
                "coordinates": item.get("coordinates", []),
            }
            polar_entry = {
                "airfoil_name": item["airfoil_name"],
                "reynolds": item["reynolds"],
                "alpha": item["alpha"],
                "cl": item["cl"],
                "cd": item["cd"],
                "cm": item["cm"],
                "cl_cd": item["cl_cd"],
                "summary": item["summary"],
                "guardrails": item.get("guardrails", []),
            }
            seen_polars[(item["airfoil_name"], item["reynolds"])] = polar_entry
            llm_items.append(_compact_polar_for_llm(item))

        visual_payload["airfoils"] = list(seen_airfoils.values())
        visual_payload["polars"] = list(seen_polars.values())
        return {"comparisons": llm_items}

    if tool_name == "recommend_airfoil":
        rec_result = recommend_airfoil(
            mtow_kg=float(args["mtow_kg"]),
            wingspan_cm=float(args["wingspan_cm"]),
            chord_cm=float(args["chord_cm"]),
            mission_type=str(args["mission_type"]),
        )
        visual_payload["sizing"] = rec_result["wing_sizing"]
        llm_recs = []
        for rec in rec_result["recommendations"]:
            seen_airfoils[rec["name"]] = {
                "name": rec["name"],
                "max_thickness": rec["max_thickness"],
                "max_camber": rec["max_camber"],
                "category_tags": rec["category_tags"],
                "description": rec["description"],
                "coordinates": rec["coordinates"],
            }
            polar = rec["polar"]
            seen_polars[(polar["airfoil_name"], polar["reynolds"])] = polar
            llm_recs.append(
                {
                    "name": rec["name"],
                    "mission_score": rec["mission_score"],
                    "max_thickness": rec["max_thickness"],
                    "max_camber": rec["max_camber"],
                    "category_tags": rec["category_tags"],
                    "description": rec["description"],
                    "summary": polar["summary"],
                }
            )
        visual_payload["airfoils"] = list(seen_airfoils.values())
        visual_payload["polars"] = list(seen_polars.values())
        return {
            "mission_type": rec_result["mission_type"],
            "estimated_cruise_speed_ms": rec_result["estimated_cruise_speed_ms"],
            "target_reynolds": rec_result["target_reynolds"],
            "wing_sizing": rec_result["wing_sizing"],
            "candidates_evaluated": rec_result["candidates_evaluated"],
            "recommendations": llm_recs,
        }

    if tool_name == "calculate_wing_sizing":
        sizing = calculate_wing_sizing(
            mtow_kg=float(args["mtow_kg"]),
            wingspan_cm=float(args["wingspan_cm"]),
            chord_cm=float(args["chord_cm"]),
            cruise_speed_ms=float(args["cruise_speed_ms"]),
        )
        visual_payload["sizing"] = sizing
        return sizing

    if tool_name == "search_aero_knowledge":
        hits = search_aero_knowledge(query=str(args["query"]))[:3]
        return {"knowledge_chunks": hits}

    if tool_name == "design_and_analyze_3d_aircraft":
        aircraft_3d = design_and_analyze_3d_aircraft(
            mission_type=str(args["mission_type"]),
            mtow_kg=float(args["mtow_kg"]),
            max_wingspan_cm=float(args["max_wingspan_cm"]),
            cruise_speed_ms=float(args["cruise_speed_ms"]),
            stall_speed_ms=float(args["stall_speed_ms"]),
            taper_ratio=float(
                args["taper_ratio"] if args.get("taper_ratio") is not None else 1.0
            ),
            dihedral_deg=float(
                args["dihedral_deg"] if args.get("dihedral_deg") is not None else 3.0
            ),
            altitude_m=float(
                args["altitude_m"] if args.get("altitude_m") is not None else 0.0
            ),
            battery_cells=int(
                args["battery_cells"] if args.get("battery_cells") is not None else 4
            ),
            battery_mah=int(
                args["battery_mah"] if args.get("battery_mah") is not None else 2200
            ),
            prop_efficiency=float(
                args["prop_efficiency"] if args.get("prop_efficiency") is not None else 0.65
            ),
            runway_surface=str(args.get("runway_surface") or "paved"),
            airfoil_override=(
                str(args["airfoil_override"]) if args.get("airfoil_override") else None
            ),
        )
        visual_payload["aircraft_3d"] = aircraft_3d
        try:
            rec = load_airfoil_record(aircraft_3d["airfoil_selected"])
            seen_airfoils[rec["name"]] = {
                "name": rec["name"],
                "max_thickness": rec["max_thickness"],
                "max_camber": rec["max_camber"],
                "category_tags": rec["category_tags"],
                "description": rec["description"],
                "coordinates": rec["coordinates"],
            }
            visual_payload["airfoils"] = list(seen_airfoils.values())
            visual_payload["sizing"] = calculate_wing_sizing(
                mtow_kg=float(args["mtow_kg"]),
                wingspan_cm=aircraft_3d["sizing"]["wingspan_cm"],
                chord_cm=aircraft_3d["sizing"]["mac_m"] * 100.0,
                cruise_speed_ms=float(args["cruise_speed_ms"]),
            )
        except Exception:
            pass

        # Return compact physics summary to Gemini (keep large 3D mesh arrays in visual_payload)
        return {
            "mission_type": aircraft_3d["mission_type"],
            "airfoil_selected": aircraft_3d["airfoil_selected"],
            "top_airfoil_candidates": aircraft_3d["top_airfoil_candidates"],
            "tail_airfoil": aircraft_3d["tail_airfoil"],
            "sizing": aircraft_3d["sizing"],
            "propulsion": aircraft_3d["propulsion"],
            "flight_envelope": aircraft_3d.get("flight_envelope"),
            "aero_3d": aircraft_3d["aero_3d"],
            "guardrails": [
                {"id": g["id"], "severity": g["severity"], "metric": g["metric"], "title": g["title"]}
                for g in aircraft_3d.get("guardrails", [])
            ],
            "spanwise_summary": {
                "root_local_cl": aircraft_3d["spanwise_distribution"][0]["local_cl"],
                "mid_local_cl": aircraft_3d["spanwise_distribution"][
                    len(aircraft_3d["spanwise_distribution"]) // 2
                ]["local_cl"],
                "tip_local_cl": aircraft_3d["spanwise_distribution"][-1]["local_cl"],
                "tip_stall_risk": aircraft_3d["aero_3d"]["tip_stall_risk"],
            },
        }

    if tool_name == "compare_3d_designs":
        trade = compare_3d_designs(
            mission_type=str(args["mission_type"]),
            mtow_kg=float(args["mtow_kg"]),
            max_wingspan_cm=float(args["max_wingspan_cm"]),
            cruise_speed_ms=float(args["cruise_speed_ms"]),
            stall_speed_ms=float(args["stall_speed_ms"]),
            taper_ratio=float(
                args["taper_ratio"] if args.get("taper_ratio") is not None else 1.0
            ),
            dihedral_deg=float(
                args["dihedral_deg"] if args.get("dihedral_deg") is not None else 3.0
            ),
            altitude_m=float(
                args["altitude_m"] if args.get("altitude_m") is not None else 0.0
            ),
            battery_cells=int(
                args["battery_cells"] if args.get("battery_cells") is not None else 4
            ),
            battery_mah=int(
                args["battery_mah"] if args.get("battery_mah") is not None else 2200
            ),
            prop_efficiency=float(
                args["prop_efficiency"] if args.get("prop_efficiency") is not None else 0.65
            ),
            runway_surface=str(args.get("runway_surface") or "paved"),
            label_a=str(args["label_a"]) if args.get("label_a") else None,
            label_b=str(args["label_b"]) if args.get("label_b") else None,
            airfoil_a=str(args["airfoil_a"]) if args.get("airfoil_a") else None,
            airfoil_b=str(args["airfoil_b"]) if args.get("airfoil_b") else None,
            mission_type_b=(
                str(args["mission_type_b"]) if args.get("mission_type_b") else None
            ),
            mtow_b_kg=(
                float(args["mtow_b_kg"]) if args.get("mtow_b_kg") is not None else None
            ),
            max_wingspan_b_cm=(
                float(args["max_wingspan_b_cm"])
                if args.get("max_wingspan_b_cm") is not None
                else None
            ),
            cruise_speed_b_ms=(
                float(args["cruise_speed_b_ms"])
                if args.get("cruise_speed_b_ms") is not None
                else None
            ),
            stall_speed_b_ms=(
                float(args["stall_speed_b_ms"])
                if args.get("stall_speed_b_ms") is not None
                else None
            ),
            taper_ratio_b=(
                float(args["taper_ratio_b"])
                if args.get("taper_ratio_b") is not None
                else None
            ),
            dihedral_b_deg=(
                float(args["dihedral_b_deg"])
                if args.get("dihedral_b_deg") is not None
                else None
            ),
            altitude_b_m=(
                float(args["altitude_b_m"])
                if args.get("altitude_b_m") is not None
                else None
            ),
            battery_b_cells=(
                int(args["battery_b_cells"])
                if args.get("battery_b_cells") is not None
                else None
            ),
            battery_b_mah=(
                int(args["battery_b_mah"])
                if args.get("battery_b_mah") is not None
                else None
            ),
            prop_efficiency_b=(
                float(args["prop_efficiency_b"])
                if args.get("prop_efficiency_b") is not None
                else None
            ),
            runway_surface_b=(
                str(args["runway_surface_b"]) if args.get("runway_surface_b") else None
            ),
        )
        visual_payload["trade_study"] = trade
        visual_payload["aircraft_3d"] = trade["config_b"]
        for cfg_key in ("config_a", "config_b"):
            af_name = trade[cfg_key]["airfoil_selected"]
            try:
                rec = load_airfoil_record(af_name)
                seen_airfoils[rec["name"]] = {
                    "name": rec["name"],
                    "max_thickness": rec["max_thickness"],
                    "max_camber": rec["max_camber"],
                    "category_tags": rec["category_tags"],
                    "description": rec["description"],
                    "coordinates": rec["coordinates"],
                }
            except Exception:
                pass
        visual_payload["airfoils"] = list(seen_airfoils.values())

        def _compact_cfg(cfg: dict[str, Any]) -> dict[str, Any]:
            return {
                "airfoil_selected": cfg["airfoil_selected"],
                "sizing": cfg["sizing"],
                "propulsion": cfg["propulsion"],
                "flight_envelope": cfg.get("flight_envelope"),
                "aero_3d": cfg["aero_3d"],
                "guardrails": [
                    {"id": g["id"], "severity": g["severity"], "metric": g["metric"]}
                    for g in cfg.get("guardrails", [])
                ],
            }

        return {
            "label_a": trade["label_a"],
            "label_b": trade["label_b"],
            "config_a": _compact_cfg(trade["config_a"]),
            "config_b": _compact_cfg(trade["config_b"]),
            "deltas": trade["deltas"],
            "trade_summary": trade["trade_summary"],
        }

    raise ValueError(f"Unknown tool requested by model: '{tool_name}'")


# ---------------------------------------------------------------------------
# Post-Reply Deterministic Numeric Grounding Verifier
# ---------------------------------------------------------------------------

_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_MARKDOWN_LIST_MARKER_RE = re.compile(r"(?m)^\s*(?:#{1,6}\s*)?\d+[.)](?=\s|$)")
_CITATION_INDEX_RE = re.compile(r"\[\d+\]")
_SECTION_REF_RE = re.compile(
    r"\b(?:Section|Step|Part|Item|Figure|Fig\.?|Table|Variant|Phase)\s+\d+(?:\.\d+)*\b",
    re.IGNORECASE,
)
_ORDINAL_RE = re.compile(r"\b\d+(?:st|nd|rd|th)\b", re.IGNORECASE)
_BATTERY_CONFIG_RE = re.compile(r"\b\d+S\b|\b\d+s(?=\s+(?:lipo|li-po|pack|battery|cell))", re.IGNORECASE)
_DIMENSION_TAG_RE = re.compile(r"\b[123][dD]\b")
_NAMED_AIRFOIL_RE = re.compile(
    r"\b(?:"
    r"(?:NACA|GOE|GOETTINGEN|GOTTINGEN|SELIG|EPPLER|WORTMANN|CLARK|FX|HQ|RG|MH|AG|SD|SA|SG)[\s_-]*\d{2,5}(?:[./-]\d{1,4})?[A-Za-z0-9-]*"
    r"|(?:E|S)[\s_-]*\d{3,5}[A-Za-z0-9-]*"
    r")\b",
    re.IGNORECASE,
)
_UNIT_ATTACHED_RE = re.compile(
    r"(?<![A-Za-z0-9_])(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:/\s*)?"
    r"(?:kgf|mAh|km/h|m/s|kg|cm|mm|km|min|deg|Wh|kW|ms|kPa|Pa|rad|Hz|g|m|s|V|W|N)\b",
    re.IGNORECASE,
)
_SCIENTIFIC_K_RE = re.compile(r"(?<![A-Za-z0-9_.])(-?\d+(?:\.\d+)?)[kK]\b")
_POW10_RE = re.compile(
    r"(-?\d+(?:\.\d+)?)\s*[x×]\s*10\^\{?(-?\d+)\}?",
    re.IGNORECASE,
)
_ALPHANUMERIC_IDENT_RE = re.compile(
    r"\b(?:[A-Za-z_][A-Za-z0-9_.-]*\d[A-Za-z0-9_.-]*|\d+[A-Za-z_-]*[A-Za-z_][A-Za-z0-9_.-]*)\b"
)
_RANGE_SEPARATOR_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(%?)\s*[-–]\s*(\d+(?:\.\d+)?)")
_NUMERIC_TOKEN_RE = re.compile(
    r"(?<![A-Za-z0-9_.])(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![A-Za-z0-9_])"
)

_AIRFOIL_NAME_KEYS = {
    "airfoil_name",
    "airfoil_selected",
    "tail_airfoil",
    "name",
    "top_airfoil_candidates",
}


def _collect_airfoil_names(obj: Any, sink: set[str]) -> None:
    """Collect airfoil string identifiers from tool_results to exempt their digits."""
    if isinstance(obj, dict):
        for key, val in obj.items():
            if key in _AIRFOIL_NAME_KEYS:
                if isinstance(val, str) and val.strip():
                    sink.add(val.strip())
                elif isinstance(val, (list, tuple)):
                    for item in val:
                        if isinstance(item, str) and item.strip():
                            sink.add(item.strip())
            else:
                _collect_airfoil_names(val, sink)
    elif isinstance(obj, (list, tuple)):
        for item in obj:
            _collect_airfoil_names(item, sink)


def _strip_benign_tokens(text: str, extra_airfoil_names: set[str] | None = None) -> str:
    """Mask benign non-metric numeric tokens while preserving physical quantities & units."""
    cleaned = _URL_RE.sub(" ", text)
    cleaned = _MARKDOWN_LIST_MARKER_RE.sub(" ", cleaned)
    cleaned = _CITATION_INDEX_RE.sub(" ", cleaned)
    cleaned = _SECTION_REF_RE.sub(" ", cleaned)
    cleaned = _ORDINAL_RE.sub(" ", cleaned)
    cleaned = _DIMENSION_TAG_RE.sub(" ", cleaned)
    cleaned = _BATTERY_CONFIG_RE.sub(" ", cleaned)

    # Convert shorthand multipliers (250k -> 250000, 2.5 x 10^5 -> 2.5e5)
    cleaned = _POW10_RE.sub(lambda m: f"{m.group(1)}e{m.group(2)}", cleaned)
    cleaned = _SCIENTIFIC_K_RE.sub(
        lambda m: f" {float(m.group(1)) * 1000.0:g} ", cleaned
    )
    # Strip physical unit suffixes stuck to numbers BEFORE masking alphanumeric IDs
    cleaned = _UNIT_ATTACHED_RE.sub(lambda m: f" {m.group(1)} ", cleaned)

    if extra_airfoil_names:
        for name in extra_airfoil_names:
            if not any(ch.isdigit() for ch in name):
                continue
            escaped = re.escape(name)
            spaced = re.sub(r"([A-Za-z])(\d)", r"\1\\s*\2", escaped)
            cleaned = re.sub(rf"\b{spaced}\b", " ", cleaned, flags=re.IGNORECASE)

    cleaned = _NAMED_AIRFOIL_RE.sub(" ", cleaned)
    cleaned = _ALPHANUMERIC_IDENT_RE.sub(" ", cleaned)
    # Split numeric dash ranges (e.g. 8%-15% or 5-8%) so the upper bound is not read as negative
    cleaned = _RANGE_SEPARATOR_RE.sub(r"\1\2 \3", cleaned)
    return cleaned


def _extract_numeric_tokens(
    text: str, extra_airfoil_names: set[str] | None = None
) -> list[tuple[str, float]]:
    """Extract ordered (raw_token, float_value) metric claims from text."""
    if not text:
        return []
    cleaned = _strip_benign_tokens(text, extra_airfoil_names=extra_airfoil_names)
    extracted: list[tuple[str, float]] = []
    for match in _NUMERIC_TOKEN_RE.finditer(cleaned):
        raw = match.group(1)
        try:
            val = float(raw.replace(",", ""))
        except ValueError:
            continue
        if math.isfinite(val):
            extracted.append((raw, val))
    return extracted


_USER_UNIT_VALUE_RE = re.compile(
    r"(?<![A-Za-z0-9_.])(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*"
    r"(%|(?:kgf|mAh|km/h|m/s|kg|cm|mm|km|min|deg|Wh|kW|ms|kPa|Pa|rad|Hz|g|m|s|V|W|N)\b)",
    re.IGNORECASE,
)


def _add_key_aware_conversions(key: str, val: float, sink: list[float]) -> None:
    """Add exact value plus dimensionally matching aerospace unit conversions."""
    if not math.isfinite(val):
        return
    sink.append(val)
    k = key.lower()
    if k.endswith(("_ms", "_m_s")) or "speed" in k or "velocity" in k:
        sink.extend((val * 3.6, val / 3.6))
    elif k.endswith("_cm"):
        sink.extend((val / 100.0, val * 10.0))
    elif k.endswith("_mm"):
        sink.extend((val / 1000.0, val / 10.0))
    elif (
        k.endswith("_m") or k in {"x_cg_m", "x_np_m"}
    ) and not k.endswith(("_m2", "_m3")):
        sink.extend((val * 100.0, val * 1000.0, val / 1000.0))
    elif k.endswith("_km"):
        sink.append(val * 1000.0)
    elif k.endswith("_kg"):
        sink.append(val * 1000.0)
    elif k.endswith("_g") and not k.endswith("_deg"):
        sink.append(val / 1000.0)
    elif k.endswith(("_pct", "_pct_mac")) or "efficiency" in k or k in {
        "max_thickness",
        "max_camber",
        "prop_efficiency",
    }:
        sink.extend((val * 100.0, val / 100.0))


def _add_unit_tagged_text_numbers(
    text: str,
    sink: list[float],
    airfoil_names: set[str],
) -> None:
    """Extract numbers from text and add dimension-matched unit conversions from explicit unit suffixes."""
    if not text:
        return
    for _, val in _extract_numeric_tokens(text, extra_airfoil_names=airfoil_names):
        sink.append(val)
    for match in _USER_UNIT_VALUE_RE.finditer(text):
        try:
            val = float(match.group(1).replace(",", ""))
        except ValueError:
            continue
        if not math.isfinite(val):
            continue
        unit = match.group(2).lower()
        if unit == "cm":
            sink.extend((val / 100.0, val * 10.0))
        elif unit == "mm":
            sink.extend((val / 1000.0, val / 10.0))
        elif unit == "m":
            sink.extend((val * 100.0, val * 1000.0, val / 1000.0))
        elif unit == "km":
            sink.append(val * 1000.0)
        elif unit == "m/s":
            sink.append(val * 3.6)
        elif unit == "km/h":
            sink.append(val / 3.6)
        elif unit == "kg":
            sink.append(val * 1000.0)
        elif unit == "g":
            sink.append(val / 1000.0)
        elif unit == "mah":
            sink.append(val / 1000.0)
        elif unit == "%":
            sink.append(val / 100.0)


def _collect_grounded_numbers(
    obj: Any,
    sink: list[float],
    airfoil_names: set[str],
    parent_key: str = "",
) -> None:
    """Recursively collect every finite numeric value returned in tool_results."""
    if isinstance(obj, bool) or obj is None:
        return
    if isinstance(obj, (int, float)):
        _add_key_aware_conversions(parent_key, float(obj), sink)
        return
    if isinstance(obj, str):
        _add_unit_tagged_text_numbers(obj, sink, airfoil_names)
        return
    if isinstance(obj, dict):
        for key, val in obj.items():
            _collect_grounded_numbers(val, sink, airfoil_names, parent_key=str(key))
        return
    if isinstance(obj, (list, tuple)):
        for item in obj:
            _collect_grounded_numbers(item, sink, airfoil_names, parent_key=parent_key)


def verify_reply_numbers(
    reply_text: str,
    tool_results: Any,
    user_message: str = "",
    *,
    abs_tol: float = 0.05,
    rel_tol: float = 0.02,
) -> dict[str, Any]:
    """Deterministically verify numeric claims in an LLM reply against tool outputs and prompt inputs."""
    airfoil_names: set[str] = set()
    _collect_airfoil_names(tool_results, airfoil_names)

    grounded_values: list[float] = []
    _collect_grounded_numbers(tool_results, grounded_values, airfoil_names)
    _add_unit_tagged_text_numbers(user_message, grounded_values, airfoil_names)

    reply_claims = _extract_numeric_tokens(reply_text, extra_airfoil_names=airfoil_names)
    ungrounded_tokens: list[str] = []
    ungrounded_numbers: list[float] = []
    seen_tokens: set[str] = set()

    for raw_tok, claim_val in reply_claims:
        is_grounded = any(
            math.isclose(claim_val, g, rel_tol=rel_tol, abs_tol=abs_tol)
            for g in grounded_values
        )
        if not is_grounded and raw_tok not in seen_tokens:
            seen_tokens.add(raw_tok)
            ungrounded_tokens.append(raw_tok)
            ungrounded_numbers.append(claim_val)

    return {
        "passed": len(ungrounded_tokens) == 0,
        "status": "grounded" if not ungrounded_tokens else "ungrounded_detected",
        "checked_count": len(reply_claims),
        "grounded_count": len(grounded_values),
        "ungrounded_tokens": ungrounded_tokens,
        "ungrounded_numbers": ungrounded_numbers,
    }


def _build_grounding_correction_prompt(ungrounded_tokens: list[str]) -> str:
    tokens_str = ", ".join(ungrounded_tokens)
    return (
        "NUMERIC GROUNDING VERIFICATION FAILED: Your draft response included numeric value(s) "
        f"[{tokens_str}] that do NOT appear in the deterministic tool outputs or the user's request. "
        "Rewrite your final engineering response using ONLY exact numeric values directly returned by "
        "the tools above (or supplied in the user prompt), with standard rounding only. Do not invent, "
        "extrapolate, or guess any aerodynamic coefficient, speed, distance, endurance, or sizing metric."
    )


def _flag_ungrounded_reply(reply_text: str, ungrounded_tokens: list[str]) -> str:
    tokens_fmt = ", ".join(f"`{tok}`" for tok in ungrounded_tokens)
    notice = (
        "\n\n> **Numeric Grounding Notice:** Value(s) "
        f"{tokens_fmt} could not be verified directly against deterministic solver tool outputs. "
        "Refer to the telemetry cards and data tables for verified figures."
    )
    return f"{reply_text.rstrip()}{notice}"


def _get_gemini_client() -> genai.Client:
    """Return a cached google-genai Client with a strict 20s request timeout."""
    global _cached_gemini_client, _cached_gemini_key
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in backend/.env to use /api/chat."
        )
    if _cached_gemini_client is not None and _cached_gemini_key == api_key:
        return _cached_gemini_client

    with _gemini_client_lock:
        if _cached_gemini_client is None or _cached_gemini_key != api_key:
            _cached_gemini_client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(
                    timeout=GEMINI_TIMEOUT_MS,
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
            _cached_gemini_key = api_key
    return _cached_gemini_client


def warmup_gemini_client() -> genai.Client | None:
    """Eagerly construct the Gemini HTTP client during API startup if configured."""
    if not (os.getenv("GEMINI_API_KEY") or "").strip():
        return None
    return _get_gemini_client()


def _get_groq_client() -> Groq:
    """Return a cached Groq client with a strict 15s request timeout."""
    global _cached_groq_client, _cached_groq_key
    api_key = (os.getenv("GROQ_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError(
            "GROQ_API_KEY is not configured. Set GROQ_API_KEY in backend/.env to use Groq."
        )
    if _cached_groq_client is not None and _cached_groq_key == api_key:
        return _cached_groq_client

    with _groq_client_lock:
        if _cached_groq_client is None or _cached_groq_key != api_key:
            _cached_groq_client = Groq(
                api_key=api_key,
                timeout=GROQ_TIMEOUT_SECONDS,
                max_retries=0,
            )
            _cached_groq_key = api_key
    return _cached_groq_client


def warmup_groq_client() -> Groq | None:
    """Eagerly construct the Groq HTTP client during API startup if configured."""
    if not (os.getenv("GROQ_API_KEY") or "").strip():
        return None
    return _get_groq_client()


def _run_groq_loop(
    message: str,
    history: list[dict[str, str]] | None,
    visual_payload: dict[str, Any],
    groq_client: Any,
    max_turns: int,
) -> tuple[str, str, list[dict[str, Any]], float, float, str]:
    """Execute tool-calling chat loop against Groq and verify numeric grounding."""
    messages: list[dict[str, Any]] = [{"role": "system", "content": SYSTEM_INSTRUCTION}]
    for item in history or []:
        raw_role = item.get("role", "user").strip().lower()
        role = "assistant" if raw_role in {"assistant", "model"} else "user"
        text = item.get("content", "")
        if text:
            messages.append({"role": role, "content": text})
    messages.append({"role": "user", "content": message})

    model_candidates = _get_groq_model_candidates()
    active_model = model_candidates[0]
    tool_calls_used: list[dict[str, Any]] = []
    tool_results_history: list[Any] = []
    llm_ms = 0.0
    tool_ms = 0.0
    reply_text = ""
    grounding_status = "not_applicable"
    grounding_retried = False

    for _ in range(max_turns + 1):
        t_llm = time.perf_counter()
        response, active_model = _groq_generate_with_fallback(
            groq_client=groq_client,
            model_candidates=model_candidates,
            messages=messages,
            tools=OPENAI_TOOLS,
        )
        llm_ms += (time.perf_counter() - t_llm) * 1000.0

        if model_candidates[0] != active_model:
            model_candidates = [active_model] + [
                m for m in model_candidates if m != active_model
            ]

        choice_msg = response.choices[0].message
        tool_calls = getattr(choice_msg, "tool_calls", None) or []
        if not tool_calls:
            candidate_reply = (getattr(choice_msg, "content", None) or "").strip()
            if not candidate_reply:
                raise RuntimeError(f"Groq model '{active_model}' returned an empty response.")

            if tool_results_history:
                check = verify_reply_numbers(candidate_reply, tool_results_history, message)
                if check["passed"]:
                    reply_text = candidate_reply
                    grounding_status = "retried_grounded" if grounding_retried else "grounded"
                    break
                if not grounding_retried:
                    grounding_retried = True
                    logger.warning(
                        "[grounding] provider=groq model=%s ungrounded_numbers=%s tokens=%s; retrying once with correction prompt.",
                        active_model,
                        check["ungrounded_numbers"],
                        check["ungrounded_tokens"],
                    )
                    messages.append({"role": "assistant", "content": candidate_reply})
                    messages.append(
                        {
                            "role": "user",
                            "content": _build_grounding_correction_prompt(check["ungrounded_tokens"]),
                        }
                    )
                    continue
                logger.warning(
                    "[grounding] provider=groq model=%s post-retry ungrounded_numbers=%s tokens=%s; flagging reply.",
                    active_model,
                    check["ungrounded_numbers"],
                    check["ungrounded_tokens"],
                )
                reply_text = _flag_ungrounded_reply(candidate_reply, check["ungrounded_tokens"])
                grounding_status = "flagged_unverified"
                break

            reply_text = candidate_reply
            grounding_status = "not_applicable"
            break

        # Validate & parse all JSON arguments before executing tools so parse errors fallback cleanly
        parsed_calls: list[tuple[str, str, dict[str, Any], str]] = []
        serialized_tool_calls: list[dict[str, Any]] = []
        for tc in tool_calls:
            call_id = tc.id
            call_name = tc.function.name
            raw_args = tc.function.arguments or "{}"
            try:
                parsed_args = json.loads(raw_args)
            except json.JSONDecodeError as exc:
                raise ValueError(
                    f"Malformed JSON arguments from Groq for tool '{call_name}': {exc}"
                ) from exc
            if not isinstance(parsed_args, dict):
                raise ValueError(
                    f"Groq tool '{call_name}' arguments must be a JSON object."
                )
            parsed_calls.append((call_id, call_name, parsed_args, raw_args))
            serialized_tool_calls.append(
                {
                    "id": call_id,
                    "type": "function",
                    "function": {"name": call_name, "arguments": raw_args},
                }
            )

        messages.append(
            {
                "role": "assistant",
                "content": getattr(choice_msg, "content", None) or "",
                "tool_calls": serialized_tool_calls,
            }
        )

        for call_id, call_name, call_args, _ in parsed_calls:
            tool_calls_used.append({"name": call_name, "args": call_args})
            t_tool = time.perf_counter()
            try:
                tool_result = _execute_tool_and_update_visual(
                    tool_name=call_name,
                    args=call_args,
                    visual_payload=visual_payload,
                )
                payload_dict: dict[str, Any] = {"result": tool_result}
                tool_results_history.append(tool_result)
            except Exception as exc:
                logger.exception("Tool '%s' failed under Groq", call_name)
                payload_dict = {"error": str(exc)}
            finally:
                tool_ms += (time.perf_counter() - t_tool) * 1000.0

            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": json.dumps(payload_dict),
                }
            )
    else:
        reply_text = (
            "Reached maximum tool-calling iterations while processing your request. "
            "Please narrow the query or check the returned tool results."
        )

    return reply_text, active_model, tool_calls_used, llm_ms, tool_ms, grounding_status


def _run_gemini_loop(
    message: str,
    history: list[dict[str, str]] | None,
    visual_payload: dict[str, Any],
    genai_client: Any,
    max_turns: int,
) -> tuple[str, str, list[dict[str, Any]], float, float, str]:
    """Execute tool-calling chat loop against Gemini and verify numeric grounding."""
    contents: list[types.Content] = []
    for item in history or []:
        raw_role = item.get("role", "user").strip().lower()
        role = "model" if raw_role in {"assistant", "model"} else "user"
        text = item.get("content", "")
        if text:
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text)]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=message)]))

    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_INSTRUCTION,
        temperature=0.1,
        tools=[types.Tool(function_declarations=TOOL_DECLARATIONS)],
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )

    model_candidates = _get_gemini_model_candidates()
    active_model = model_candidates[0]
    tool_calls_used: list[dict[str, Any]] = []
    tool_results_history: list[Any] = []
    llm_ms = 0.0
    tool_ms = 0.0
    reply_text = ""
    grounding_status = "not_applicable"
    grounding_retried = False

    for _ in range(max_turns + 1):
        t_llm_start = time.perf_counter()
        response, active_model = _generate_with_fallback(
            genai_client=genai_client,
            model_candidates=model_candidates,
            contents=contents,
            config=config,
        )
        llm_ms += (time.perf_counter() - t_llm_start) * 1000.0

        if model_candidates[0] != active_model:
            model_candidates = [active_model] + [
                m for m in model_candidates if m != active_model
            ]

        function_calls = getattr(response, "function_calls", None) or []
        if not function_calls:
            candidate_reply = (getattr(response, "text", None) or "").strip()
            if tool_results_history and candidate_reply:
                check = verify_reply_numbers(candidate_reply, tool_results_history, message)
                if check["passed"]:
                    reply_text = candidate_reply
                    grounding_status = "retried_grounded" if grounding_retried else "grounded"
                    break
                if not grounding_retried:
                    grounding_retried = True
                    logger.warning(
                        "[grounding] provider=gemini model=%s ungrounded_numbers=%s tokens=%s; retrying once with correction prompt.",
                        active_model,
                        check["ungrounded_numbers"],
                        check["ungrounded_tokens"],
                    )
                    if getattr(response, "candidates", None):
                        contents.append(response.candidates[0].content)
                    else:
                        contents.append(
                            types.Content(
                                role="model",
                                parts=[types.Part.from_text(text=candidate_reply)],
                            )
                        )
                    contents.append(
                        types.Content(
                            role="user",
                            parts=[
                                types.Part.from_text(
                                    text=_build_grounding_correction_prompt(check["ungrounded_tokens"])
                                )
                            ],
                        )
                    )
                    continue
                logger.warning(
                    "[grounding] provider=gemini model=%s post-retry ungrounded_numbers=%s tokens=%s; flagging reply.",
                    active_model,
                    check["ungrounded_numbers"],
                    check["ungrounded_tokens"],
                )
                reply_text = _flag_ungrounded_reply(candidate_reply, check["ungrounded_tokens"])
                grounding_status = "flagged_unverified"
                break

            reply_text = candidate_reply
            grounding_status = "not_applicable"
            break

        if getattr(response, "candidates", None):
            contents.append(response.candidates[0].content)

        response_parts: list[types.Part] = []
        for call in function_calls:
            call_name = call.name
            call_args = dict(call.args or {})
            tool_calls_used.append({"name": call_name, "args": call_args})
            t_tool_start = time.perf_counter()
            try:
                tool_result = _execute_tool_and_update_visual(
                    tool_name=call_name,
                    args=call_args,
                    visual_payload=visual_payload,
                )
                payload_dict = {"result": tool_result}
                tool_results_history.append(tool_result)
            except Exception as exc:
                logger.exception("Tool '%s' failed under Gemini", call_name)
                payload_dict = {"error": str(exc)}
            finally:
                tool_ms += (time.perf_counter() - t_tool_start) * 1000.0

            response_parts.append(
                types.Part.from_function_response(
                    name=call_name,
                    response=payload_dict,
                )
            )

        contents.append(types.Content(role="user", parts=response_parts))
    else:
        reply_text = (
            "Reached maximum tool-calling iterations while processing your request. "
            "Please narrow the query or check the returned tool results."
        )

    return reply_text, active_model, tool_calls_used, llm_ms, tool_ms, grounding_status


def run_chat(
    message: str,
    history: list[dict[str, str]] | None = None,
    provider: str = "auto",
    client: Any | None = None,
    groq_client: Any | None = None,
    max_turns: int = 8,
) -> dict[str, Any]:
    """Route conversation through Groq (primary) or Gemini (fallback/explicit)."""
    chat_start = time.perf_counter()
    route_pref = (provider or "auto").strip().lower()
    if route_pref not in {"auto", "groq", "gemini"}:
        raise ValueError(f"Unsupported provider '{provider}'. Use 'auto', 'groq', or 'gemini'.")

    visual_payload = _empty_visual_payload()
    tool_calls_used: list[dict[str, Any]] = []
    provider_used = ""
    active_model = ""
    reply_text = ""
    llm_ms = 0.0
    tool_ms = 0.0
    grounding_status = "not_applicable"

    if route_pref == "gemini":
        genai_client = client if client is not None else _get_gemini_client()
        reply_text, active_model, tool_calls_used, llm_ms, tool_ms, grounding_status = _run_gemini_loop(
            message=message,
            history=history,
            visual_payload=visual_payload,
            genai_client=genai_client,
            max_turns=max_turns,
        )
        provider_used = "gemini"
    elif route_pref == "groq":
        active_groq = groq_client if groq_client is not None else _get_groq_client()
        reply_text, active_model, tool_calls_used, llm_ms, tool_ms, grounding_status = _run_groq_loop(
            message=message,
            history=history,
            visual_payload=visual_payload,
            groq_client=active_groq,
            max_turns=max_turns,
        )
        provider_used = "groq"
    else:
        # Auto router: try Groq first if configured (or mocked), fall back cleanly to Gemini
        has_groq = groq_client is not None or bool((os.getenv("GROQ_API_KEY") or "").strip())
        next_gemini_candidates = _get_gemini_model_candidates()
        next_gemini_model = next_gemini_candidates[0] if next_gemini_candidates else GEMINI_MODEL
        if has_groq:
            groq_candidates = _get_groq_model_candidates()
            try:
                active_groq = groq_client if groq_client is not None else _get_groq_client()
                reply_text, active_model, tool_calls_used, llm_ms, tool_ms, grounding_status = _run_groq_loop(
                    message=message,
                    history=history,
                    visual_payload=visual_payload,
                    groq_client=active_groq,
                    max_turns=max_turns,
                )
                provider_used = "groq"
            except Exception as exc:
                status_label, exc_cls, snippet = _format_exc_fallback_context(exc)
                failed_groq_model = groq_candidates[0] if groq_candidates else GROQ_MODEL
                logger.warning(
                    "[fallback] provider=groq failed_model=%s http_status=%s exc=%s detail=%r -> next_provider=gemini next_model=%s",
                    failed_groq_model,
                    status_label,
                    exc_cls,
                    snippet,
                    next_gemini_model,
                )
                visual_payload = _empty_visual_payload()
                tool_calls_used = []
        else:
            logger.warning(
                "[fallback] provider=groq failed_model=%s http_status=UNCONFIGURED exc=MissingAPIKey detail='GROQ_API_KEY not set' -> next_provider=gemini next_model=%s",
                GROQ_MODEL,
                next_gemini_model,
            )

        if not provider_used:
            genai_client = client if client is not None else _get_gemini_client()
            reply_text, active_model, tool_calls_used, fb_llm_ms, fb_tool_ms, grounding_status = _run_gemini_loop(
                message=message,
                history=history,
                visual_payload=visual_payload,
                genai_client=genai_client,
                max_turns=max_turns,
            )
            llm_ms += fb_llm_ms
            tool_ms += fb_tool_ms
            provider_used = "gemini"

    total_ms = round((time.perf_counter() - chat_start) * 1000.0, 2)
    latency_ms = {
        "tool_ms": round(tool_ms, 2),
        "llm_ms": round(llm_ms, 2),
        "total_ms": total_ms,
    }
    logger.info(
        "[chat] provider=%s model=%s tools=%s grounding=%s tool_ms=%.2f llm_ms=%.2f total_ms=%.2f",
        provider_used,
        active_model,
        [tc["name"] for tc in tool_calls_used],
        grounding_status,
        latency_ms["tool_ms"],
        latency_ms["llm_ms"],
        latency_ms["total_ms"],
    )

    return {
        "reply": reply_text,
        "tool_calls_used": tool_calls_used,
        "visual_payload": visual_payload,
        "latency_ms": latency_ms,
        "provider_used": provider_used,
        "model_used": active_model,
        "numeric_grounding_status": grounding_status,
    }
