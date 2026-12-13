"""Deterministic aerodynamics, dynamic NACA generation, & RC flight-mechanics solver.

All aerodynamic coefficients (Cl, Cd, Cm, L/D) and aircraft sizing figures
are computed deterministically using NeuralFoil and standard flight-mechanics
equations—never guessed by an LLM.
"""

from __future__ import annotations

from collections import OrderedDict
import copy
import logging
import math
import re
import threading
import time
from pathlib import Path
from typing import Any

import neuralfoil as nf
import numpy as np
from pgvector import Vector
from psycopg2.extras import Json
from scipy.optimize import brentq

from database import get_db_connection
from guardrails import evaluate_polar_guardrails
from rag_engine import embed_texts
from seed_airfoils import (
    build_airfoil_description,
    classify_airfoil,
    compute_geometry_metrics,
    generate_naca4_coordinates,
    normalize_coordinates,
    parse_uiuc_dat,
)

# Standard sea-level ISA physical constants
AIR_DENSITY_SEA_LEVEL_KG_M3 = 1.225
KINEMATIC_VISCOSITY_SEA_LEVEL_M2_S = 1.48e-5
GRAVITY_M_S2 = 9.80665


def compute_isa_atmosphere(altitude_m: float = 0.0) -> tuple[float, float, float]:
    """Compute ISA air density (kg/m^3), kinematic viscosity (m^2/s), and temperature (K)."""
    h = max(0.0, min(float(altitude_m), 11_000.0))
    t0 = 288.15
    p0 = 101_325.0
    lapse = 0.0065
    r_air = 287.058
    temp_k = t0 - lapse * h
    pressure_pa = p0 * ((temp_k / t0) ** (GRAVITY_M_S2 / (r_air * lapse)))
    rho = pressure_pa / (r_air * temp_k)
    # Sutherland dynamic viscosity (Pa*s)
    mu = 1.7894e-5 * ((temp_k / t0) ** 1.5) * ((t0 + 110.4) / (temp_k + 110.4))
    nu = mu / rho
    return float(rho), float(nu), float(temp_k)

logger = logging.getLogger("aero_solver")

# Bounded in-memory LRU cache for deterministic NeuralFoil polar sweeps
_POLAR_CACHE_MAX = 512
_polar_cache_lock = threading.Lock()
_POLAR_CACHE: OrderedDict[tuple[str, float, float, float, float], dict[str, Any]] = OrderedDict()


def clear_polar_cache(airfoil_name: str | None = None) -> None:
    """Clear all cached polar sweeps, or invalidate entries for a single airfoil."""
    with _polar_cache_lock:
        if airfoil_name is None:
            _POLAR_CACHE.clear()
            return
        stale_keys = [key for key in _POLAR_CACHE if key[0] == airfoil_name]
        for key in stale_keys:
            del _POLAR_CACHE[key]
DEFAULT_CL_MAX_WING_SIZING = 1.2

# Abbott & von Doenhoff NACA 5-digit mean camber line constants at Cl_i = 0.3
_NACA5_STD_CONSTANTS: dict[int, tuple[float, float]] = {
    1: (0.0580, 361.400),
    2: (0.1260, 51.640),
    3: (0.2025, 15.957),
    4: (0.2900, 6.643),
    5: (0.3910, 3.230),
}

_NACA5_REFLEX_CONSTANTS: dict[int, tuple[float, float, float]] = {
    2: (0.1300, 51.990, 0.000764),
    3: (0.2170, 15.793, 0.00677),
    4: (0.3180, 6.520, 0.0303),
    5: (0.4410, 3.191, 0.1355),
}

_NACA_CODE_RE = re.compile(r"^naca[-_\s]*(\d{4}|\d{5})$", re.IGNORECASE)


class AirfoilNotFoundError(LookupError):
    """Raised when the requested airfoil is not present in PostgreSQL."""


def canonicalize_airfoil_name(airfoil_name: str) -> str:
    """Normalize airfoil name for consistent DB lookup (e.g. 'NACA 23012' -> 'naca23012')."""
    stripped = airfoil_name.strip().lower()
    naca_match = _NACA_CODE_RE.match(stripped)
    if naca_match:
        return f"naca{naca_match.group(1)}"
    return re.sub(r"[\s\-_]+", "", stripped)


def _lookup_airfoil_row(cur: Any, raw_name: str, canonical_name: str) -> Any:
    """Lookup an airfoil row by exact name, punctuation-stripped slug, or designer suffix."""
    candidates = [canonical_name]
    alnum_only = re.sub(r"[^a-z0-9]", "", raw_name.lower())
    if alnum_only and alnum_only not in candidates:
        candidates.append(alnum_only)

    # Strip common designer prefixes (e.g. 'Selig S3021' -> 's3021', 'Wortmann FX 63-137' -> 'fx63137')
    stripped_prefix = re.sub(
        r"^(selig|eppler|wortmann|martin\s+hepperle|hepperle|drela|mark\s+drela|gottingen|göttingen|rolf\s+girsberger|girsberger)\s+",
        "",
        raw_name.strip().lower(),
    )
    prefix_slug = re.sub(r"[^a-z0-9]", "", stripped_prefix)
    if prefix_slug and prefix_slug not in candidates:
        candidates.append(prefix_slug)

    tokens = [re.sub(r"[^a-z0-9]", "", t) for t in raw_name.strip().lower().split()]
    if tokens and tokens[-1] and tokens[-1] not in candidates:
        candidates.append(tokens[-1])

    for cand in candidates:
        cur.execute(
            """
            SELECT id, name, max_thickness, max_camber, coordinates, description, category_tags
            FROM airfoils
            WHERE LOWER(name) = %s;
            """,
            (cand,),
        )
        row = cur.fetchone()
        if row is not None:
            return row
    return None


def _solve_naca5_std_constants(p_digit: int, cl_design: float) -> tuple[float, float]:
    """Solve (m, k1) for arbitrary non-reflexed NACA 5-digit P parameter."""
    if p_digit in _NACA5_STD_CONSTANTS:
        m, k1_base = _NACA5_STD_CONSTANTS[p_digit]
        return m, k1_base * (cl_design / 0.3)

    xf = 0.05 * p_digit
    if not (0.02 <= xf <= 0.45):
        raise ValueError(f"Unsupported NACA 5-digit camber position digit P={p_digit}.")

    m = float(
        brentq(
            lambda m_val: 3.0 * xf**2 - 6.0 * m_val * xf + m_val**2 * (3.0 - m_val),
            xf + 1e-4,
            0.95,
        )
    )
    # Thin-airfoil design lift scaling Cl_i = 4 * integral(dy_c/dx * (1 - cos(theta)) dtheta)
    theta = np.linspace(1e-5, math.pi - 1e-5, 2000)
    x = 0.5 * (1.0 - np.cos(theta))
    dyc_unit = np.where(
        x < m,
        (3.0 * x**2 - 6.0 * m * x + m**2 * (3.0 - m)) / 6.0,
        -(m**3) / 6.0,
    )
    cl_unit = float(np.trapezoid(dyc_unit * (np.cos(theta) - 1.0), theta))
    k1 = cl_design / cl_unit
    return m, k1


def generate_naca5_coordinates(
    code: str,
    n_points_per_surface: int = 81,
) -> np.ndarray:
    """Generate analytical NACA 5-digit airfoil coordinates in Selig order (N, 2)."""
    if len(code) != 5 or not code.isdigit():
        raise ValueError(f"Invalid NACA 5-digit code: '{code}'.")

    l_digit = int(code[0])
    p_digit = int(code[1])
    q_digit = int(code[2])
    thickness = int(code[3:5]) / 100.0

    if thickness <= 0.0 or thickness > 0.6:
        raise ValueError(f"Invalid NACA 5-digit thickness ratio in '{code}'.")

    cl_design = 0.15 * l_digit
    beta = np.linspace(0.0, np.pi, n_points_per_surface)
    x = 0.5 * (1.0 - np.cos(beta))

    yt = 5.0 * thickness * (
        0.2969 * np.sqrt(x)
        - 0.1260 * x
        - 0.3516 * x**2
        + 0.2843 * x**3
        - 0.1036 * x**4
    )

    if cl_design == 0.0 or p_digit == 0:
        yc = np.zeros_like(x)
        dyc_dx = np.zeros_like(x)
    elif q_digit == 0:
        m, k1 = _solve_naca5_std_constants(p_digit, cl_design)
        yc = np.where(
            x < m,
            (k1 / 6.0) * (x**3 - 3.0 * m * x**2 + m**2 * (3.0 - m) * x),
            (k1 * m**3 / 6.0) * (1.0 - x),
        )
        dyc_dx = np.where(
            x < m,
            (k1 / 6.0) * (3.0 * x**2 - 6.0 * m * x + m**2 * (3.0 - m)),
            -(k1 * m**3) / 6.0,
        )
    elif q_digit == 1:
        if p_digit not in _NACA5_REFLEX_CONSTANTS:
            raise ValueError(
                f"Reflexed NACA 5-digit series requires P in {{2, 3, 4, 5}}, got {p_digit}."
            )
        m, k1_base, r = _NACA5_REFLEX_CONSTANTS[p_digit]
        k1 = k1_base * (cl_design / 0.3)
        yc = np.where(
            x < m,
            (k1 / 6.0) * ((x - m) ** 3 - r * (1.0 - m) ** 3 * x - m**3 * x + m**3),
            (k1 / 6.0) * (r * (x - m) ** 3 - r * (1.0 - m) ** 3 * x - m**3 * x + m**3),
        )
        dyc_dx = np.where(
            x < m,
            (k1 / 6.0) * (3.0 * (x - m) ** 2 - r * (1.0 - m) ** 3 - m**3),
            (k1 / 6.0) * (3.0 * r * (x - m) ** 2 - r * (1.0 - m) ** 3 - m**3),
        )
    else:
        raise ValueError(f"Invalid NACA 5-digit reflex digit Q={q_digit}; expected 0 or 1.")

    theta = np.arctan(dyc_dx)
    xu = x - yt * np.sin(theta)
    yu = yc + yt * np.cos(theta)
    xl = x + yt * np.sin(theta)
    yl = yc - yt * np.cos(theta)

    x_selig = np.concatenate([xu[::-1], xl[1:]])
    y_selig = np.concatenate([yu[::-1], yl[1:]])
    return np.column_stack([x_selig, y_selig])


def generate_naca_coordinates(naca_name: str) -> tuple[str, np.ndarray]:
    """Generate analytical coordinates for any NACA 4-digit or 5-digit airfoil."""
    match = _NACA_CODE_RE.match(naca_name.strip())
    if not match:
        raise ValueError(f"'{naca_name}' is not a valid NACA 4-digit or 5-digit designation.")

    digits = match.group(1)
    canonical = f"naca{digits}"

    if len(digits) == 4:
        max_camber = int(digits[0]) / 100.0
        camber_pos = int(digits[1]) / 10.0
        thickness = int(digits[2:4]) / 100.0
        if thickness <= 0.0 or thickness > 0.6:
            raise ValueError(f"Invalid NACA 4-digit thickness ratio in '{canonical}'.")
        raw = generate_naca4_coordinates(max_camber, camber_pos, thickness)
    else:
        raw = generate_naca5_coordinates(digits)

    return canonical, normalize_coordinates(raw)


def upsert_airfoil_record(
    name: str,
    coords: np.ndarray,
    header_title: str | None = None,
    description: str | None = None,
) -> dict[str, Any]:
    """Compute geometry metrics, category tags, and 768-dim Gemini embedding, and upsert into Postgres."""
    canonical = canonicalize_airfoil_name(name)
    normalized = normalize_coordinates(coords)
    max_t, max_c = compute_geometry_metrics(normalized)
    tags = classify_airfoil(canonical, normalized, max_t, max_c)
    final_desc = description or build_airfoil_description(
        canonical, header_title or canonical.upper(), max_t, max_c, tags
    )
    embedded_vec = embed_texts([final_desc], batch_size=1)[0]
    embedding_vec = Vector(embedded_vec) if embedded_vec is not None else None
    coords_list = normalized.tolist()

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO airfoils (
                    name, max_thickness, max_camber, coordinates, description, category_tags, embedding
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (name) DO UPDATE SET
                    max_thickness = EXCLUDED.max_thickness,
                    max_camber = EXCLUDED.max_camber,
                    coordinates = EXCLUDED.coordinates,
                    description = EXCLUDED.description,
                    category_tags = EXCLUDED.category_tags,
                    embedding = EXCLUDED.embedding
                RETURNING id;
                """,
                (
                    canonical,
                    max_t,
                    max_c,
                    Json(coords_list),
                    final_desc,
                    tags,
                    embedding_vec,
                ),
            )
            airfoil_id = int(cur.fetchone()[0])

    clear_polar_cache(canonical)
    return {
        "id": airfoil_id,
        "name": canonical,
        "max_thickness": max_t,
        "max_camber": max_c,
        "category_tags": tags,
        "description": final_desc,
        "point_count": len(coords_list),
        "coordinates": coords_list,
    }


def save_custom_airfoil_from_dat(
    filename: str,
    raw_text: str,
    name: str | None = None,
    description: str | None = None,
) -> dict[str, Any]:
    """Parse an uploaded Selig/Lednicer .dat file, compute metrics, and upsert into Postgres."""
    parsed = parse_uiuc_dat(raw_text)
    inferred_stem = Path(filename).stem.strip().lower()
    raw_name = (name or inferred_stem or "custom_airfoil").strip()
    canonical = re.sub(r"[^a-z0-9_-]", "", raw_name.lower())
    if not canonical:
        raise ValueError("Airfoil name must contain alphanumeric characters.")

    first_line = next((ln.strip() for ln in raw_text.splitlines() if ln.strip()), canonical.upper())
    return upsert_airfoil_record(
        name=canonical,
        coords=parsed,
        header_title=first_line,
        description=description,
    )


def load_airfoil_record(airfoil_name: str) -> dict[str, Any]:
    """Load airfoil record from Postgres, dynamically generating NACA 4/5-digit if absent."""
    canonical_name = canonicalize_airfoil_name(airfoil_name)
    if not canonical_name:
        raise ValueError("airfoil_name must be non-empty.")

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            row = _lookup_airfoil_row(cur, airfoil_name, canonical_name)

    if row is not None:
        return {
            "id": row[0],
            "name": row[1],
            "max_thickness": row[2],
            "max_camber": row[3],
            "coordinates": row[4],
            "description": row[5],
            "category_tags": list(row[6] or []),
            "generated_dynamically": False,
        }

    # On-the-fly analytical NACA 4-digit or 5-digit generation
    if _NACA_CODE_RE.match(airfoil_name.strip()) or _NACA_CODE_RE.match(canonical_name):
        naca_canonical, naca_coords = generate_naca_coordinates(canonical_name)
        saved = upsert_airfoil_record(
            name=naca_canonical,
            coords=naca_coords,
            header_title=naca_canonical.upper(),
        )
        saved["generated_dynamically"] = True
        return saved

    raise AirfoilNotFoundError(
        f"Airfoil '{canonical_name}' not found in database and is not a NACA 4/5-digit code."
    )


def load_airfoil_coordinates(airfoil_name: str) -> np.ndarray:
    """Fetch normalized airfoil [x, y] coordinates from Postgres (or dynamic NACA)."""
    record = load_airfoil_record(airfoil_name)
    coords = np.asarray(record["coordinates"], dtype=float)
    if coords.ndim != 2 or coords.shape[1] != 2 or len(coords) < 10:
        raise ValueError(f"Stored coordinates for '{record['name']}' are invalid.")
    return coords


def _compute_zero_lift_alpha(
    alphas: np.ndarray, cls: np.ndarray
) -> float | None:
    """Linearly interpolate the lowest-magnitude zero-lift angle of attack."""
    if len(alphas) < 2:
        return None

    exact_zero = np.where(np.isclose(cls, 0.0, atol=1e-7))[0]
    crossings = [float(alphas[i]) for i in exact_zero]
    for idx in range(len(cls) - 1):
        c0, c1 = float(cls[idx]), float(cls[idx + 1])
        if (c0 < 0.0 < c1) or (c0 > 0.0 > c1):
            a0, a1 = float(alphas[idx]), float(alphas[idx + 1])
            alpha_zero = a0 - c0 * (a1 - a0) / (c1 - c0)
            crossings.append(alpha_zero)

    if not crossings:
        return None

    best_crossing = min(crossings, key=abs)
    return round(float(best_crossing), 4)


def run_polar_analysis(
    airfoil_name: str,
    reynolds: float,
    alpha_min: float = -5.0,
    alpha_max: float = 16.0,
    step: float = 0.5,
) -> dict[str, Any]:
    """Run deterministic NeuralFoil polar sweep for a DB or dynamic NACA airfoil."""
    if not all(math.isfinite(x) for x in (reynolds, alpha_min, alpha_max, step)):
        raise ValueError("Polar inputs must be finite.")
    if reynolds <= 0:
        raise ValueError("reynolds must be positive.")
    if step <= 0:
        raise ValueError("step must be positive.")
    if alpha_min >= alpha_max:
        raise ValueError("alpha_min must be strictly less than alpha_max.")

    if step < 0.0001 or (alpha_max - alpha_min) / step >= 10000:
        raise ValueError("Use a step of at least 0.0001° and at most 10,000 samples.")

    record = load_airfoil_record(airfoil_name)
    canonical_name = record["name"]
    cache_key = (
        canonical_name,
        float(reynolds),
        float(alpha_min),
        float(alpha_max),
        float(step),
    )
    with _polar_cache_lock:
        cached = _POLAR_CACHE.get(cache_key)
        if cached is not None:
            _POLAR_CACHE.move_to_end(cache_key)
            logger.debug("Polar cache hit: %s Re=%.0f", canonical_name, reynolds)
            return copy.deepcopy(cached)

    t0 = time.perf_counter()
    coords = np.asarray(record["coordinates"], dtype=float)

    alphas = np.round(np.arange(alpha_min, alpha_max + step * 1e-6, step), 6)
    aero = nf.get_aero_from_coordinates(
        coordinates=coords,
        alpha=alphas,
        Re=float(reynolds),
        model_size="xlarge",
    )

    cl_arr = np.asarray(aero["CL"], dtype=float).reshape(-1)
    cd_arr = np.asarray(aero["CD"], dtype=float).reshape(-1)
    cm_arr = np.asarray(aero["CM"], dtype=float).reshape(-1)

    if any(arr.size != alphas.size or not np.isfinite(arr).all()
           for arr in (cl_arr, cd_arr, cm_arr)) or (cd_arr <= 0).any():
        raise ValueError("Incomplete or invalid polar coefficients. Check the sweep conditions.")
    cl_cd_arr = cl_arr / cd_arr
    if not np.isfinite(cl_cd_arr).all():
        raise ValueError("Undefined lift-to-drag ratio.")

    max_cl_idx = int(np.argmax(cl_arr))
    max_ld_idx = int(np.nanargmax(cl_cd_arr))

    confidence_raw = aero.get("analysis_confidence")
    confidence_list = (
        [round(float(val), 6) for val in np.asarray(confidence_raw, dtype=float).reshape(-1)]
        if confidence_raw is not None
        else None
    )

    summary = {
        "max_cl": round(float(cl_arr[max_cl_idx]), 6),
        "stall_alpha": round(float(alphas[max_cl_idx]), 4),
        "max_ld": round(float(cl_cd_arr[max_ld_idx]), 6),
        "best_ld_alpha": round(float(alphas[max_ld_idx]), 4),
        "zero_lift_alpha": _compute_zero_lift_alpha(alphas, cl_arr),
    }

    result = {
        "airfoil_name": canonical_name,
        "reynolds": float(reynolds),
        "alpha": [round(float(val), 4) for val in alphas],
        "cl": [round(float(val), 6) for val in cl_arr],
        "cd": [round(float(val), 6) for val in cd_arr],
        "cm": [round(float(val), 6) for val in cm_arr],
        "cl_cd": [round(float(val), 6) for val in cl_cd_arr],
        "analysis_confidence": confidence_list,
        "summary": summary,
    }
    result["guardrails"] = evaluate_polar_guardrails(
        result,
        max_thickness=record.get("max_thickness"),
        max_camber=record.get("max_camber"),
    )
    with _polar_cache_lock:
        _POLAR_CACHE[cache_key] = copy.deepcopy(result)
        _POLAR_CACHE.move_to_end(cache_key)
        while len(_POLAR_CACHE) > _POLAR_CACHE_MAX:
            _POLAR_CACHE.popitem(last=False)

    logger.debug(
        "Polar cache miss: %s Re=%.0f solved in %.1f ms",
        canonical_name,
        reynolds,
        (time.perf_counter() - t0) * 1000.0,
    )
    return result


def calculate_wing_sizing(
    mtow_kg: float,
    wingspan_cm: float,
    chord_cm: float,
    cruise_speed_ms: float,
) -> dict[str, Any]:
    """Compute deterministic RC wing sizing, Reynolds number, stall speed, and motor thrust."""
    if not all(math.isfinite(v) for v in (mtow_kg, wingspan_cm, chord_cm, cruise_speed_ms)):
        raise ValueError("Wing sizing inputs must be finite.")
    if mtow_kg <= 0 or wingspan_cm <= 0 or chord_cm <= 0 or cruise_speed_ms <= 0:
        raise ValueError("All wing sizing inputs must be strictly positive.")

    span_m = wingspan_cm / 100.0
    chord_m = chord_cm / 100.0

    wing_area_m2 = span_m * chord_m
    aspect_ratio = (span_m**2) / wing_area_m2
    wing_loading_g_dm2 = (mtow_kg * 10.0) / wing_area_m2
    reynolds_number = (cruise_speed_ms * chord_m) / KINEMATIC_VISCOSITY_SEA_LEVEL_M2_S

    weight_n = mtow_kg * GRAVITY_M_S2
    stall_speed_ms = math.sqrt(
        (2.0 * weight_n)
        / (AIR_DENSITY_SEA_LEVEL_KG_M3 * wing_area_m2 * DEFAULT_CL_MAX_WING_SIZING)
    )

    def _thrust_entry(tw_ratio: float) -> dict[str, float]:
        thrust_kgf = tw_ratio * mtow_kg
        return {
            "tw_ratio": tw_ratio,
            "thrust_kgf": round(thrust_kgf, 4),
            "thrust_g": round(thrust_kgf * 1000.0, 2),
            "thrust_n": round(thrust_kgf * GRAVITY_M_S2, 4),
        }

    return {
        "wing_area_m2": round(wing_area_m2, 6),
        "aspect_ratio": round(aspect_ratio, 4),
        "wing_loading_g_dm2": round(wing_loading_g_dm2, 4),
        "reynolds_number": round(reynolds_number, 2),
        "stall_speed_ms": round(stall_speed_ms, 4),
        "recommended_thrust": {
            "trainer_cargo": _thrust_entry(0.6),
            "aerobatic": _thrust_entry(1.1),
        },
        "assumptions": {
            "air_density_kg_m3": AIR_DENSITY_SEA_LEVEL_KG_M3,
            "kinematic_viscosity_m2_s": KINEMATIC_VISCOSITY_SEA_LEVEL_M2_S,
            "cl_max": DEFAULT_CL_MAX_WING_SIZING,
            "gravity_m_s2": GRAVITY_M_S2,
        },
    }


def _mission_sql_candidates(mission_type: str) -> tuple[str, list[dict[str, Any]]]:
    """Normalize mission_type and select candidate airfoils from PostgreSQL."""
    m = mission_type.strip().lower().replace("_", "-")
    if any(k in m for k in ("sae", "regular")):
        canonical_mission = "sae_aero_regular"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.100 AND 0.165
              AND max_camber >= 0.038
            ORDER BY
                (CASE WHEN name IN ('s1223', 'e423', 'fx63137', 'goe506', 'naca4412') THEN 0 ELSE 1 END),
                ('high-lift' = ANY(category_tags)) DESC,
                max_camber DESC
            LIMIT 8;
        """
    elif "stol" in m or "utility" in m:
        canonical_mission = "stol_utility"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.105 AND 0.165
              AND max_camber BETWEEN 0.025 AND 0.085
            ORDER BY
                (CASE WHEN name IN ('fx63137', 'goe506', 's1223', 'e423', 'naca4412', 'clarky') THEN 0 ELSE 1 END),
                ('high-lift' = ANY(category_tags)) DESC,
                max_camber DESC
            LIMIT 8;
        """
    elif any(k in m for k in ("fpv", "mapping", "survey", "photogrammetry", "uav")):
        canonical_mission = "fpv_mapping_uav"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.080 AND 0.130
              AND max_camber BETWEEN 0.015 AND 0.042
              AND NOT ('reflex' = ANY(category_tags))
            ORDER BY
                (CASE WHEN name IN ('mh32', 'sd7037', 'ag25', 's3021', 'naca2412', 'rg15') THEN 0 ELSE 1 END),
                ('glider' = ANY(category_tags)) DESC,
                ABS(max_thickness - 0.10) ASC
            LIMIT 8;
        """
    elif any(k in m for k in ("cargo", "payload", "heavy")):
        canonical_mission = "cargo_lifter"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.095 AND 0.165
              AND max_camber >= 0.035
            ORDER BY
                (CASE WHEN name IN ('e423', 's1223', 'fx63137', 'goe506', 'naca4412') THEN 0 ELSE 1 END),
                ('high-lift' = ANY(category_tags)) DESC,
                max_camber DESC
            LIMIT 8;
        """
    elif any(k in m for k in ("glider", "soar", "sailplane", "endurance", "thermal")):
        canonical_mission = "endurance_glider"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.065 AND 0.115
              AND max_camber BETWEEN 0.014 AND 0.042
              AND NOT ('reflex' = ANY(category_tags))
            ORDER BY
                (CASE WHEN name IN ('s3021', 'sd7037', 'mh32', 'ag25', 'rg15') THEN 0 ELSE 1 END),
                ('glider' = ANY(category_tags)) DESC,
                ABS(max_thickness - 0.09) ASC
            LIMIT 8;
        """
    elif any(k in m for k in ("flying", "wing", "tailless", "plank", "reflex")):
        canonical_mission = "flying-wing"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE ('reflex' = ANY(category_tags))
              AND max_thickness BETWEEN 0.070 AND 0.135
              AND max_camber BETWEEN 0.005 AND 0.045
            ORDER BY
                (CASE WHEN name IN ('mh45', 'mh60', 's5010', 's5020', 'pw51') THEN 0 ELSE 1 END),
                ABS(max_thickness - 0.095) ASC
            LIMIT 8;
        """
    elif any(k in m for k in ("aerobatic", "3d", "pattern", "inverted", "symmetric")):
        canonical_mission = "aerobatic"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE ('symmetrical' = ANY(category_tags) OR ABS(max_camber) <= 0.004)
              AND max_thickness BETWEEN 0.085 AND 0.155
            ORDER BY
                (CASE WHEN name IN ('naca0012', 'naca0015', 'naca0009') THEN 0 ELSE 1 END),
                ABS(max_camber) ASC,
                ABS(max_thickness - 0.12) ASC
            LIMIT 8;
        """
    else:
        canonical_mission = "trainer"
        sql = """
            SELECT name, max_thickness, max_camber, category_tags, description
            FROM airfoils
            WHERE max_thickness BETWEEN 0.100 AND 0.150
              AND max_camber BETWEEN 0.015 AND 0.045
            ORDER BY
                (CASE WHEN name IN ('clarky', 'naca2412', 'naca4412', 'goe506') THEN 0 ELSE 1 END),
                ABS(max_thickness - 0.12) ASC,
                ABS(max_camber - 0.03) ASC
            LIMIT 8;
        """

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(sql)
            rows = cur.fetchall()

    if len(rows) < 3:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT name, max_thickness, max_camber, category_tags, description
                    FROM airfoils
                    ORDER BY max_thickness ASC
                    LIMIT 6;
                    """
                )
                rows = cur.fetchall()

    candidates = [
        {
            "name": r[0],
            "max_thickness": r[1],
            "max_camber": r[2],
            "category_tags": list(r[3] or []),
            "description": r[4],
        }
        for r in rows
    ]
    return canonical_mission, candidates


def _score_mission_polar(mission: str, polar: dict[str, Any]) -> float:
    """Compute a deterministic physics ranking score for a mission profile."""
    summary = polar["summary"]
    cl = polar["cl"]
    cd = polar["cd"]
    cm = polar["cm"]
    alphas = polar["alpha"]
    conf = polar.get("analysis_confidence") or [1.0] * len(cl)
    mean_conf = sum(conf) / max(len(conf), 1)

    max_cl = float(summary["max_cl"])
    max_ld = float(summary["max_ld"])
    stall_alpha = float(summary["stall_alpha"])

    endurance_factor = max(
        ((max(c_l, 0.0) ** 1.5) / max(c_d, 1e-6) for c_l, c_d in zip(cl, cd)),
        default=0.0,
    )
    idx_cruise = min(range(len(alphas)), key=lambda i: abs(alphas[i] - 2.0))
    cm_cruise = float(cm[idx_cruise])

    if mission == "sae_aero_regular":
        score = 45.0 * max_cl + 0.30 * endurance_factor + 0.15 * max_ld
    elif mission == "stol_utility":
        score = 38.0 * max_cl + 2.5 * stall_alpha + 0.25 * max_ld
    elif mission == "fpv_mapping_uav":
        score = 1.2 * max_ld + 0.65 * endurance_factor + 10.0 * max_cl
    elif mission == "cargo_lifter":
        score = 40.0 * max_cl + 0.35 * endurance_factor + 0.15 * max_ld
    elif mission == "endurance_glider":
        score = 1.0 * max_ld + 0.4 * endurance_factor
    elif mission == "flying-wing":
        cm_bonus = 60.0 if cm_cruise >= -0.005 else max(-50.0, cm_cruise * 500.0)
        score = max_ld + cm_bonus + 10.0 * max_cl
    elif mission == "aerobatic":
        score = 35.0 * max_cl + 0.3 * max_ld - 400.0 * abs(cm_cruise) + 1.5 * stall_alpha
    else:
        score = 25.0 * max_cl + 0.6 * max_ld + 2.0 * stall_alpha

    if mean_conf < 0.7:
        score *= max(0.2, mean_conf)
    return round(float(score), 4)


def select_mission_airfoils(
    mission_type: str,
    target_reynolds: float,
    top_n: int = 3,
) -> tuple[str, list[dict[str, Any]]]:
    """Filter Postgres airfoils for mission_type and rank via NeuralFoil."""
    canonical_mission, candidates = _mission_sql_candidates(mission_type)
    evaluated: list[dict[str, Any]] = []

    for cand in candidates:
        try:
            record = load_airfoil_record(cand["name"])
            polar = run_polar_analysis(record["name"], reynolds=float(target_reynolds))
            max_cl_val = polar["summary"]["max_cl"]
            max_ld_val = polar["summary"]["max_ld"]
            if not (0.2 <= max_cl_val <= 3.2 and 1.0 <= max_ld_val <= 220.0):
                continue
            score = _score_mission_polar(canonical_mission, polar)
            evaluated.append(
                {
                    "name": record["name"],
                    "mission_score": score,
                    "max_thickness": record["max_thickness"],
                    "max_camber": record["max_camber"],
                    "category_tags": record["category_tags"],
                    "description": record["description"],
                    "coordinates": record["coordinates"],
                    "polar": polar,
                }
            )
        except Exception:
            continue

    evaluated.sort(key=lambda item: item["mission_score"], reverse=True)
    return canonical_mission, evaluated[:top_n]
