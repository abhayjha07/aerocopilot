"""Deterministic aerodynamic sanity guardrails for 2D polars and 3D aircraft designs."""

from __future__ import annotations

from typing import Any, Literal

GuardrailSeverity = Literal["pass", "warn", "fail"]

STATIC_MARGIN_THRESHOLDS: dict[str, Any] = {
    "unstable_max_pct": 5.0,
    "sensitive_max_pct": 8.0,
    "nominal_max_pct": 20.0,
    "bands": [
        {
            "id": "unstable",
            "label": "UNSTABLE (<5%)",
            "min_pct": None,
            "max_pct": 5.0,
            "severity": "fail",
        },
        {
            "id": "sensitive",
            "label": "SENSITIVE (5-8%)",
            "min_pct": 5.0,
            "max_pct": 8.0,
            "severity": "warn",
        },
        {
            "id": "nominal",
            "label": "NOMINAL (8-20%)",
            "min_pct": 8.0,
            "max_pct": 20.0,
            "severity": "pass",
        },
        {
            "id": "nose_heavy",
            "label": "NOSE-HEAVY (>20%)",
            "min_pct": 20.0,
            "max_pct": None,
            "severity": "warn",
        },
    ],
}

_MISSION_WING_LOADING_BOUNDS: dict[str, tuple[float, float, float, float]] = {
    # (min_ok, max_nominal, max_warn, min_fail_low)
    "endurance_glider": (15.0, 50.0, 65.0, 10.0),
    "fpv_mapping_uav": (22.0, 68.0, 88.0, 14.0),
    "trainer": (25.0, 65.0, 85.0, 15.0),
    "stol_utility": (25.0, 70.0, 90.0, 15.0),
    "cargo_lifter": (30.0, 85.0, 105.0, 20.0),
    "sae_aero_regular": (32.0, 95.0, 120.0, 20.0),
    "aerobatic": (30.0, 90.0, 115.0, 20.0),
}

_MISSION_TW_MINIMUMS: dict[str, tuple[float, float]] = {
    # (nominal_min, fail_floor)
    "endurance_glider": (0.35, 0.25),
    "fpv_mapping_uav": (0.45, 0.32),
    "trainer": (0.55, 0.45),
    "stol_utility": (0.65, 0.50),
    "cargo_lifter": (0.55, 0.45),
    "sae_aero_regular": (0.55, 0.45),
    "aerobatic": (1.00, 0.85),
}


def _make_check(
    *,
    check_id: str,
    severity: GuardrailSeverity,
    category: str,
    title: str,
    metric: str,
    detail: str,
    recommendation: str,
) -> dict[str, str]:
    return {
        "id": check_id,
        "severity": severity,
        "category": category,
        "title": title,
        "metric": metric,
        "detail": detail,
        "recommendation": recommendation,
    }


def check_reynolds_regime(reynolds: float) -> dict[str, str]:
    """Evaluate boundary-layer laminar separation sensitivity for a chord Reynolds number."""
    re_val = float(reynolds)
    metric = f"Re = {re_val:,.0f}"
    if re_val < 35_000.0:
        return _make_check(
            check_id="reynolds_laminar_separation",
            severity="fail",
            category="Boundary Layer",
            title="Critical Low-Reynolds Separation Risk",
            metric=metric,
            detail=(
                "Chord Reynolds number below 35,000 causes severe laminar separation bubbles, "
                "abrupt stall, and large drag spikes on standard airfoils."
            ),
            recommendation=(
                "Increase wing chord or cruise airspeed, switch to ultra-thin/low-Re sections (<6% thickness), "
                "or apply a leading-edge boundary-layer trip strip at 5-10% chord."
            ),
        )
    if re_val < 60_000.0:
        return _make_check(
            check_id="reynolds_laminar_separation",
            severity="warn",
            category="Boundary Layer",
            title="Low-Reynolds Boundary-Layer Transition Risk",
            metric=metric,
            detail=(
                "Reynolds number between 35,000 and 60,000 sits in the transition regime where "
                "laminar separation bubbles degrade L/D and pitch linearity."
            ),
            recommendation=(
                "Add ZigZag turbulator tape around 10-15% chord on upper surface or increase chord "
                "slightly to push Re above 60,000."
            ),
        )
    return _make_check(
        check_id="reynolds_laminar_separation",
        severity="pass",
        category="Boundary Layer",
        title="Healthy Boundary-Layer Reynolds Regime",
        metric=metric,
        detail="Chord Reynolds number exceeds the 60,000 laminar separation risk threshold.",
        recommendation="No turbulator required; verify surface finish cleanly at hinge lines.",
    )


def _check_static_margin(static_margin_pct: float, dcm_dalpha_deg: float) -> dict[str, str]:
    sm = float(static_margin_pct)
    unstable_max = float(STATIC_MARGIN_THRESHOLDS["unstable_max_pct"])
    sensitive_max = float(STATIC_MARGIN_THRESHOLDS["sensitive_max_pct"])
    nominal_max = float(STATIC_MARGIN_THRESHOLDS["nominal_max_pct"])
    metric = f"SM = {sm:.1f}% MAC (dCm/dα = {dcm_dalpha_deg:+.4f}/°)"

    if sm < unstable_max or dcm_dalpha_deg >= 0.0:
        return _make_check(
            check_id="longitudinal_static_margin",
            severity="fail",
            category="Longitudinal Stability",
            title="Longitudinal Static Margin Unstable / Marginal",
            metric=metric,
            detail=(
                f"Static margin below {unstable_max:.0f}% MAC (or non-negative dCm/dα) makes the aircraft "
                "pitch-unstable or divergently sensitive to gusts."
            ),
            recommendation=(
                "Shift battery/payload CG forward ahead of the Neutral Point or increase "
                "horizontal stabilizer area (S_H) / tail moment arm."
            ),
        )
    if sm < sensitive_max:
        return _make_check(
            check_id="longitudinal_static_margin",
            severity="warn",
            category="Longitudinal Stability",
            title="Pitch-Sensitive Static Margin",
            metric=metric,
            detail=(
                f"Static margin in {unstable_max:.0f}%-{sensitive_max:.0f}% MAC gives crisp aerobatic response "
                "but reduced pitch damping for payload or autonomous flight."
            ),
            recommendation=(
                "Move CG 2%-4% MAC forward for cargo/trainer missions unless agile pitch response is intended."
            ),
        )
    if sm > nominal_max:
        return _make_check(
            check_id="longitudinal_static_margin",
            severity="warn",
            category="Longitudinal Stability",
            title="Overly Nose-Heavy / Trim Drag Penalty",
            metric=metric,
            detail=(
                f"Static margin above {nominal_max:.0f}% MAC requires excess negative elevator trim, raising trim drag "
                "and reducing flare authority on landing."
            ),
            recommendation=(
                "Shift CG aft toward 28%-32% MAC (targeting 8%-15% static margin) or reduce H-tail volume."
            ),
        )
    return _make_check(
        check_id="longitudinal_static_margin",
        severity="pass",
        category="Longitudinal Stability",
        title="Nominal Longitudinal Static Stability",
        metric=metric,
        detail=(
            f"Static margin lies cleanly inside the nominal {sensitive_max:.0f}%-{nominal_max:.0f}% MAC band "
            "with restoring pitch stiffness (dCm/dα < 0)."
        ),
        recommendation="Verify final battery/payload placement holds the target CG % MAC.",
    )


def _check_tip_stall(tip_to_root_cl_ratio: float, taper_ratio: float) -> dict[str, str]:
    ratio = float(tip_to_root_cl_ratio)
    lam = float(taper_ratio)
    metric = f"Tip/Root Cl = {ratio:.2f} (λ = {lam:.2f})"
    if ratio >= 1.10 or (lam < 0.45 and ratio >= 0.98):
        return _make_check(
            check_id="tip_stall_progression",
            severity="fail",
            category="Stall Progression",
            title="Severe Tip-Stall Risk",
            metric=metric,
            detail=(
                "Outboard sections operate at higher local Cl than the wing root, risking "
                "abrupt wing-drop and loss of aileron roll authority near stall."
            ),
            recommendation=(
                "Add -2.5° to -3.5° geometric washout (tip twist), increase taper ratio λ >= 0.55, "
                "or adopt a gentler-stalling tip airfoil."
            ),
        )
    if ratio >= 0.95 or lam < 0.50:
        return _make_check(
            check_id="tip_stall_progression",
            severity="warn",
            category="Stall Progression",
            title="Elevated Outboard Loading / Tip-Stall Caution",
            metric=metric,
            detail=(
                "Tip local Cl approaches root Cl under taper, narrowing margin before outboard separation."
            ),
            recommendation=(
                "Incorporate -1.5° to -2.0° washout twist at the wingtips or raise taper ratio toward 0.65."
            ),
        )
    return _make_check(
        check_id="tip_stall_progression",
        severity="pass",
        category="Stall Progression",
        title="Root-First Stall Progression",
        metric=metric,
        detail="Wing root reaches peak Cl ahead of the wingtips, preserving roll control near stall.",
        recommendation="Planform taper and spanwise Cl distribution require no additional washout.",
    )


def _check_wing_loading_and_cruise_margin(
    *,
    mission_type: str,
    wing_loading_g_dm2: float,
    cruise_cl: float,
    cruise_speed_ms: float,
    stall_speed_ms: float,
) -> dict[str, str]:
    wl = float(wing_loading_g_dm2)
    cl_c = float(cruise_cl)
    v_ratio = float(cruise_speed_ms) / max(float(stall_speed_ms), 1e-6)
    min_ok, max_nom, max_warn, min_fail = _MISSION_WING_LOADING_BOUNDS.get(
        mission_type, (25.0, 75.0, 95.0, 15.0)
    )
    metric = f"WL = {wl:.1f} g/dm² · CL = {cl_c:.2f} · V/Vs = {v_ratio:.2f}x"

    if wl > max_warn or wl < min_fail or v_ratio < 1.20 or cl_c > 1.05:
        return _make_check(
            check_id="wing_loading_cruise_margin",
            severity="fail",
            category="Flight Envelope",
            title="Wing Loading / Cruise Stall Margin Out of Bounds",
            metric=metric,
            detail=(
                f"Wing loading ({wl:.1f} g/dm²) or cruise CL ({cl_c:.2f}, V_cruise/V_stall={v_ratio:.2f}x) "
                "leaves unsafe stall margin or exceeds structural/landing limits."
            ),
            recommendation=(
                "Increase wing area (larger span or chord) or increase cruise airspeed relative to stall speed "
                "so V_cruise >= 1.35 * V_stall and CL_cruise <= 0.85."
            ),
        )
    if wl > max_nom or wl < min_ok or v_ratio < 1.35 or cl_c > 0.85 or cl_c < 0.08:
        return _make_check(
            check_id="wing_loading_cruise_margin",
            severity="warn",
            category="Flight Envelope",
            title="Tight Wing Loading or Cruise Lift Margin",
            metric=metric,
            detail=(
                f"Metric sits outside the nominal {mission_type} target ({min_ok:.0f}-{max_nom:.0f} g/dm², "
                "V_cruise >= 1.35x V_stall, CL 0.15-0.80)."
            ),
            recommendation=(
                "Tune wing area or target cruise airspeed to center cruise CL cleanly below stall onset."
            ),
        )
    return _make_check(
        check_id="wing_loading_cruise_margin",
        severity="pass",
        category="Flight Envelope",
        title="Nominal Wing Loading & Stall Margin",
        metric=metric,
        detail=(
            f"Wing loading matches {mission_type} envelope ({min_ok:.0f}-{max_nom:.0f} g/dm²) "
            "with healthy cruise speed separation above stall."
        ),
        recommendation="Cruise operating point preserves safe turn/gust lift reserve.",
    )


def _check_propulsion_tw(
    *,
    mission_type: str,
    tw_ratio: float,
    static_thrust_n: float,
    cruise_drag_n: float,
) -> dict[str, str]:
    tw = float(tw_ratio)
    drag = max(float(cruise_drag_n), 1e-6)
    excess_ratio = float(static_thrust_n) / drag
    nom_min, fail_floor = _MISSION_TW_MINIMUMS.get(mission_type, (0.50, 0.35))
    metric = f"T/W = {tw:.2f}:1 · T_stat/D_cruise = {excess_ratio:.1f}x"

    if tw < fail_floor or excess_ratio < 1.35:
        return _make_check(
            check_id="propulsion_tw_sanity",
            severity="fail",
            category="Propulsion Sizing",
            title="Insufficient Thrust-to-Weight / Excess Thrust",
            metric=metric,
            detail=(
                "Installed static thrust provides inadequate climb margin or barely overcomes cruise drag."
            ),
            recommendation=(
                "Select a higher-KV motor / larger propeller pitch-diameter combo or higher cell count LiPo."
            ),
        )
    if tw < nom_min or excess_ratio < 1.8:
        return _make_check(
            check_id="propulsion_tw_sanity",
            severity="warn",
            category="Propulsion Sizing",
            title="Conservative Climb Thrust Reserve",
            metric=metric,
            detail=(
                f"T/W ({tw:.2f}:1) sits slightly below the typical {mission_type} target ({nom_min:.2f}:1)."
            ),
            recommendation="Verify static bench thrust with chosen prop before maiden flight.",
        )
    return _make_check(
        check_id="propulsion_tw_sanity",
        severity="pass",
        category="Propulsion Sizing",
        title="Healthy Propulsion Thrust Margin",
        metric=metric,
        detail=(
            f"Static thrust satisfies {mission_type} climb target with {excess_ratio:.1f}x cruise-drag reserve."
        ),
        recommendation="Size ESC for ~25% current headroom above peak static watt draw.",
    )


def evaluate_aero_guardrails(design: dict[str, Any]) -> list[dict[str, str]]:
    """Run all deterministic aerospace sanity guardrails on a 3D synthesized aircraft."""
    mission_type = str(design.get("mission_type", "cargo_lifter")).strip().lower()
    inputs = design.get("inputs", {})
    sizing = design.get("sizing", {})
    aero_3d = design.get("aero_3d", {})
    propulsion = design.get("propulsion", {})

    reynolds_mac = float(sizing.get("reynolds_mac", design.get("reynolds_mac", 200_000.0)))
    static_margin_pct = float(sizing.get("static_margin_pct", design.get("static_margin_pct", 15.0)))
    dcm_deg = float(aero_3d.get("dcm_dalpha_per_deg", design.get("dcm_dalpha_per_deg", -0.015)))
    tip_ratio = float(aero_3d.get("tip_to_root_cl_ratio", design.get("tip_to_root_cl_ratio", 0.75)))
    taper_ratio = float(inputs.get("taper_ratio", design.get("taper_ratio", 1.0)))
    wing_loading = float(sizing.get("wing_loading_g_dm2", design.get("wing_loading_g_dm2", 50.0)))
    cruise_cl = float(
        aero_3d.get("cl_3d", sizing.get("design_cruise_cl", design.get("design_cruise_cl", 0.5)))
    )
    cruise_ms = float(inputs.get("cruise_speed_ms", design.get("cruise_speed_ms", 14.0)))
    stall_ms = float(inputs.get("stall_speed_ms", design.get("stall_speed_ms", 8.5)))
    tw_ratio = float(propulsion.get("recommended_tw_ratio", design.get("recommended_tw_ratio", 0.6)))
    thrust_n = float(propulsion.get("static_thrust_n", design.get("static_thrust_n", 15.0)))
    drag_n = float(propulsion.get("cruise_drag_n", design.get("cruise_drag_n", 4.0)))

    return [
        check_reynolds_regime(reynolds_mac),
        _check_static_margin(static_margin_pct, dcm_deg),
        _check_tip_stall(tip_ratio, taper_ratio),
        _check_wing_loading_and_cruise_margin(
            mission_type=mission_type,
            wing_loading_g_dm2=wing_loading,
            cruise_cl=cruise_cl,
            cruise_speed_ms=cruise_ms,
            stall_speed_ms=stall_ms,
        ),
        _check_propulsion_tw(
            mission_type=mission_type,
            tw_ratio=tw_ratio,
            static_thrust_n=thrust_n,
            cruise_drag_n=drag_n,
        ),
    ]


def evaluate_polar_guardrails(
    polar: dict[str, Any],
    max_thickness: float | None = None,
    max_camber: float | None = None,
) -> list[dict[str, str]]:
    """Run deterministic Reynolds, stall, and efficiency guardrails on a 2D airfoil polar."""
    reynolds = float(polar.get("reynolds", 250_000.0))
    summary = polar.get("summary", {})
    stall_alpha = float(summary.get("stall_alpha", 12.0))
    max_cl = float(summary.get("max_cl", 1.2))
    max_ld = float(summary.get("max_ld", 40.0))

    checks: list[dict[str, str]] = [check_reynolds_regime(reynolds)]

    # Stall behavior check
    if stall_alpha < 8.0:
        checks.append(
            _make_check(
                check_id="polar_stall_margin",
                severity="warn",
                category="Stall Behavior",
                title="Early Angle-of-Attack Stall Onset",
                metric=f"α_stall = {stall_alpha:.1f}° · Cl_max = {max_cl:.2f}",
                detail="Section stalls below 8° angle of attack, shrinking pitch-gust tolerance.",
                recommendation=(
                    "Consider thicker leading-edge radius airfoils or limit max wing incidence/elevator throw."
                ),
            )
        )
    else:
        checks.append(
            _make_check(
                check_id="polar_stall_margin",
                severity="pass",
                category="Stall Behavior",
                title="Healthy Stall Angle & Max Lift",
                metric=f"α_stall = {stall_alpha:.1f}° · Cl_max = {max_cl:.2f}",
                detail="Airfoil sustains usable lift cleanly past 8° angle of attack.",
                recommendation="Keep cruise trim angle well below α_stall for turn-pulling safety.",
            )
        )

    # Aerodynamic L/D efficiency & thickness/camber sanity
    thick_note = (
        f" · t/c={max_thickness * 100.0:.1f}%"
        if max_thickness is not None
        else ""
    )
    camber_note = (
        f" · camber={max_camber * 100.0:.1f}%"
        if max_camber is not None
        else ""
    )
    if max_ld < 25.0:
        checks.append(
            _make_check(
                check_id="polar_ld_efficiency",
                severity="warn",
                category="Airfoil Efficiency",
                title="Low Profile L/D Efficiency",
                metric=f"Max L/D = {max_ld:.1f}{thick_note}{camber_note}",
                detail="High section drag relative to lift at this Reynolds number limits glide/endurance.",
                recommendation="Test higher Reynolds numbers or lower-drag cambered airfoils (e.g. AG25/MH32/SD7037).",
            )
        )
    else:
        checks.append(
            _make_check(
                check_id="polar_ld_efficiency",
                severity="pass",
                category="Airfoil Efficiency",
                title="Strong 2D Lift-to-Drag Efficiency",
                metric=f"Max L/D = {max_ld:.1f}{thick_note}{camber_note}",
                detail="Airfoil exhibits efficient attached-flow L/D at the evaluated Reynolds number.",
                recommendation="Target wing cruise CL near the best-L/D angle of attack for endurance.",
            )
        )

    return checks
