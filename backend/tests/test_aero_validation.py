"""Pytest physics, aerodynamics, and API validation suite for AeroCopilot."""

from __future__ import annotations

import math
import os
from pathlib import Path
import sys
from typing import Any

from fastapi.testclient import TestClient
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.chdir(BACKEND_DIR)

from aero_solver import compute_isa_atmosphere, run_polar_analysis  # noqa: E402
from aircraft_3d_solver import synthesize_and_solve_3d  # noqa: E402
from guardrails import STATIC_MARGIN_THRESHOLDS, evaluate_aero_guardrails  # noqa: E402
from main import app  # noqa: E402


CLIENT = TestClient(app)

MISSION_PRESET_PAYLOADS: list[dict[str, Any]] = [
    {
        "mission_type": "cargo_lifter",
        "mtow_kg": 3.0,
        "max_wingspan_cm": 200.0,
        "cruise_speed_ms": 14.0,
        "stall_speed_ms": 8.5,
        "taper_ratio": 1.0,
        "dihedral_deg": 3.0,
    },
    {
        "mission_type": "endurance_glider",
        "mtow_kg": 1.8,
        "max_wingspan_cm": 240.0,
        "cruise_speed_ms": 11.5,
        "stall_speed_ms": 6.5,
        "taper_ratio": 0.65,
        "dihedral_deg": 5.0,
    },
    {
        "mission_type": "trainer",
        "mtow_kg": 1.6,
        "max_wingspan_cm": 150.0,
        "cruise_speed_ms": 13.0,
        "stall_speed_ms": 7.5,
        "taper_ratio": 1.0,
        "dihedral_deg": 4.0,
    },
    {
        "mission_type": "aerobatic",
        "mtow_kg": 2.0,
        "max_wingspan_cm": 140.0,
        "cruise_speed_ms": 20.0,
        "stall_speed_ms": 10.0,
        "taper_ratio": 0.55,
        "dihedral_deg": 0.0,
    },
    {
        "mission_type": "sae_aero_regular",
        "mtow_kg": 5.0,
        "max_wingspan_cm": 305.0,
        "cruise_speed_ms": 14.0,
        "stall_speed_ms": 8.0,
        "taper_ratio": 0.85,
        "dihedral_deg": 3.0,
    },
    {
        "mission_type": "fpv_mapping_uav",
        "mtow_kg": 2.2,
        "max_wingspan_cm": 180.0,
        "cruise_speed_ms": 16.0,
        "stall_speed_ms": 9.0,
        "taper_ratio": 0.75,
        "dihedral_deg": 3.0,
    },
    {
        "mission_type": "stol_utility",
        "mtow_kg": 2.5,
        "max_wingspan_cm": 175.0,
        "cruise_speed_ms": 12.0,
        "stall_speed_ms": 6.0,
        "taper_ratio": 0.95,
        "dihedral_deg": 3.5,
    },
]


def _assert_no_nonfinite(value: Any, path: str = "root") -> None:
    """Recursively verify that every numeric scalar in JSON payloads is finite."""
    if isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        assert math.isfinite(value), f"Non-finite value {value!r} at {path}"
        return
    if isinstance(value, list):
        for idx, item in enumerate(value):
            _assert_no_nonfinite(item, f"{path}[{idx}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            _assert_no_nonfinite(item, f"{path}.{key}")


def _cl_at_alpha(polar: dict[str, Any], target_alpha: float) -> float:
    for alpha, cl in zip(polar["alpha"], polar["cl"]):
        if abs(float(alpha) - target_alpha) < 1e-4:
            return float(cl)
    raise AssertionError(f"Alpha {target_alpha} not present in polar sweep.")


def test_naca0012_zero_lift_at_zero_alpha() -> None:
    """Symmetric NACA 0012 airfoil must produce near-zero lift at alpha=0 deg."""
    polar = run_polar_analysis("naca0012", reynolds=250_000.0, alpha_min=-2.0, alpha_max=8.0, step=1.0)
    cl_zero = _cl_at_alpha(polar, 0.0)
    assert abs(cl_zero) < 0.02


def test_naca0012_monotonic_cl_curve() -> None:
    """NACA 0012 Cl must increase strictly over 0 < 2 < 4 < 6 deg in attached regime."""
    polar = run_polar_analysis("naca0012", reynolds=250_000.0, alpha_min=-2.0, alpha_max=8.0, step=1.0)
    cls = [_cl_at_alpha(polar, a) for a in (0.0, 2.0, 4.0, 6.0)]
    assert cls[0] < cls[1] < cls[2] < cls[3]


def test_isa_atmosphere_density() -> None:
    """ISA density must equal ~1.225 kg/m^3 at sea level and decrease monotonically with altitude."""
    rho_0, _, temp_0 = compute_isa_atmosphere(0.0)
    rho_1000, _, temp_1000 = compute_isa_atmosphere(1000.0)
    assert rho_0 == pytest.approx(1.225, abs=1e-3)
    assert temp_0 == pytest.approx(288.15, abs=1e-2)
    assert rho_1000 < rho_0
    assert rho_1000 == pytest.approx(1.1116, abs=5e-3)
    assert temp_1000 < temp_0


def test_static_margin_decreases_as_cg_moves_aft() -> None:
    """Moving CG aft must decrease Static Margin both at fixed airframe NP and across synthesis."""
    fwd = synthesize_and_solve_3d(
        "cargo_lifter", 3.0, 200.0, 14.0, 8.5, 1.0, 3.0, cg_pct_mac=25.0
    )
    aft = synthesize_and_solve_3d(
        "cargo_lifter", 3.0, 200.0, 14.0, 8.5, 1.0, 3.0, cg_pct_mac=33.0
    )
    sz_fwd = fwd["sizing"]
    sz_aft = aft["sizing"]

    # Tail arm l_t is anchored to CG during sizing, so NP shifts slightly (~1mm) while CG shifts +22mm
    assert sz_aft["cg_x_m"] > sz_fwd["cg_x_m"]
    assert abs(sz_aft["neutral_point_x_m"] - sz_fwd["neutral_point_x_m"]) < 0.005
    assert sz_aft["static_margin_pct"] < sz_fwd["static_margin_pct"]
    assert (sz_fwd["static_margin_pct"] - sz_aft["static_margin_pct"]) > 7.0

    # Fixed-airframe CG shift invariance: exact (NP - x_cg) / MAC relationship
    mac = sz_fwd["mac_m"]
    x_cg_fixed_aft = sz_fwd["x_le_mac_m"] + 0.33 * mac
    sm_fixed_aft = ((sz_fwd["neutral_point_x_m"] - x_cg_fixed_aft) / mac) * 100.0
    assert sm_fixed_aft < sz_fwd["static_margin_pct"]
    assert (sz_fwd["static_margin_pct"] - sm_fixed_aft) == pytest.approx(8.0, abs=0.05)

    # Canonical threshold check consistency with guardrails.py
    def _sm_severity(sm_pct: float) -> str:
        checks = evaluate_aero_guardrails(
            {
                **fwd,
                "sizing": {**fwd["sizing"], "static_margin_pct": sm_pct},
                "aero_3d": {
                    **fwd["aero_3d"],
                    "dcm_dalpha_per_deg": -0.02 if sm_pct >= 0 else 0.01,
                },
            }
        )
        return next(c for c in checks if c["id"] == "longitudinal_static_margin")["severity"]

    assert _sm_severity(STATIC_MARGIN_THRESHOLDS["unstable_max_pct"] - 0.5) == "fail"
    assert _sm_severity(STATIC_MARGIN_THRESHOLDS["unstable_max_pct"] + 1.0) == "warn"
    assert (
        _sm_severity(
            (STATIC_MARGIN_THRESHOLDS["sensitive_max_pct"] + STATIC_MARGIN_THRESHOLDS["nominal_max_pct"]) / 2.0
        )
        == "pass"
    )
    assert _sm_severity(STATIC_MARGIN_THRESHOLDS["nominal_max_pct"] + 2.0) == "warn"


def test_takeoff_roll_increases_with_runway_friction() -> None:
    """Takeoff ground roll must increase monotonically: paved < short_grass < long_grass."""
    paved = synthesize_and_solve_3d(
        "cargo_lifter", 3.0, 200.0, 14.0, 8.5, 1.0, 3.0, runway_surface="paved"
    )
    short_grass = synthesize_and_solve_3d(
        "cargo_lifter", 3.0, 200.0, 14.0, 8.5, 1.0, 3.0, runway_surface="short_grass"
    )
    long_grass = synthesize_and_solve_3d(
        "cargo_lifter", 3.0, 200.0, 14.0, 8.5, 1.0, 3.0, runway_surface="long_grass"
    )

    env_p = paved["flight_envelope"]
    env_s = short_grass["flight_envelope"]
    env_l = long_grass["flight_envelope"]

    assert env_p["rolling_friction_mu"] == pytest.approx(0.04, abs=1e-6)
    assert env_s["rolling_friction_mu"] == pytest.approx(0.10, abs=1e-6)
    assert env_l["rolling_friction_mu"] == pytest.approx(0.20, abs=1e-6)
    assert env_p["takeoff_roll_m"] < env_s["takeoff_roll_m"] < env_l["takeoff_roll_m"]


def test_invalid_airfoil_override_returns_404() -> None:
    """Unknown airfoil_override must return HTTP 404 from /api/design/synthesize-3d."""
    payload = {
        **MISSION_PRESET_PAYLOADS[0],
        "airfoil_override": "nonexistent_airfoil_xyz_999",
    }
    resp = CLIENT.post("/api/design/synthesize-3d", json=payload)
    assert resp.status_code == 404


@pytest.mark.parametrize("preset_payload", MISSION_PRESET_PAYLOADS, ids=[p["mission_type"] for p in MISSION_PRESET_PAYLOADS])
def test_all_seven_mission_presets_api_valid(preset_payload: dict[str, Any]) -> None:
    """All 7 presets must return HTTP 200, finite values, realistic CG (25-33%), SM (8-15%), and canonical thresholds."""
    resp = CLIENT.post("/api/design/synthesize-3d", json=preset_payload)
    assert resp.status_code == 200, f"Preset {preset_payload['mission_type']} failed: {resp.text}"
    data = resp.json()
    _assert_no_nonfinite(data)

    sizing = data["sizing"]
    aero = data["aero_3d"]
    assert 25.0 <= sizing["cg_pct_mac"] <= 33.0
    assert 8.0 <= sizing["static_margin_pct"] <= 15.0
    assert aero["cl_3d"] > 0.0
    assert aero["cd_induced"] > 0.0
    assert aero["dcm_dalpha_per_deg"] < 0.0
    assert data["static_margin_thresholds"] == STATIC_MARGIN_THRESHOLDS


def test_nearest_zero_lift_includes_interpolated_crossings() -> None:
    import numpy as np
    from aero_solver import _compute_zero_lift_alpha
    assert _compute_zero_lift_alpha(np.array([-4., -1., 1.]), np.array([0., -1., 1.])) == 0.


@pytest.mark.parametrize("invalid", [math.inf, math.nan, -math.inf])
def test_finite_inputs(invalid: float) -> None:
    from aero_solver import calculate_wing_sizing
    with pytest.raises(ValueError):
        calculate_wing_sizing(invalid, 200, 26, 14)
    with pytest.raises(ValueError):
        run_polar_analysis("unused", invalid)


def test_oversized_sweep_rejected_before_lookup() -> None:
    with pytest.raises(ValueError, match="samples"):
        run_polar_analysis("unused", 250000, step=0.0001)


def test_invalid_drag_not_reported_as_zero_efficiency(monkeypatch: pytest.MonkeyPatch) -> None:
    import aero_solver as solver
    monkeypatch.setattr(solver, "load_airfoil_record", lambda _: {"name": "fixture", "coordinates": []})
    monkeypatch.setattr(solver.nf, "get_aero_from_coordinates",
                        lambda **kwargs: {"CL": [1, 2], "CD": [0, 1], "CM": [0, 0]})
    with pytest.raises(ValueError, match="coefficients"):
        run_polar_analysis("fixture", 250000, 0, 1, 1)


def test_report_plots_only_paired_solver_samples() -> None:
    from report_generator import _polar_figure
    from reportlab.graphics.shapes import Circle
    polar = {"alpha": [-2, 0, 2], "cl": [-0.1, 0.2, 0.4], "ld": [-2, 4, 5]}
    chart = _polar_figure(polar, 480)
    assert chart and sum(isinstance(v, Circle) for v in chart.contents) == 6
    assert _polar_figure({**polar, "ld": [1]}, 480) is None
