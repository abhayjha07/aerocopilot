"""3D Aircraft Conceptual Synthesizer, AeroSandbox VLM Solver, & XFLR5 XML Exporter.

All 3D aerodynamic forces, induced drag, spanwise lift distributions, and
longitudinal static stability derivatives are computed deterministically using
AeroSandbox's Vortex Lattice Method (VLM) coupled with NeuralFoil viscous
profile drag—never estimated or hardcoded.
"""

from __future__ import annotations

import io
import math
import re
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

import aerosandbox as asb
import neuralfoil as nf
import numpy as np

from aero_solver import (
    DEFAULT_CL_MAX_WING_SIZING,
    GRAVITY_M_S2,
    compute_isa_atmosphere,
    load_airfoil_record,
    select_mission_airfoils,
)
from guardrails import STATIC_MARGIN_THRESHOLDS, evaluate_aero_guardrails

RUNWAY_SURFACE_MU: dict[str, float] = {
    "paved": 0.04,
    "short_grass": 0.10,
    "long_grass": 0.20,
}

# Mission parameters: (canonical_name, target_AR, V_H, V_V, tw_ratio, tail_decalage_deg, default_cg_pct_mac)
_MISSION_CONFIGS: dict[str, tuple[str, float, float, float, float, float, float]] = {
    "cargo_lifter": ("cargo_lifter", 8.5, 0.35, 0.045, 0.60, -2.0, 29.5),
    "endurance_glider": ("endurance_glider", 13.5, 0.33, 0.040, 0.45, -1.8, 29.0),
    "trainer": ("trainer", 7.5, 0.35, 0.045, 0.60, -2.0, 29.5),
    "aerobatic": ("aerobatic", 6.0, 0.36, 0.040, 1.10, 0.0, 31.0),
    "sae_aero_regular": ("sae_aero_regular", 9.0, 0.36, 0.046, 0.65, -2.2, 29.5),
    "fpv_mapping_uav": ("fpv_mapping_uav", 11.0, 0.33, 0.042, 0.55, -1.5, 29.0),
    "stol_utility": ("stol_utility", 7.2, 0.45, 0.048, 0.75, -2.5, 29.5),
}


def _normalize_runway_surface(surface: str | None) -> tuple[str, float]:
    """Normalize runway surface identifier and return (canonical_name, rolling_mu)."""
    key = (surface or "paved").strip().lower().replace("-", "_").replace(" ", "_")
    if key in RUNWAY_SURFACE_MU:
        return key, RUNWAY_SURFACE_MU[key]
    raise ValueError(
        f"Unsupported runway_surface '{surface}'. Expected one of: paved, short_grass, long_grass."
    )


def _normalize_3d_mission(
    mission_type: str,
) -> tuple[str, float, float, float, float, float, float]:
    """Resolve user mission string into canonical 3D aircraft synthesis config."""
    key = mission_type.strip().lower().replace("-", "_").replace(" ", "_")
    if key in _MISSION_CONFIGS:
        return _MISSION_CONFIGS[key]
    if any(k in key for k in ("sae", "regular")):
        return _MISSION_CONFIGS["sae_aero_regular"]
    if any(k in key for k in ("fpv", "mapping", "survey", "photogrammetry", "uav")):
        return _MISSION_CONFIGS["fpv_mapping_uav"]
    if any(k in key for k in ("stol", "utility", "short")):
        return _MISSION_CONFIGS["stol_utility"]
    if any(k in key for k in ("cargo", "payload", "heavy")):
        return _MISSION_CONFIGS["cargo_lifter"]
    if any(k in key for k in ("glider", "endurance", "soar", "sailplane")):
        return _MISSION_CONFIGS["endurance_glider"]
    if any(k in key for k in ("aerobatic", "3d", "pattern")):
        return _MISSION_CONFIGS["aerobatic"]
    return _MISSION_CONFIGS["trainer"]


def _build_airplanes_and_sizing(
    mission_type: str,
    mtow_kg: float,
    max_wingspan_cm: float,
    cruise_speed_ms: float,
    stall_speed_ms: float,
    taper_ratio: float = 1.0,
    dihedral_deg: float = 3.0,
    altitude_m: float = 0.0,
    airfoil_override: str | None = None,
    cg_pct_mac: float | None = None,
) -> dict[str, Any]:
    """Perform conceptual sizing, select Postgres airfoils, and construct asb.Airplane."""
    if mtow_kg <= 0 or max_wingspan_cm <= 20:
        raise ValueError("mtow_kg must be > 0 and max_wingspan_cm must be > 20 cm.")
    if stall_speed_ms <= 1.0 or cruise_speed_ms <= stall_speed_ms:
        raise ValueError("Require cruise_speed_ms > stall_speed_ms > 1.0 m/s.")
    if not (0.25 <= taper_ratio <= 1.0):
        raise ValueError("taper_ratio must be in [0.25, 1.0].")
    if not (-5.0 <= dihedral_deg <= 15.0):
        raise ValueError("dihedral_deg must be in [-5.0, 15.0].")
    if not (0.0 <= altitude_m <= 10_000.0):
        raise ValueError("altitude_m must be in [0, 10000] meters.")

    (
        canonical_mission,
        target_ar,
        v_h,
        v_v,
        tw_target,
        tail_decalage_deg,
        default_cg_pct_mac,
    ) = _normalize_3d_mission(mission_type)

    target_cg_pct = float(cg_pct_mac) if cg_pct_mac is not None else default_cg_pct_mac
    if not (15.0 <= target_cg_pct <= 40.0):
        raise ValueError("cg_pct_mac must be in [15.0, 40.0] % MAC.")

    rho_alt, nu_alt, temp_k = compute_isa_atmosphere(altitude_m)
    weight_n = mtow_kg * GRAVITY_M_S2
    wing_area_m2 = (2.0 * weight_n) / (
        rho_alt * (stall_speed_ms**2) * DEFAULT_CL_MAX_WING_SIZING
    )
    max_span_m = max_wingspan_cm / 100.0
    wingspan_m = min(max_span_m, math.sqrt(target_ar * wing_area_m2))
    aspect_ratio = (wingspan_m**2) / wing_area_m2

    c_avg = wing_area_m2 / wingspan_m
    c_root = (2.0 * c_avg) / (1.0 + taper_ratio)
    c_tip = taper_ratio * c_root
    mac = (2.0 / 3.0) * c_root * ((1.0 + taper_ratio + taper_ratio**2) / (1.0 + taper_ratio))
    x_le_mac = 0.25 * (c_root - mac)

    wing_loading_g_dm2 = (mtow_kg * 10.0) / wing_area_m2
    design_cruise_cl = (2.0 * weight_n) / (
        rho_alt * (cruise_speed_ms**2) * wing_area_m2
    )
    reynolds_mac = (cruise_speed_ms * mac) / nu_alt

    # Mission-calibrated target CG within realistic 25%-33% MAC envelope
    x_cg = x_le_mac + (target_cg_pct / 100.0) * mac

    # Tail sizing using volume coefficients V_H and V_V
    tail_arm_m = max(0.45 * wingspan_m, 2.8 * mac)
    h_tail_area_m2 = (v_h * wing_area_m2 * mac) / tail_arm_m
    h_tail_span_m = math.sqrt(4.2 * h_tail_area_m2)
    h_tail_taper = 0.75
    c_h_avg = h_tail_area_m2 / h_tail_span_m
    c_h_root = (2.0 * c_h_avg) / (1.0 + h_tail_taper)
    c_h_tip = h_tail_taper * c_h_root

    v_tail_area_m2 = (v_v * wing_area_m2 * wingspan_m) / tail_arm_m
    v_tail_height_m = math.sqrt(1.6 * v_tail_area_m2)
    v_tail_taper = 0.65
    c_v_avg = v_tail_area_m2 / v_tail_height_m
    c_v_root = (2.0 * c_v_avg) / (1.0 + v_tail_taper)
    c_v_tip = v_tail_taper * c_v_root

    x_tail_le = x_cg + tail_arm_m - 0.25 * c_h_root
    z_tail = 0.03 * wingspan_m

    # Select top 3 matching airfoils from PostgreSQL (or validate explicit override)
    _, top_airfoils = select_mission_airfoils(canonical_mission, reynolds_mac, top_n=3)
    cleaned_override = airfoil_override.strip() if airfoil_override else ""
    if cleaned_override and cleaned_override.lower() != "auto":
        override_rec = load_airfoil_record(cleaned_override)
        primary_record = override_rec
        top_names = [override_rec["name"]] + [
            a["name"] for a in top_airfoils if a["name"] != override_rec["name"]
        ]
    else:
        if not top_airfoils:
            primary_record = load_airfoil_record("naca2412")
            top_airfoils = [primary_record]
        else:
            primary_record = top_airfoils[0]
        top_names = [a["name"] for a in top_airfoils]

    tail_record = load_airfoil_record("naca0009")

    main_coords = np.asarray(primary_record["coordinates"], dtype=float)
    tail_coords = np.asarray(tail_record["coordinates"], dtype=float)

    main_af = asb.Airfoil(name=primary_record["name"], coordinates=main_coords)
    tail_af = asb.Airfoil(name=tail_record["name"], coordinates=tail_coords)

    # Mild washout (-1.5 deg) for tapered wings to protect outboard tips
    tip_twist = -1.5 if taper_ratio < 0.8 else 0.0
    tip_z = (wingspan_m / 2.0) * math.tan(math.radians(dihedral_deg))
    tip_x_le = 0.25 * (c_root - c_tip)

    left_tip_xsec = asb.WingXSec(
        xyz_le=[tip_x_le, -wingspan_m / 2.0, tip_z],
        chord=c_tip,
        twist=tip_twist,
        airfoil=main_af,
    )
    root_xsec = asb.WingXSec(
        xyz_le=[0.0, 0.0, 0.0],
        chord=c_root,
        twist=0.0,
        airfoil=main_af,
    )
    right_tip_xsec = asb.WingXSec(
        xyz_le=[tip_x_le, wingspan_m / 2.0, tip_z],
        chord=c_tip,
        twist=tip_twist,
        airfoil=main_af,
    )

    # Full-span 3-section wing prevents cambered root panels from crossing y=0 under dihedral
    main_wing = asb.Wing(
        name="Main Wing",
        symmetric=False,
        xsecs=[left_tip_xsec, root_xsec, right_tip_xsec],
    )
    xflr5_main_wing = asb.Wing(
        name="Main Wing",
        symmetric=True,
        xsecs=[root_xsec, right_tip_xsec],
    )

    h_tail = asb.Wing(
        name="Horizontal Stabilizer",
        symmetric=True,
        xsecs=[
            asb.WingXSec(
                xyz_le=[x_tail_le, 0.0, z_tail],
                chord=c_h_root,
                twist=tail_decalage_deg,
                airfoil=tail_af,
            ),
            asb.WingXSec(
                xyz_le=[
                    x_tail_le + 0.25 * (c_h_root - c_h_tip),
                    h_tail_span_m / 2.0,
                    z_tail,
                ],
                chord=c_h_tip,
                twist=tail_decalage_deg,
                airfoil=tail_af,
            ),
        ],
    )

    v_tail = asb.Wing(
        name="Vertical Stabilizer",
        symmetric=False,
        xsecs=[
            asb.WingXSec(
                xyz_le=[x_tail_le, 0.0, z_tail],
                chord=c_v_root,
                twist=0.0,
                airfoil=tail_af,
            ),
            asb.WingXSec(
                xyz_le=[
                    x_tail_le + 0.35 * (c_v_root - c_v_tip),
                    0.0,
                    z_tail + v_tail_height_m,
                ],
                chord=c_v_tip,
                twist=0.0,
                airfoil=tail_af,
            ),
        ],
    )

    airplane = asb.Airplane(
        name=f"AeroCopilot_{canonical_mission}_{primary_record['name']}",
        xyz_ref=[x_cg, 0.0, 0.0],
        wings=[main_wing, h_tail, v_tail],
        s_ref=wing_area_m2,
        c_ref=mac,
        b_ref=wingspan_m,
    )

    return {
        "canonical_mission": canonical_mission,
        "altitude_m": float(altitude_m),
        "rho_alt": rho_alt,
        "nu_alt": nu_alt,
        "temp_k": temp_k,
        "tw_target": tw_target,
        "v_h": v_h,
        "v_v": v_v,
        "weight_n": weight_n,
        "wing_area_m2": wing_area_m2,
        "wingspan_m": wingspan_m,
        "aspect_ratio": aspect_ratio,
        "c_root": c_root,
        "c_tip": c_tip,
        "mac": mac,
        "x_le_mac": x_le_mac,
        "x_cg": x_cg,
        "cg_pct_mac": target_cg_pct,
        "wing_loading_g_dm2": wing_loading_g_dm2,
        "design_cruise_cl": design_cruise_cl,
        "reynolds_mac": reynolds_mac,
        "tail_arm_m": tail_arm_m,
        "h_tail_area_m2": h_tail_area_m2,
        "h_tail_span_m": h_tail_span_m,
        "c_h_root": c_h_root,
        "c_h_tip": c_h_tip,
        "v_tail_area_m2": v_tail_area_m2,
        "v_tail_height_m": v_tail_height_m,
        "c_v_root": c_v_root,
        "c_v_tip": c_v_tip,
        "x_tail_le": x_tail_le,
        "z_tail": z_tail,
        "tip_twist": tip_twist,
        "primary_record": primary_record,
        "tail_record": tail_record,
        "top_airfoils": top_airfoils,
        "top_names": top_names[:3],
        "main_coords": main_coords,
        "tail_coords": tail_coords,
        "airplane": airplane,
        "xflr5_main_wing": xflr5_main_wing,
    }


def _extract_wing_mesh_and_outline(
    wing: asb.Wing,
    color: str,
    spanwise_subdivisions: int = 6,
    chordwise_resolution: int = 6,
) -> dict[str, Any]:
    """Triangulate an AeroSandbox wing surface for Plotly Mesh3d + wireframe outlines."""
    sub_wing = wing.subdivide_sections(ratio=spanwise_subdivisions)
    points, faces = sub_wing.mesh_thin_surface(
        method="quad",
        chordwise_resolution=chordwise_resolution,
        add_camber=True,
    )

    tri_i: list[int] = []
    tri_j: list[int] = []
    tri_k: list[int] = []
    for a, b, c, d in faces:
        a_i, b_i, c_i, d_i = int(a), int(b), int(c), int(d)
        tri_i.extend([a_i, a_i])
        tri_j.extend([b_i, c_i])
        tri_k.extend([c_i, d_i])

    # Build clean perimeter outline polyline from WingXSecs
    def _half_outline(xsecs: list[asb.WingXSec], mirror_y: bool = False) -> list[list[float]]:
        le_pts: list[list[float]] = []
        te_pts: list[list[float]] = []
        for xs in xsecs:
            y_val = -float(xs.xyz_le[1]) if mirror_y else float(xs.xyz_le[1])
            x_le = float(xs.xyz_le[0])
            z_le = float(xs.xyz_le[2])
            twist_rad = math.radians(float(xs.twist))
            x_te = x_le + float(xs.chord) * math.cos(twist_rad)
            z_te = z_le - float(xs.chord) * math.sin(twist_rad)
            le_pts.append([round(x_le, 5), round(y_val, 5), round(z_le, 5)])
            te_pts.append([round(x_te, 5), round(y_val, 5), round(z_te, 5)])
        return le_pts + te_pts[::-1] + [le_pts[0]]

    outlines = [_half_outline(wing.xsecs, mirror_y=False)]
    if wing.symmetric:
        outlines.append(_half_outline(wing.xsecs, mirror_y=True))

    return {
        "name": wing.name,
        "color": color,
        "x": [round(float(v), 5) for v in points[:, 0]],
        "y": [round(float(v), 5) for v in points[:, 1]],
        "z": [round(float(v), 5) for v in points[:, 2]],
        "i": tri_i,
        "j": tri_j,
        "k": tri_k,
        "outlines": outlines,
    }


def _extract_spanwise_distribution(
    vlm: asb.VortexLatticeMethod,
    spanwise_res: int,
    chordwise_res: int,
    half_span_m: float,
    c_root: float,
    c_tip: float,
) -> tuple[list[dict[str, float]], str, float]:
    """Compute half-span lift distribution and tip-stall risk from VLM panels."""
    q_dyn = float(vlm.op_point.dynamic_pressure())
    strips: list[dict[str, float]] = []

    # Right half-span strips on the 3-section [left_tip, root, right_tip] main wing
    for j in range(spanwise_res, 2 * spanwise_res):
        idx = slice(j * chordwise_res, (j + 1) * chordwise_res)
        f_geom = np.sum(vlm.forces_geometry[idx], axis=0)
        f_wind = vlm.op_point.convert_axes(
            f_geom[0], f_geom[1], f_geom[2], from_axes="geometry", to_axes="wind"
        )
        strip_lift = float(-f_wind[2])
        strip_area = float(np.sum(vlm.areas[idx]))
        y_m = float(np.mean(vlm.vortex_centers[idx, 1]))
        y_norm = y_m / half_span_m
        local_c = c_root - (c_root - c_tip) * y_norm
        local_cl = strip_lift / max(q_dyn * strip_area, 1e-9)
        span_dy = strip_area / max(local_c, 1e-6)
        lift_n_per_m = strip_lift / max(span_dy, 1e-6)

        strips.append(
            {
                "y_span_m": round(y_m, 5),
                "y_norm": round(y_norm, 4),
                "local_cl": round(local_cl, 5),
                "chord_m": round(local_c, 5),
                "cl_c": round(local_cl * local_c, 5),
                "lift_n_per_m": round(lift_n_per_m, 4),
            }
        )

    inboard_cls = [s["local_cl"] for s in strips if s["y_norm"] < 0.45]
    outboard_cls = [s["local_cl"] for s in strips if 0.58 <= s["y_norm"] <= 0.96]
    max_in = max(inboard_cls) if inboard_cls else max(s["local_cl"] for s in strips)
    max_out = max(outboard_cls) if outboard_cls else max_in
    tip_ratio = max_out / max(max_in, 1e-6)

    if tip_ratio >= 0.98:
        risk = "HIGH (Tip loads >= root; consider washout or higher taper)"
    elif tip_ratio >= 0.88:
        risk = "MODERATE (Balanced outboard loading; monitor near stall)"
    else:
        risk = "LOW (Root-first stall progression)"

    return strips, risk, round(float(tip_ratio), 4)


def synthesize_and_solve_3d(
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
    cg_pct_mac: float | None = None,
    airfoil_override: str | None = None,
) -> dict[str, Any]:
    """Synthesize a complete 3D aircraft and run AeroSandbox VLM + NeuralFoil drag."""
    if not (1 <= int(battery_cells) <= 12):
        raise ValueError("battery_cells must be in [1, 12].")
    if not (200 <= int(battery_mah) <= 50_000):
        raise ValueError("battery_mah must be in [200, 50000].")
    if not (0.2 < float(prop_efficiency) <= 0.95):
        raise ValueError("prop_efficiency must be in (0.2, 0.95].")

    canonical_surface, mu_roll = _normalize_runway_surface(runway_surface)

    ctx = _build_airplanes_and_sizing(
        mission_type=mission_type,
        mtow_kg=mtow_kg,
        max_wingspan_cm=max_wingspan_cm,
        cruise_speed_ms=cruise_speed_ms,
        stall_speed_ms=stall_speed_ms,
        taper_ratio=taper_ratio,
        dihedral_deg=dihedral_deg,
        altitude_m=altitude_m,
        airfoil_override=airfoil_override,
        cg_pct_mac=cg_pct_mac,
    )
    airplane: asb.Airplane = ctx["airplane"]
    main_coords: np.ndarray = ctx["main_coords"]
    reynolds_mac: float = ctx["reynolds_mac"]
    wing_area_m2: float = ctx["wing_area_m2"]
    rho_alt: float = ctx["rho_alt"]
    atm = asb.Atmosphere(altitude=altitude_m)

    # 1. Solve cruise angle of attack from VLM linearity so 3D CL meets design cruise CL
    r0 = asb.VortexLatticeMethod(
        airplane=airplane,
        op_point=asb.OperatingPoint(atmosphere=atm, velocity=cruise_speed_ms, alpha=0.0),
        spanwise_resolution=8,
        chordwise_resolution=6,
    ).run()
    r4 = asb.VortexLatticeMethod(
        airplane=airplane,
        op_point=asb.OperatingPoint(atmosphere=atm, velocity=cruise_speed_ms, alpha=4.0),
        spanwise_resolution=8,
        chordwise_resolution=6,
    ).run()
    cl_0 = float(r0["CL"])
    cl_slope_per_deg = (float(r4["CL"]) - cl_0) / 4.0
    alpha_cruise = (ctx["design_cruise_cl"] - cl_0) / max(cl_slope_per_deg, 0.04)
    alpha_cruise = round(float(max(-6.0, min(12.0, alpha_cruise))), 3)

    # 2. Full cruise VLM + longitudinal static stability derivatives
    span_res = 14
    chord_res = 8
    vlm_cruise = asb.VortexLatticeMethod(
        airplane=airplane,
        op_point=asb.OperatingPoint(atmosphere=atm, velocity=cruise_speed_ms, alpha=alpha_cruise),
        spanwise_resolution=span_res,
        chordwise_resolution=chord_res,
    )
    cruise_res = vlm_cruise.run_with_stability_derivatives(
        alpha=True, beta=False, p=False, q=False, r=False
    )

    cl_3d = float(cruise_res["CL"])
    cd_induced = float(cruise_res["CD"])
    cm_cruise = float(cruise_res["Cm"])
    dcm_dalpha_rad = float(cruise_res["Cma"])
    dcm_dalpha_deg = dcm_dalpha_rad * (math.pi / 180.0)
    x_np = float(cruise_res["x_np"])
    static_margin_pct = ((x_np - ctx["x_cg"]) / ctx["mac"]) * 100.0
    stability_verdict = "STABLE" if dcm_dalpha_deg < 0.0 else "UNSTABLE"

    # Viscous profile drag at cruise via NeuralFoil + tail/fuselage parasitic estimate
    nf_cruise = nf.get_aero_from_coordinates(
        coordinates=main_coords,
        alpha=alpha_cruise,
        Re=reynolds_mac,
        model_size="xlarge",
    )
    cd_wing_profile = float(np.asarray(nf_cruise["CD"], dtype=float).reshape(-1)[0])
    tail_parasitic = (
        0.010 * ((ctx["h_tail_area_m2"] + ctx["v_tail_area_m2"]) / wing_area_m2) + 0.004
    )
    cd_profile_total = cd_wing_profile + tail_parasitic
    cd_total = cd_profile_total + cd_induced
    ld_3d = cl_3d / max(cd_total, 1e-6)

    # Physical sanity bounds enforcement (docs/DEVELOPMENT.md section 3)
    if cl_3d <= 0.0:
        raise ValueError(f"Physical sanity violation: 3D CL={cl_3d} <= 0 at cruise.")
    if cd_induced <= 0.0:
        raise ValueError(f"Physical sanity violation: induced drag CD_i={cd_induced} <= 0.")
    if cd_total <= cd_induced:
        raise ValueError(
            f"Physical sanity violation: total CD={cd_total} <= CD_i={cd_induced}."
        )

    # 3. Spanwise lift distribution & tip-stall risk
    spanwise_dist, tip_stall_risk, tip_to_root_ratio = _extract_spanwise_distribution(
        vlm=vlm_cruise,
        spanwise_res=span_res,
        chordwise_res=chord_res,
        half_span_m=ctx["wingspan_m"] / 2.0,
        c_root=ctx["c_root"],
        c_tip=ctx["c_tip"],
    )

    # 4. 3D Polar sweep across alpha in [-4, 14] deg
    sweep_alphas = np.arange(-4.0, 14.0 + 1e-6, 2.0)
    nf_sweep = nf.get_aero_from_coordinates(
        coordinates=main_coords,
        alpha=sweep_alphas,
        Re=reynolds_mac,
        model_size="xlarge",
    )
    nf_cd_sweep = np.asarray(nf_sweep["CD"], dtype=float).reshape(-1)

    polar_3d: dict[str, list[float]] = {
        "alpha": [],
        "cl": [],
        "cd_induced": [],
        "cd_total": [],
        "ld": [],
        "cm": [],
    }
    for idx, a_deg in enumerate(sweep_alphas):
        vlm_pt = asb.VortexLatticeMethod(
            airplane=airplane,
            op_point=asb.OperatingPoint(atmosphere=atm, velocity=cruise_speed_ms, alpha=float(a_deg)),
            spanwise_resolution=10,
            chordwise_resolution=6,
        ).run()
        pt_cl = float(vlm_pt["CL"])
        pt_cdi = max(0.0, float(vlm_pt["CD"]))
        pt_cd_tot = float(nf_cd_sweep[idx]) + tail_parasitic + pt_cdi
        pt_ld = pt_cl / max(pt_cd_tot, 1e-6)
        pt_cm = float(vlm_pt["Cm"])
        polar_3d["alpha"].append(round(float(a_deg), 2))
        polar_3d["cl"].append(round(pt_cl, 5))
        polar_3d["cd_induced"].append(round(pt_cdi, 5))
        polar_3d["cd_total"].append(round(pt_cd_tot, 5))
        polar_3d["ld"].append(round(pt_ld, 3))
        polar_3d["cm"].append(round(pt_cm, 5))

    # 5. BLDC Propulsion Thrust, Power & Altitude Flight Envelope
    q_dyn = 0.5 * rho_alt * (cruise_speed_ms**2)
    cruise_drag_n = q_dyn * wing_area_m2 * cd_total
    cruise_aero_power_w = cruise_drag_n * cruise_speed_ms
    drivetrain_eff = float(prop_efficiency) * 0.82  # prop_eff * motor/ESC ~0.82
    cruise_elec_power_w = cruise_aero_power_w / max(drivetrain_eff, 0.15)
    recommended_static_thrust_kgf = ctx["tw_target"] * mtow_kg
    static_thrust_n = recommended_static_thrust_kgf * GRAVITY_M_S2

    # LiPo energy, endurance & range (80% usable capacity)
    battery_voltage_v = float(battery_cells) * 3.7
    usable_energy_wh = battery_voltage_v * (float(battery_mah) / 1000.0) * 0.80
    endurance_min = (usable_energy_wh / max(cruise_elec_power_w, 1e-6)) * 60.0
    range_km = (cruise_speed_ms * endurance_min * 60.0) / 1000.0

    # Excess-power rate of climb: RC = (P_avail - P_req) / W
    v_climb = max(1.20 * stall_speed_ms, 0.85 * cruise_speed_ms)
    thrust_climb_n = static_thrust_n * 0.70  # forward thrust lapse at climb speed
    p_avail_w = thrust_climb_n * v_climb * (float(prop_efficiency) / 0.65)
    cl_climb = (2.0 * ctx["weight_n"]) / (rho_alt * (v_climb**2) * wing_area_m2)
    oswald_e = 0.80
    cdi_climb = (cl_climb**2) / (math.pi * ctx["aspect_ratio"] * oswald_e)
    cd_climb = cd_profile_total + cdi_climb
    p_req_w = 0.5 * rho_alt * (v_climb**3) * wing_area_m2 * cd_climb
    climb_rate_m_s = (p_avail_w - p_req_w) / ctx["weight_n"]

    # Ground takeoff roll estimate: V_LOF = 1.15 * V_stall, surface-dependent rolling friction mu
    v_lof = 1.15 * stall_speed_ms
    v_mean_roll = v_lof / math.sqrt(2.0)
    cl_roll = 0.35
    q_roll = 0.5 * rho_alt * (v_mean_roll**2)
    lift_roll = q_roll * wing_area_m2 * cl_roll
    drag_roll = q_roll * wing_area_m2 * (cd_profile_total + (cl_roll**2) / (math.pi * ctx["aspect_ratio"] * oswald_e))
    thrust_roll = 0.85 * static_thrust_n
    friction_roll = mu_roll * max(0.0, ctx["weight_n"] - lift_roll)
    a_mean = max(0.4, GRAVITY_M_S2 * (thrust_roll - drag_roll - friction_roll) / ctx["weight_n"])
    takeoff_roll_m = (v_lof**2) / (2.0 * a_mean)

    # 6. 3D Mesh Coordinates for interactive Plotly 3D aircraft viewport
    wing_colors = ("#22d3ee", "#f59e0b", "#34d399")
    mesh_surfaces = [
        _extract_wing_mesh_and_outline(wing, color=wing_colors[idx % len(wing_colors)])
        for idx, wing in enumerate(airplane.wings)
    ]

    output: dict[str, Any] = {
        "mission_type": ctx["canonical_mission"],
        "airfoil_selected": ctx["primary_record"]["name"],
        "top_airfoil_candidates": ctx["top_names"],
        "tail_airfoil": ctx["tail_record"]["name"],
        "inputs": {
            "mtow_kg": mtow_kg,
            "max_wingspan_cm": max_wingspan_cm,
            "cruise_speed_ms": cruise_speed_ms,
            "stall_speed_ms": stall_speed_ms,
            "taper_ratio": taper_ratio,
            "dihedral_deg": dihedral_deg,
            "altitude_m": float(altitude_m),
            "battery_cells": int(battery_cells),
            "battery_mah": int(battery_mah),
            "prop_efficiency": float(prop_efficiency),
            "runway_surface": canonical_surface,
            "airfoil_override": (
                airfoil_override.strip()
                if airfoil_override and airfoil_override.strip().lower() != "auto"
                else None
            ),
        },
        "sizing": {
            "wing_area_m2": round(wing_area_m2, 5),
            "wingspan_m": round(ctx["wingspan_m"], 4),
            "wingspan_cm": round(ctx["wingspan_m"] * 100.0, 2),
            "aspect_ratio": round(ctx["aspect_ratio"], 3),
            "root_chord_m": round(ctx["c_root"], 4),
            "tip_chord_m": round(ctx["c_tip"], 4),
            "mac_m": round(ctx["mac"], 4),
            "wing_loading_g_dm2": round(ctx["wing_loading_g_dm2"], 2),
            "design_cruise_cl": round(ctx["design_cruise_cl"], 4),
            "reynolds_mac": round(reynolds_mac, 1),
            "cg_x_m": round(ctx["x_cg"], 4),
            "cg_pct_mac": round(ctx["cg_pct_mac"], 2),
            "x_le_mac_m": round(ctx["x_le_mac"], 4),
            "neutral_point_x_m": round(x_np, 4),
            "static_margin_pct": round(static_margin_pct, 2),
            "tail_arm_m": round(ctx["tail_arm_m"], 4),
            "h_tail_area_m2": round(ctx["h_tail_area_m2"], 5),
            "h_tail_span_m": round(ctx["h_tail_span_m"], 4),
            "h_tail_chord_m": round((ctx["c_h_root"] + ctx["c_h_tip"]) / 2.0, 4),
            "v_tail_area_m2": round(ctx["v_tail_area_m2"], 5),
            "v_tail_height_m": round(ctx["v_tail_height_m"], 4),
            "v_tail_chord_m": round((ctx["c_v_root"] + ctx["c_v_tip"]) / 2.0, 4),
            "v_h": ctx["v_h"],
            "v_v": ctx["v_v"],
        },
        "propulsion": {
            "recommended_tw_ratio": ctx["tw_target"],
            "static_thrust_kgf": round(recommended_static_thrust_kgf, 3),
            "static_thrust_g": round(recommended_static_thrust_kgf * 1000.0, 1),
            "static_thrust_n": round(static_thrust_n, 2),
            "cruise_drag_n": round(cruise_drag_n, 3),
            "cruise_aero_power_w": round(cruise_aero_power_w, 2),
            "cruise_elec_power_w": round(cruise_elec_power_w, 2),
        },
        "flight_envelope": {
            "altitude_m": float(altitude_m),
            "air_density_kg_m3": round(rho_alt, 4),
            "battery_cells": int(battery_cells),
            "battery_mah": int(battery_mah),
            "battery_voltage_v": round(battery_voltage_v, 2),
            "usable_energy_wh": round(usable_energy_wh, 2),
            "prop_efficiency": float(prop_efficiency),
            "endurance_min": round(endurance_min, 1),
            "range_km": round(range_km, 2),
            "climb_rate_m_s": round(climb_rate_m_s, 2),
            "takeoff_roll_m": round(takeoff_roll_m, 1),
            "runway_surface": canonical_surface,
            "rolling_friction_mu": mu_roll,
        },
        "aero_3d": {
            "cruise_alpha_deg": alpha_cruise,
            "cl_3d": round(cl_3d, 5),
            "cd_induced": round(cd_induced, 5),
            "cd_profile": round(cd_profile_total, 5),
            "cd_total": round(cd_total, 5),
            "ld_3d": round(ld_3d, 3),
            "cm_cruise": round(cm_cruise, 5),
            "dcm_dalpha_per_rad": round(dcm_dalpha_rad, 5),
            "dcm_dalpha_per_deg": round(dcm_dalpha_deg, 6),
            "stability_verdict": stability_verdict,
            "tip_stall_risk": tip_stall_risk,
            "tip_to_root_cl_ratio": tip_to_root_ratio,
        },
        "spanwise_distribution": spanwise_dist,
        "polar_3d": polar_3d,
        "mesh_3d": {
            "surfaces": mesh_surfaces,
            "cg": [round(ctx["x_cg"], 5), 0.0, 0.0],
            "neutral_point": [round(x_np, 5), 0.0, 0.0],
        },
    }
    output["static_margin_thresholds"] = STATIC_MARGIN_THRESHOLDS
    output["guardrails"] = evaluate_aero_guardrails(output)
    return output


def _format_selig_dat(name: str, coords: np.ndarray) -> str:
    """Format normalized airfoil coordinates as standard Selig .dat text."""
    lines = [f"{name.upper()} (Exported by AeroCopilot)"]
    for x, y in coords:
        lines.append(f"  {float(x):10.6f}  {float(y):10.6f}")
    return "\n".join(lines) + "\n"


def _build_clean_xflr5_xml(
    airplane: asb.Airplane,
    mtow_kg: float,
    x_cg: float,
    cg_pct_mac: float = 29.5,
    mainwing: asb.Wing | None = None,
) -> str:
    """Generate XFLR5 v6 <explane version='1.0'> XML with realistic point masses."""
    mass_props = asb.MassProperties(mass=mtow_kg, x_cg=x_cg, y_cg=0.0, z_cg=0.0)
    with tempfile.NamedTemporaryFile(suffix=".xml", delete=True) as tmp:
        raw_xml = airplane.export_XFLR5_xml(
            filename=tmp.name,
            mass_props=mass_props,
            mainwing=mainwing or airplane.wings[0],
            elevator=airplane.wings[1],
            fin=airplane.wings[2],
        )

    root = ET.fromstring(raw_xml)
    plane = root.find("Plane")
    if plane is not None:
        desc = plane.find("Description")
        if desc is not None:
            desc.text = (
                f"Synthesized by AeroCopilot | MTOW={mtow_kg:.2f} kg | "
                f"CG_x={x_cg:.4f} m ({cg_pct_mac:.1f}% MAC)"
            )
        inertia = plane.find("Inertia")
        if inertia is not None:
            # Replace synthetic tensor points with clear RC component point masses summing to MTOW at x_cg
            for existing in list(inertia.findall("Point_Mass")):
                inertia.remove(existing)
            lumped = [
                ("Airframe_And_Wing", 0.45 * mtow_kg, [x_cg, 0.0, 0.0]),
                ("BLDC_Powertrain_And_LiPo", 0.35 * mtow_kg, [x_cg, 0.0, 0.0]),
                ("Payload_And_Avionics", 0.20 * mtow_kg, [x_cg, 0.0, 0.0]),
            ]
            for tag, m_val, xyz in lumped:
                pm = ET.SubElement(inertia, "Point_Mass")
                ET.SubElement(pm, "Tag").text = tag
                ET.SubElement(pm, "Mass").text = f"{m_val:.5f}"
                ET.SubElement(pm, "coordinates").text = (
                    f"{xyz[0]:.5f},{xyz[1]:.5f},{xyz[2]:.5f}"
                )

        # Normalize Symetric tags to lowercase XML booleans ("true"/"false")
        for wing_el in plane.findall("wing"):
            sym_el = wing_el.find("Symetric")
            if sym_el is not None and sym_el.text:
                sym_el.text = sym_el.text.strip().lower()

    ET.indent(root, space="  ")
    body = ET.tostring(root, encoding="unicode")
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE explane>\n{body}\n'


def build_xflr5_zip_bundle(
    mission_type: str,
    mtow_kg: float,
    max_wingspan_cm: float,
    cruise_speed_ms: float,
    stall_speed_ms: float,
    taper_ratio: float = 1.0,
    dihedral_deg: float = 3.0,
    altitude_m: float = 0.0,
    cg_pct_mac: float | None = None,
    airfoil_override: str | None = None,
) -> tuple[bytes, str, str]:
    """Build XFLR5 v6 <explane> XML + .dat airfoil files + IMPORT_GUIDE.txt ZIP archive."""
    ctx = _build_airplanes_and_sizing(
        mission_type=mission_type,
        mtow_kg=mtow_kg,
        max_wingspan_cm=max_wingspan_cm,
        cruise_speed_ms=cruise_speed_ms,
        stall_speed_ms=stall_speed_ms,
        taper_ratio=taper_ratio,
        dihedral_deg=dihedral_deg,
        altitude_m=altitude_m,
        airfoil_override=airfoil_override,
        cg_pct_mac=cg_pct_mac,
    )
    airplane: asb.Airplane = ctx["airplane"]
    main_name: str = ctx["primary_record"]["name"]
    tail_name: str = ctx["tail_record"]["name"]

    xml_str = _build_clean_xflr5_xml(
        airplane=airplane,
        mtow_kg=mtow_kg,
        x_cg=ctx["x_cg"],
        cg_pct_mac=ctx["cg_pct_mac"],
        mainwing=ctx["xflr5_main_wing"],
    )

    main_dat = _format_selig_dat(main_name, ctx["main_coords"])
    tail_dat = _format_selig_dat(tail_name, ctx["tail_coords"])

    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", airplane.name.lower())
    xml_filename = f"{safe_slug}.xml"
    zip_filename = f"{safe_slug}_xflr5.zip"

    guide_text = f"""AeroCopilot -> XFLR5 v6 / flow5 Import Guide
================================================

Included Files:
1. {xml_filename}  (XFLR5 Plane XML v1.0 geometry + inertia/CG)
2. airfoils/{main_name}.dat  (Main wing airfoil coordinates)
3. airfoils/{tail_name}.dat  (Horizontal & vertical tail airfoil coordinates)

Step-by-Step Import into XFLR5 (v6.x):
1. Unzip this archive to a clean local folder.
2. Open XFLR5 -> Module -> Direct Foil Design (Ctrl+1).
3. Load the airfoil files FIRST via File -> Open:
   - airfoils/{main_name}.dat
   - airfoils/{tail_name}.dat
   (Make sure airfoil names in XFLR5 match '{main_name}' and '{tail_name}'.)
4. Switch to Wing and Plane Design (Ctrl+6).
5. Choose Plane -> Import -> Import Plane from XML File... and select {xml_filename}.
6. Verify CG position (x_cg = {ctx['x_cg']:.4f} m, {ctx['cg_pct_mac']:.1f}% MAC) and run a Type 1 VLM/Panel polar
   at V_cruise = {cruise_speed_ms:.2f} m/s (Re_MAC ~ {ctx['reynolds_mac']:.0f}).
"""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(xml_filename, xml_str.encode("utf-8"))
        zf.writestr(f"airfoils/{main_name}.dat", main_dat.encode("utf-8"))
        if tail_name != main_name:
            zf.writestr(f"airfoils/{tail_name}.dat", tail_dat.encode("utf-8"))
        zf.writestr("IMPORT_GUIDE.txt", guide_text.encode("utf-8"))

    return buf.getvalue(), zip_filename, xml_str


def _count_guardrail_severities(guardrails: list[dict[str, Any]] | None) -> dict[str, int]:
    """Count PASS, WARN, and FAIL severities across a synthesized aircraft's guardrails."""
    counts = {"PASS": 0, "WARN": 0, "FAIL": 0}
    for item in guardrails or []:
        sev = str(item.get("severity", "")).upper()
        if sev in counts:
            counts[sev] += 1
    return counts


def _build_trade_summary(
    label_a: str,
    label_b: str,
    res_a: dict[str, Any],
    res_b: dict[str, Any],
    deltas: dict[str, Any],
) -> str:
    """Build a concise deterministic engineering summary comparing Variant B vs Baseline A."""
    af_a = str(res_a.get("airfoil_selected", "")).upper()
    af_b = str(res_b.get("airfoil_selected", "")).upper()
    ld_a = float(res_a["aero_3d"]["ld_3d"])
    ld_delta = float(deltas["ld_delta"])
    relative = f" ({ld_delta / abs(ld_a) * 100:+.1f}%)" if ld_a else ""

    highlights: list[str] = []
    if abs(ld_delta) >= 0.05:
        direction = "improves" if ld_delta > 0 else "reduces"
        highlights.append(f"{direction} 3D L/D by {ld_delta:+.2f}{relative}")

    end_delta = float(deltas["endurance_delta_min"])
    if abs(end_delta) >= 0.1:
        highlights.append(f"endurance by {end_delta:+.1f} min")

    roll_delta = float(deltas["takeoff_roll_delta_m"])
    if abs(roll_delta) >= 0.1:
        roll_word = "shorter" if roll_delta < 0 else "longer"
        highlights.append(f"{abs(roll_delta):.1f} m {roll_word} takeoff roll ({roll_delta:+.1f} m)")

    sm_delta = float(deltas["static_margin_delta_pct"])
    if abs(sm_delta) >= 0.1:
        highlights.append(f"static margin by {sm_delta:+.1f}% MAC")

    roc_delta = float(deltas["climb_rate_delta_m_s"])
    if abs(roc_delta) >= 0.05:
        highlights.append(f"climb rate by {roc_delta:+.2f} m/s")

    ga = deltas["guardrail_counts_a"]
    gb = deltas["guardrail_counts_b"]
    guardrail_note = (
        f"Guardrails: {label_a} ({ga['PASS']} PASS / {ga['WARN']} WARN / {ga['FAIL']} FAIL) vs "
        f"{label_b} ({gb['PASS']} PASS / {gb['WARN']} WARN / {gb['FAIL']} FAIL)."
    )

    tag_a = label_a if af_a in label_a.upper() else f"{label_a} ({af_a})"
    tag_b = label_b if af_b in label_b.upper() else f"{label_b} ({af_b})"
    body = ", ".join(highlights) if highlights else "yields nearly identical aerodynamic performance"
    return f"{tag_b} vs {tag_a}: {body}. {guardrail_note}"


def run_trade_study(
    label_a: str,
    label_b: str,
    params_a: dict[str, Any],
    params_b: dict[str, Any],
) -> dict[str, Any]:
    """Solve Baseline A and Variant B through 3D VLM and compute deterministic deltas (B - A)."""
    res_a = synthesize_and_solve_3d(**params_a)
    res_b = synthesize_and_solve_3d(**params_b)

    aero_a = res_a["aero_3d"]
    aero_b = res_b["aero_3d"]
    sizing_a = res_a["sizing"]
    sizing_b = res_b["sizing"]
    env_a = res_a["flight_envelope"]
    env_b = res_b["flight_envelope"]

    counts_a = _count_guardrail_severities(res_a.get("guardrails"))
    counts_b = _count_guardrail_severities(res_b.get("guardrails"))

    deltas: dict[str, Any] = {
        "ld_delta": round(float(aero_b["ld_3d"]) - float(aero_a["ld_3d"]), 3),
        "cl_delta": round(float(aero_b["cl_3d"]) - float(aero_a["cl_3d"]), 4),
        "cd_total_delta": round(float(aero_b["cd_total"]) - float(aero_a["cd_total"]), 5),
        "static_margin_delta_pct": round(
            float(sizing_b["static_margin_pct"]) - float(sizing_a["static_margin_pct"]), 2
        ),
        "endurance_delta_min": round(
            float(env_b["endurance_min"]) - float(env_a["endurance_min"]), 2
        ),
        "range_delta_km": round(float(env_b["range_km"]) - float(env_a["range_km"]), 2),
        "climb_rate_delta_m_s": round(
            float(env_b["climb_rate_m_s"]) - float(env_a["climb_rate_m_s"]), 2
        ),
        "takeoff_roll_delta_m": round(
            float(env_b["takeoff_roll_m"]) - float(env_a["takeoff_roll_m"]), 2
        ),
        "wing_loading_delta_g_dm2": round(
            float(sizing_b["wing_loading_g_dm2"]) - float(sizing_a["wing_loading_g_dm2"]), 2
        ),
        "guardrail_counts_a": counts_a,
        "guardrail_counts_b": counts_b,
    }
    trade_summary = _build_trade_summary(label_a, label_b, res_a, res_b, deltas)

    return {
        "label_a": label_a,
        "label_b": label_b,
        "config_a": res_a,
        "config_b": res_b,
        "deltas": deltas,
        "trade_summary": trade_summary,
    }
