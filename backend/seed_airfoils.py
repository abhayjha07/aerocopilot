"""Seed the full UIUC Airfoil Coordinates Database (~1,600-2,100+ airfoils) into Postgres.

Pulls valid Selig/Lednicer .dat files from an open GitHub mirror of the UIUC
database (with local bundled fallback from aerosandbox if offline), normalizes
coordinates from leading edge (0, 0) to trailing edge (1, 0) in standard
counterclockwise Selig contour order, computes max_thickness, max_camber, and
category tags, embeds descriptions locally with BAAI/bge-base-en-v1.5, and
batch-upserts into PostgreSQL + pgvector.
"""

from __future__ import annotations

import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from pgvector import Vector
from psycopg2.extras import Json, execute_values

from database import get_db_connection, init_db
from rag_engine import embed_texts, seed_starter_knowledge

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("seed_airfoils")

# Open GitHub mirror hosting the full UIUC .dat airfoil collection
GITHUB_MIRROR_URL = os.getenv(
    "UIUC_GITHUB_MIRROR_URL",
    "https://github.com/peterdsharpe/AeroSandbox.git",
)
GITHUB_MIRROR_SUBDIR = os.getenv(
    "UIUC_GITHUB_MIRROR_SUBDIR",
    "aerosandbox/geometry/airfoil/airfoil_database",
)

CURATED_DESCRIPTIONS: dict[str, str] = {
    "goe506": "Gottingen 506: Classic thick cambered high-lift section suited to RC trainers, endurance, and heavy-lift cargo wings.",
    "s3021": "Selig S3021: Gentle-stalling low-Reynolds-number airfoil widely used in thermal RC gliders and lightweight sailplanes.",
    "naca0012": "NACA 0012: Benchmark 12%-thick symmetric airfoil used for aerobatic models, tail surfaces, and solver validation.",
    "naca2412": "NACA 2412: Versatile 2%-camber, 12%-thick section common on sport trainers and scale general-aviation RC aircraft.",
    "naca4412": "NACA 4412: High-camber 12%-thick airfoil offering strong lift and forgiving stall for STOL and utility RC builds.",
    "clarky": "Clark Y: Iconic flat-bottomed ~11.7%-thick airfoil favored for RC trainers and straightforward wing construction.",
    "e423": "Eppler 423: High-lift, strongly cambered low-Re airfoil popular in SAE Aero Design and heavy-payload cargo aircraft.",
    "mh32": "Martin Hepperle MH 32: Low-drag F3J/F5J thermal sailplane airfoil balancing float with crisp penetration.",
    "ag25": "Mark Drela AG 25: Modern low-Reynolds-number DLG and lightweight thermal glider airfoil.",
    "sd7037": "Selig-Donovan SD 7037: Proven RC sailplane and sport glider section with strong L/D at Re 100k-300k.",
    "fx63137": "Wortmann FX 63-137: High-lift, 13.7%-thick low-Re airfoil used on endurance UAVs and heavy-lift wings.",
    "rg15": "Rolf Girsberger RG-15: Fast F3B, slope-soaring, and all-round sport glider airfoil with wide drag bucket.",
    "s1223": "Selig S1223: Extreme high-lift concave-pressure-recovery airfoil for heavy-payload competition and STOL UAVs.",
    "mh45": "Martin Hepperle MH 45: Low-moment reflexed airfoil widely used for swept flying wings and fast plank wings.",
    "mh60": "Martin Hepperle MH 60: Classic flying-wing reflex section offering benign stall and positive pitching moment.",
    "s5010": "Selig S5010: Low-Reynolds-number reflexed flying wing and tailless glider airfoil.",
    "s5020": "Selig S5020: Reflexed flying-wing section designed for tailless plank stability.",
}

_FLOAT_PAIR_RE = re.compile(
    r"^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?)\s+"
    r"([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?)(?:\s+.*)?$"
)


def generate_naca4_coordinates(
    max_camber: float,
    camber_pos: float,
    thickness: float,
    n_points_per_surface: int = 81,
) -> np.ndarray:
    """Generate a clean closed-contour Selig-ordered NACA 4-digit airfoil (N, 2)."""
    beta = np.linspace(0.0, np.pi, n_points_per_surface)
    x = 0.5 * (1.0 - np.cos(beta))

    yt = 5.0 * thickness * (
        0.2969 * np.sqrt(x)
        - 0.1260 * x
        - 0.3516 * x**2
        + 0.2843 * x**3
        - 0.1036 * x**4
    )

    if max_camber == 0.0 or camber_pos <= 0.0:
        yc = np.zeros_like(x)
        dyc_dx = np.zeros_like(x)
    else:
        yc = np.where(
            x < camber_pos,
            (max_camber / camber_pos**2) * (2.0 * camber_pos * x - x**2),
            (max_camber / (1.0 - camber_pos) ** 2)
            * ((1.0 - 2.0 * camber_pos) + 2.0 * camber_pos * x - x**2),
        )
        dyc_dx = np.where(
            x < camber_pos,
            (2.0 * max_camber / camber_pos**2) * (camber_pos - x),
            (2.0 * max_camber / (1.0 - camber_pos) ** 2) * (camber_pos - x),
        )

    theta = np.arctan(dyc_dx)
    xu = x - yt * np.sin(theta)
    yu = yc + yt * np.cos(theta)
    xl = x + yt * np.sin(theta)
    yl = yc - yt * np.cos(theta)

    x_selig = np.concatenate([xu[::-1], xl[1:]])
    y_selig = np.concatenate([yu[::-1], yl[1:]])
    return np.column_stack([x_selig, y_selig])


def _extract_header(raw_text: str, fallback_name: str) -> str:
    """Extract clean human-readable title from the first non-empty header line."""
    for line in raw_text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if _FLOAT_PAIR_RE.match(stripped):
            return fallback_name.upper()
        return re.sub(r"\s+", " ", stripped)[:120]
    return fallback_name.upper()


def parse_uiuc_dat(raw_text: str) -> np.ndarray:
    """Parse Selig or Lednicer .dat text into an (N, 2) Selig-ordered contour."""
    stripped_head = raw_text.lstrip()
    if stripped_head.startswith("<") or "<html" in stripped_head[:512].lower():
        raise ValueError("Received HTML page instead of plain-text airfoil .dat coordinates.")

    lines = [line.strip() for line in raw_text.splitlines()]
    non_empty = [line for line in lines if line]
    if len(non_empty) < 6:
        raise ValueError("Airfoil .dat file contains too few lines.")

    start_idx = 0 if _FLOAT_PAIR_RE.match(non_empty[0]) else 1
    parsed_blocks: list[list[tuple[float, float]]] = []
    current_block: list[tuple[float, float]] = []

    for line in lines[1 if start_idx == 1 else 0 :]:
        stripped = line.strip()
        if not stripped:
            if current_block:
                parsed_blocks.append(current_block)
                current_block = []
            continue
        match = _FLOAT_PAIR_RE.match(stripped)
        if match:
            x_s = match.group(1).replace("D", "E").replace("d", "e")
            y_s = match.group(2).replace("D", "E").replace("d", "e")
            current_block.append((float(x_s), float(y_s)))

    if current_block:
        parsed_blocks.append(current_block)

    all_points = [pt for block in parsed_blocks for pt in block]
    if len(all_points) < 10:
        raise ValueError("Parsed fewer than 10 valid coordinate pairs.")

    first_x, first_y = all_points[0]
    if (
        first_x > 1.5
        and first_y > 1.5
        and abs(first_x - round(first_x)) < 1e-4
        and abs(first_y - round(first_y)) < 1e-4
        and len(all_points) >= int(round(first_x)) + int(round(first_y))
    ):
        n_upper = int(round(first_x))
        n_lower = int(round(first_y))
        body = all_points[1:]
        upper = np.array(body[:n_upper], dtype=float)
        lower = np.array(body[n_upper : n_upper + n_lower], dtype=float)
        if np.linalg.norm(upper[-1] - lower[0]) > np.linalg.norm(upper[0] - lower[0]):
            upper_rev = upper[::-1]
            if np.linalg.norm(upper_rev[-1] - lower[0]) < 1e-6:
                return np.vstack([upper_rev, lower[1:]])
            return np.vstack([upper_rev, lower])

    if len(parsed_blocks) == 2:
        b0 = np.array(parsed_blocks[0], dtype=float)
        b1 = np.array(parsed_blocks[1], dtype=float)
        if (
            len(b0) >= 4
            and len(b1) >= 4
            and b0[0, 0] < b0[-1, 0]
            and b1[0, 0] < b1[-1, 0]
            and b0[0, 0] < 0.25
            and b1[0, 0] < 0.25
        ):
            upper_rev = b0[::-1]
            if np.linalg.norm(upper_rev[-1] - b1[0]) < 1e-6:
                return np.vstack([upper_rev, b1[1:]])
            return np.vstack([upper_rev, b1])

    return np.array(all_points, dtype=float)


def normalize_coordinates(coords: np.ndarray) -> np.ndarray:
    """Normalize airfoil coordinates to unit chord from LE (0, 0) to TE (1, 0).

    Preserves standard Selig counterclockwise contour order (upper TE -> LE -> lower TE)
    required by NeuralFoil while normalizing chord span strictly to [0.0, 1.0].
    """
    pts = np.asarray(coords, dtype=float).copy()
    if pts.ndim != 2 or pts.shape[1] != 2 or len(pts) < 10:
        raise ValueError("Invalid coordinate array shape for airfoil normalization.")
    if not np.all(np.isfinite(pts)):
        raise ValueError("Coordinate array contains NaN or Inf values.")

    te = 0.5 * (pts[0] + pts[-1])
    dists_from_te = np.linalg.norm(pts - te, axis=1)
    le_idx = int(np.argmax(dists_from_te))
    le = pts[le_idx].copy()

    pts -= le
    te_shifted = te - le
    chord = float(np.hypot(te_shifted[0], te_shifted[1]))
    if chord <= 1e-9:
        raise ValueError("Degenerate airfoil geometry with near-zero chord.")

    angle = math.atan2(te_shifted[1], te_shifted[0])
    cos_a = math.cos(-angle)
    sin_a = math.sin(-angle)
    rot_matrix = np.array([[cos_a, -sin_a], [sin_a, cos_a]], dtype=float)
    pts = (pts @ rot_matrix.T) / chord

    min_x = float(np.min(pts[:, 0]))
    max_x = float(np.max(pts[:, 0]))
    span_x = max_x - min_x
    if span_x > 1e-9 and (abs(min_x) > 1e-7 or abs(max_x - 1.0) > 1e-7):
        pts[:, 0] = (pts[:, 0] - min_x) / span_x
        pts[:, 1] = pts[:, 1] / span_x

    pts[:, 0] = np.clip(pts[:, 0], 0.0, 1.0)

    le_idx = int(np.argmin(pts[:, 0]))
    upper_candidate = pts[: le_idx + 1]
    lower_candidate = pts[le_idx:]
    if len(upper_candidate) >= 2 and len(lower_candidate) >= 2:
        if float(np.mean(upper_candidate[:, 1])) < float(np.mean(lower_candidate[:, 1])):
            pts = pts[::-1].copy()

    return np.round(pts, 7)


def _unique_sorted_surface(surface: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Sort a surface curve by x ascending and average duplicate x coordinates."""
    order = np.argsort(surface[:, 0])
    sorted_pts = surface[order]
    xs, inverse, counts = np.unique(
        sorted_pts[:, 0], return_inverse=True, return_counts=True
    )
    ys = np.zeros_like(xs)
    np.add.at(ys, inverse, sorted_pts[:, 1])
    ys /= counts
    return xs, ys


def _compute_thickness_and_camber_curves(
    coords: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (x_grid, thickness_curve, camber_curve) across unit chord."""
    pts = np.asarray(coords, dtype=float)
    le_idx = int(np.argmin(pts[:, 0]))
    upper_raw = pts[: le_idx + 1]
    lower_raw = pts[le_idx:]

    if len(upper_raw) < 2 or len(lower_raw) < 2:
        raise ValueError("Unable to split airfoil into upper and lower surfaces.")

    xu, yu = _unique_sorted_surface(upper_raw)
    xl, yl = _unique_sorted_surface(lower_raw)

    beta = np.linspace(0.0, np.pi, 501)
    x_grid = 0.5 * (1.0 - np.cos(beta))

    yu_interp = np.interp(x_grid, xu, yu)
    yl_interp = np.interp(x_grid, xl, yl)

    thickness = yu_interp - yl_interp
    camber = 0.5 * (yu_interp + yl_interp)
    return x_grid, thickness, camber


def compute_geometry_metrics(coords: np.ndarray) -> tuple[float, float]:
    """Compute max_thickness and max_camber as fractions of unit chord."""
    _, thickness, camber = _compute_thickness_and_camber_curves(coords)
    max_thickness = float(np.max(thickness))
    max_camber_idx = int(np.argmax(np.abs(camber)))
    max_camber = float(camber[max_camber_idx])
    if abs(max_camber) < 1e-5:
        max_camber = 0.0
    return round(max_thickness, 6), round(max_camber, 6)


def classify_airfoil(
    name: str,
    coords: np.ndarray,
    max_thickness: float,
    max_camber: float,
) -> list[str]:
    """Auto-classify airfoil into category tags from geometry and aerodynamic family."""
    low_name = name.lower()
    x_grid, _, camber = _compute_thickness_and_camber_curves(coords)
    tags: list[str] = []

    if abs(max_camber) < 0.002:
        tags.append("symmetrical")

    # Geometric reflex detection: aft camber turns upward or reverses sign near TE
    aft_mask = (x_grid >= 0.68) & (x_grid <= 0.97)
    mid_mask = (x_grid >= 0.15) & (x_grid <= 0.55)
    aft_camber = camber[aft_mask]
    mid_camber_max = float(np.max(camber[mid_mask])) if np.any(mid_mask) else 0.0

    idx_75 = int(np.argmin(np.abs(x_grid - 0.75)))
    idx_94 = int(np.argmin(np.abs(x_grid - 0.94)))
    aft_slope = float(camber[idx_94] - camber[idx_75])

    known_reflex_prefixes = (
        "mh45",
        "mh60",
        "mh61",
        "mh62",
        "mh64",
        "mh78",
        "s5010",
        "s5020",
        "pw51",
        "pw75",
        "pw98",
        "pw106",
        "eh1",
        "eh2",
        "eh3",
        "hs1",
        "hs3",
        "hs5",
        "jwl",
        "rs004",
        "fauvel",
        "sipkill",
    )
    is_five_digit_reflex = bool(re.match(r"^naca\d{2}1\d{2}$", low_name))
    has_geometric_reflex = (
        (mid_camber_max > 0.003 and float(np.min(aft_camber)) < -0.0008)
        or (aft_slope > 0.0012 and max_camber > 0.002)
    )
    if (
        has_geometric_reflex
        or is_five_digit_reflex
        or low_name.startswith(known_reflex_prefixes)
    ):
        tags.append("reflex")

    known_high_lift_prefixes = (
        "e423",
        "s1223",
        "s1210",
        "fx63",
        "fx74",
        "goe",
        "ch10",
        "naca44",
        "naca64",
    )
    if (
        max_camber >= 0.042
        or (max_camber >= 0.032 and max_thickness >= 0.11)
        or low_name.startswith(known_high_lift_prefixes)
    ):
        tags.append("high-lift")

    known_glider_prefixes = (
        "s3021",
        "sd70",
        "mh3",
        "ag",
        "rg15",
        "hq",
        "dae",
        "e205",
        "e214",
        "e374",
        "e387",
        "sa703",
        "s4083",
        "fx60",
    )
    if (
        (0.06 <= max_thickness <= 0.115 and 0.012 <= max_camber <= 0.045 and "reflex" not in tags)
        or low_name.startswith(known_glider_prefixes)
    ):
        tags.append("glider")

    known_low_re_prefixes = (
        "ag",
        "sd",
        "s30",
        "s40",
        "s1223",
        "e387",
        "e193",
        "e423",
        "mh3",
        "mh4",
        "mh6",
        "hn",
        "dae",
        "rg15",
        "fx60",
        "fx63",
        "aquila",
        "drela",
        "bw",
    )
    if (
        (0.035 <= max_thickness <= 0.105 and max_camber >= 0.008)
        or low_name.startswith(known_low_re_prefixes)
    ):
        tags.append("low-reynolds")

    if not tags or (0.08 <= max_thickness <= 0.16 and abs(max_camber) <= 0.045):
        tags.append("general")

    # Preserve deterministic unique order
    return list(dict.fromkeys(tags))


def build_airfoil_description(
    name: str,
    header_title: str,
    max_thickness: float,
    max_camber: float,
    category_tags: list[str],
) -> str:
    """Build a rich, searchable engineering description for semantic + keyword RAG."""
    t_pct = max_thickness * 100.0
    c_pct = max_camber * 100.0
    tags_str = ", ".join(category_tags)

    if name in CURATED_DESCRIPTIONS:
        return (
            f"{CURATED_DESCRIPTIONS[name]} "
            f"(Thickness: {t_pct:.1f}%, Camber: {c_pct:.1f}%, Tags: {tags_str}.)"
        )

    if "symmetrical" in category_tags:
        profile_note = "Symmetric zero-camber section suited for aerobatic wings, control surfaces, and tailplanes."
    elif "reflex" in category_tags:
        profile_note = "Reflexed camber trailing edge suited for flying wings, tailless aircraft, and low pitching-moment flight."
    elif "high-lift" in category_tags:
        profile_note = "High-camber high-lift airfoil suited for heavy-lift cargo UAVs, STOL wings, and slow flyers."
    elif "glider" in category_tags:
        profile_note = "Low-drag cambered section suited for thermal soaring gliders, sailplanes, and endurance UAVs."
    elif "low-reynolds" in category_tags:
        profile_note = "Thin low-Reynolds-number profile suited for lightweight RC models and small UAVs."
    else:
        profile_note = "General-purpose aerodynamic section for sport RC models, trainers, and multi-role wings."

    clean_header = header_title if header_title and header_title.lower() != name else name.upper()
    return (
        f"{clean_header} ({name}): {t_pct:.1f}% max thickness, {c_pct:.1f}% max camber. "
        f"Categories: {tags_str}. {profile_note}"
    )


def acquire_uiuc_dat_directory() -> tuple[Path, Path | None]:
    """Fetch full UIUC .dat database from open GitHub mirror, or fallback locally.

    Returns (dat_directory, temp_clone_root_to_cleanup_or_None).
    """
    local_override = os.getenv("UIUC_LOCAL_DAT_DIR")
    if local_override and Path(local_override).is_dir():
        logger.info("Using local UIUC .dat directory override: %s", local_override)
        return Path(local_override), None

    temp_root = Path(tempfile.mkdtemp(prefix="aerocopilot_uiuc_"))
    try:
        logger.info(
            "Cloning UIUC airfoil collection from open GitHub mirror (%s)...",
            GITHUB_MIRROR_URL,
        )
        subprocess.run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "--filter=blob:none",
                "--sparse",
                GITHUB_MIRROR_URL,
                str(temp_root),
            ],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=120,
        )
        subprocess.run(
            ["git", "-C", str(temp_root), "sparse-checkout", "set", GITHUB_MIRROR_SUBDIR],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=120,
        )
        dat_dir = temp_root / GITHUB_MIRROR_SUBDIR
        if dat_dir.is_dir() and any(dat_dir.glob("*.dat")):
            logger.info("Successfully fetched UIUC .dat files from GitHub mirror.")
            return dat_dir, temp_root
        raise RuntimeError(f"Sparse checkout did not contain .dat files at {dat_dir}")
    except Exception as exc:
        shutil.rmtree(temp_root, ignore_errors=True)
        logger.warning(
            "GitHub mirror clone unavailable (%s). Falling back to bundled AeroSandbox UIUC database.",
            exc,
        )
        import aerosandbox.geometry.airfoil as asb_airfoil

        bundled_dir = Path(asb_airfoil.__file__).resolve().parent / "airfoil_database"
        if not bundled_dir.is_dir():
            raise RuntimeError("No UIUC .dat source available.") from exc
        return bundled_dir, None


def seed_all_airfoils(embed_batch_size: int = 64) -> dict[str, Any]:
    """Initialize schema, parse all ~1,600-2,174 UIUC .dat files, embed, and batch-upsert."""
    init_db()
    dat_dir, temp_cleanup_dir = acquire_uiuc_dat_directory()

    records: list[dict[str, Any]] = []
    skipped = 0
    seen_names: set[str] = set()

    try:
        dat_files = sorted(dat_dir.glob("*.dat"), key=lambda p: p.stem.lower())
        logger.info("Found %d .dat files in %s", len(dat_files), dat_dir)

        for dat_path in dat_files:
            name = dat_path.stem.strip().lower()
            if not name or name in seen_names:
                continue
            try:
                raw_text = dat_path.read_text(encoding="utf-8", errors="replace")
                header_title = _extract_header(raw_text, name)
                parsed = parse_uiuc_dat(raw_text)
                normalized = normalize_coordinates(parsed)
                max_t, max_c = compute_geometry_metrics(normalized)
                if max_t <= 0.001 or max_t > 0.90:
                    raise ValueError(f"Unphysical max_thickness={max_t}")

                tags = classify_airfoil(name, normalized, max_t, max_c)
                desc = build_airfoil_description(name, header_title, max_t, max_c, tags)
                records.append(
                    {
                        "name": name,
                        "max_thickness": max_t,
                        "max_camber": max_c,
                        "coordinates": normalized.tolist(),
                        "description": desc,
                        "category_tags": tags,
                    }
                )
                seen_names.add(name)
            except Exception as exc:
                skipped += 1
                logger.debug("Skipped '%s': %s", dat_path.name, exc)
    finally:
        if temp_cleanup_dir is not None:
            shutil.rmtree(temp_cleanup_dir, ignore_errors=True)

    if not records:
        raise RuntimeError("No valid airfoils parsed from UIUC dataset.")

    logger.info(
        "Parsed %d valid airfoils (skipped %d). Computing 768-dim Gemini embeddings...",
        len(records),
        skipped,
    )
    descriptions = [rec["description"] for rec in records]
    embeddings = embed_texts(descriptions, batch_size=embed_batch_size)

    rows_to_upsert = [
        (
            rec["name"],
            rec["max_thickness"],
            rec["max_camber"],
            Json(rec["coordinates"]),
            rec["description"],
            rec["category_tags"],
            Vector(vec) if vec is not None else None,
        )
        for rec, vec in zip(records, embeddings)
    ]

    logger.info("Batch-upserting %d airfoils into PostgreSQL...", len(rows_to_upsert))
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            execute_values(
                cur,
                """
                INSERT INTO airfoils (
                    name, max_thickness, max_camber, coordinates, description, category_tags, embedding
                )
                VALUES %s
                ON CONFLICT (name) DO UPDATE SET
                    max_thickness = EXCLUDED.max_thickness,
                    max_camber = EXCLUDED.max_camber,
                    coordinates = EXCLUDED.coordinates,
                    description = EXCLUDED.description,
                    category_tags = EXCLUDED.category_tags,
                    embedding = EXCLUDED.embedding;
                """,
                rows_to_upsert,
                page_size=250,
            )

    kb_stats = seed_starter_knowledge()
    logger.info(
        "Seeding complete: %d airfoils upserted (%d skipped), starter KB docs ingested=%d (%d chunks).",
        len(rows_to_upsert),
        skipped,
        kb_stats["files_ingested"],
        kb_stats["chunks_stored"],
    )
    return {
        "airfoils_seeded": len(rows_to_upsert),
        "skipped": skipped,
        "knowledge_docs": kb_stats,
    }


if __name__ == "__main__":
    summary = seed_all_airfoils()
    print(f"Successfully seeded {summary['airfoils_seeded']} airfoils.")
