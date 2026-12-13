"""1-Click Engineering PDF Report Generator for AeroCopilot 3D Aircraft Designs."""

from __future__ import annotations

from datetime import datetime, timezone
import io
import math
from reportlab.graphics.shapes import Circle, Drawing, Line, String
import re
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from guardrails import evaluate_aero_guardrails

_SEVERITY_COLORS = {
    "pass": (colors.HexColor("#d1fae5"), colors.HexColor("#065f46")),
    "warn": (colors.HexColor("#fef3c7"), colors.HexColor("#92400e")),
    "fail": (colors.HexColor("#fee2e2"), colors.HexColor("#991b1b")),
}


def _slugify(val: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (val or "").strip()).strip("_")
    return cleaned or fallback


def _polar_figure(polar: dict[str, Any], width: float) -> Drawing | None:
    """Plot only the solved samples, with independent scales for CL and L/D."""
    xs = polar.get("alpha", [])
    curves = [polar.get("cl", []), polar.get("ld", [])]
    if not isinstance(xs, list) or not 2 <= len(xs) <= 10000 or any(not isinstance(y, list) or len(y) != len(xs) for y in curves):
        return None
    if not all(isinstance(v, (float, int)) and math.isfinite(v)
               for series in [xs, *curves] for v in series):
        return None

    xmin, xmax = min(xs), max(xs)
    figure = Drawing(width, 125)
    for i, ys in enumerate(curves):
        ymin, ymax = min(ys), max(ys)
        left = i * width / 2 + 40
        dx = width / 2 - 58
        ink = colors.HexColor(["#006e92", "#a84c0e"][i])
        figure.add(String(left, 108, ["3D lift coefficient", "3D lift / drag"][i],
                          fontName="Helvetica-Bold", fontSize=9, fillColor=ink))
        figure.add(String(left + dx / 2, 3, "Angle of attack (deg)", fontSize=8, textAnchor="middle"))
        for t in (0, 0.5, 1):
            y = 28 + t * 68
            figure.add(Line(left, y, left + dx, y, strokeColor=colors.lightgrey))
            figure.add(String(left - 4, y - 3, f"{min(ys) + t * (max(ys)-min(ys)):.3g}",
                              fontSize=8, textAnchor="end"))
            figure.add(String(left + t * dx, 16, f"{min(xs) + t * (max(xs)-min(xs)):g}",
                              fontSize=8, textAnchor="middle"))
        for x, y in zip(xs, ys):
            px = left + dx * (x - xmin) / (xmax - xmin or 1)
            py = 28 + 68 * (y - ymin) / (ymax - ymin or 1)
            figure.add(Circle(px, py, 2, fillColor=ink, strokeColor=None))
    return figure


def build_engineering_pdf_report(design: dict[str, Any]) -> tuple[bytes, str]:
    """Render a structured 7-section aerospace engineering PDF from a 3D synthesis payload."""
    mission_raw = str(design.get("mission_type", "cargo_lifter"))
    airfoil_raw = str(design.get("airfoil_selected", "airfoil"))
    mission_slug = _slugify(mission_raw, "aircraft")
    airfoil_slug = _slugify(airfoil_raw.upper(), "AIRFOIL")
    filename = f"AeroCopilot_{mission_slug}_{airfoil_slug}_Report.pdf"

    inputs = design.get("inputs", {})
    sizing = design.get("sizing", {})
    aero_3d = design.get("aero_3d", {})
    propulsion = design.get("propulsion", {})
    envelope = design.get("flight_envelope", {})
    top_candidates = design.get("top_airfoil_candidates") or [airfoil_raw]
    tail_airfoil = str(design.get("tail_airfoil", "naca0009"))
    guardrails = design.get("guardrails") or evaluate_aero_guardrails(design)

    timestamp_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=0.55 * inch,
        rightMargin=0.55 * inch,
        topMargin=0.50 * inch,
        bottomMargin=0.50 * inch,
        title=f"AeroCopilot Engineering Report - {mission_raw} ({airfoil_raw.upper()})",
        author="AeroCopilot Deterministic Solver",
    )

    styles = getSampleStyleSheet()
    banner_title = ParagraphStyle(
        "BannerTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=15,
        leading=19,
        textColor=colors.white,
    )
    banner_sub = ParagraphStyle(
        "BannerSub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#bae6fd"),
    )
    section_hdr = ParagraphStyle(
        "SectionHeader",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=10.5,
        leading=14,
        textColor=colors.HexColor("#0f172a"),
        spaceBefore=10,
        spaceAfter=4,
    )
    cell_label = ParagraphStyle(
        "CellLabel",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#1e293b"),
    )
    cell_body = ParagraphStyle(
        "CellBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#0f172a"),
    )
    cell_mono = ParagraphStyle(
        "CellMono",
        parent=styles["Normal"],
        fontName="Courier",
        fontSize=8.3,
        leading=11,
        textColor=colors.HexColor("#0f172a"),
    )
    footer_note = ParagraphStyle(
        "FooterNote",
        parent=styles["Normal"],
        fontName="Helvetica-Oblique",
        fontSize=7.5,
        leading=10,
        textColor=colors.HexColor("#64748b"),
    )

    usable_w = letter[0] - 1.1 * inch
    story: list[Any] = []

    # 1. Header & Mission Brief
    banner_data = [
        [
            Paragraph("AeroCopilot — Deterministic Aircraft Engineering Report", banner_title),
            Paragraph(f"Generated: {timestamp_utc}", banner_sub),
        ],
        [
            Paragraph(
                f"Mission: <b>{mission_raw.replace('_', ' ').title()}</b>  |  "
                f"Main Airfoil: <b>{airfoil_raw.upper()}</b>  |  Tail: <b>{tail_airfoil.upper()}</b>",
                banner_sub,
            ),
            Paragraph("Solvers: NeuralFoil + AeroSandbox VLM", banner_sub),
        ],
    ]
    banner_table = Table(banner_data, colWidths=[usable_w * 0.68, usable_w * 0.32])
    banner_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#0f172a")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, 0), 8),
                ("BOTTOMPADDING", (0, 1), (-1, 1), 8),
            ]
        )
    )
    story.append(banner_table)
    story.append(Spacer(1, 8))

    story.append(Paragraph("1. Mission Brief & Input Envelope", section_hdr))
    mission_rows = [
        [
            Paragraph("Mission Profile", cell_label),
            Paragraph(mission_raw, cell_mono),
            Paragraph("MTOW", cell_label),
            Paragraph(f"{float(inputs.get('mtow_kg', 0)):.2f} kg", cell_mono),
        ],
        [
            Paragraph("Max Wingspan Constraint", cell_label),
            Paragraph(f"{float(inputs.get('max_wingspan_cm', 0)):.1f} cm", cell_mono),
            Paragraph("Cruise / Stall Airspeed", cell_label),
            Paragraph(
                f"{float(inputs.get('cruise_speed_ms', 0)):.1f} / {float(inputs.get('stall_speed_ms', 0)):.1f} m/s",
                cell_mono,
            ),
        ],
        [
            Paragraph("Planform Taper Ratio (λ)", cell_label),
            Paragraph(f"{float(inputs.get('taper_ratio', 1.0)):.2f}", cell_mono),
            Paragraph("Main Wing Dihedral", cell_label),
            Paragraph(f"{float(inputs.get('dihedral_deg', 3.0)):.1f} deg", cell_mono),
        ],
    ]
    story.append(_styled_kv_table(mission_rows, usable_w))

    # 2. Wing, Tail & Mass Geometry Table
    story.append(Paragraph("2. Wing, Tail & Mass Geometry", section_hdr))
    geom_rows = [
        [
            Paragraph("Wing Area (S)", cell_label),
            Paragraph(f"{float(sizing.get('wing_area_m2', 0)):.4f} m²", cell_mono),
            Paragraph("Actual Wingspan (b)", cell_label),
            Paragraph(
                f"{float(sizing.get('wingspan_m', 0)):.3f} m ({float(sizing.get('wingspan_cm', 0)):.1f} cm)",
                cell_mono,
            ),
        ],
        [
            Paragraph("Aspect Ratio (AR)", cell_label),
            Paragraph(f"{float(sizing.get('aspect_ratio', 0)):.3f}", cell_mono),
            Paragraph("Mean Aerodynamic Chord", cell_label),
            Paragraph(f"{float(sizing.get('mac_m', 0)):.4f} m", cell_mono),
        ],
        [
            Paragraph("Root / Tip Chord", cell_label),
            Paragraph(
                f"{float(sizing.get('root_chord_m', 0)):.4f} / {float(sizing.get('tip_chord_m', 0)):.4f} m",
                cell_mono,
            ),
            Paragraph("Wing Loading", cell_label),
            Paragraph(f"{float(sizing.get('wing_loading_g_dm2', 0)):.2f} g/dm²", cell_mono),
        ],
        [
            Paragraph("Horizontal Tail (S_H / b_H)", cell_label),
            Paragraph(
                f"{float(sizing.get('h_tail_area_m2', 0)):.4f} m² / {float(sizing.get('h_tail_span_m', 0)):.3f} m (V_H={float(sizing.get('v_h', 0)):.2f})",
                cell_mono,
            ),
            Paragraph("Vertical Tail (S_V / h_V)", cell_label),
            Paragraph(
                f"{float(sizing.get('v_tail_area_m2', 0)):.4f} m² / {float(sizing.get('v_tail_height_m', 0)):.3f} m (V_V={float(sizing.get('v_v', 0)):.3f})",
                cell_mono,
            ),
        ],
        [
            Paragraph("CG Position (x_CG)", cell_label),
            Paragraph(
                f"{float(sizing.get('cg_x_m', 0)):.4f} m ({float(sizing.get('cg_pct_mac', 27.0)):.1f}% MAC)",
                cell_mono,
            ),
            Paragraph("Neutral Point (x_NP) & Arm", cell_label),
            Paragraph(
                f"{float(sizing.get('neutral_point_x_m', 0)):.4f} m · Arm {float(sizing.get('tail_arm_m', 0)):.3f} m",
                cell_mono,
            ),
        ],
    ]
    story.append(_styled_kv_table(geom_rows, usable_w))

    # 3. Airfoil Selection & 3D VLM Aerodynamic Summary
    story.append(Paragraph("3. Airfoil Selection & 3D VLM Aerodynamic Summary", section_hdr))
    candidates_str = ", ".join(str(c).upper() for c in top_candidates[:3])
    aero_rows = [
        [
            Paragraph("Selected Main Airfoil", cell_label),
            Paragraph(airfoil_raw.upper(), cell_mono),
            Paragraph("Top 3 DB Candidates", cell_label),
            Paragraph(candidates_str, cell_mono),
        ],
        [
            Paragraph("MAC Reynolds Number", cell_label),
            Paragraph(f"{float(sizing.get('reynolds_mac', 0)):,.0f}", cell_mono),
            Paragraph("Design Cruise CL / α_cruise", cell_label),
            Paragraph(
                f"{float(aero_3d.get('cl_3d', 0)):.4f} at α = {float(aero_3d.get('cruise_alpha_deg', 0)):.2f}°",
                cell_mono,
            ),
        ],
        [
            Paragraph("3D Drag (CD,i / CD,prof / Total)", cell_label),
            Paragraph(
                f"{float(aero_3d.get('cd_induced', 0)):.5f} / {float(aero_3d.get('cd_profile', 0)):.5f} / {float(aero_3d.get('cd_total', 0)):.5f}",
                cell_mono,
            ),
            Paragraph("3D Aerodynamic L/D", cell_label),
            Paragraph(f"{float(aero_3d.get('ld_3d', 0)):.2f}", cell_mono),
        ],
        [
            Paragraph("Pitching Moment & dCm/dα", cell_label),
            Paragraph(
                f"Cm={float(aero_3d.get('cm_cruise', 0)):+.4f} · dCm/dα={float(aero_3d.get('dcm_dalpha_per_deg', 0)):+.5f}/°",
                cell_mono,
            ),
            Paragraph("Static Margin & Verdict", cell_label),
            Paragraph(
                f"{float(sizing.get('static_margin_pct', 0)):.1f}% MAC — {aero_3d.get('stability_verdict', 'N/A')}",
                cell_mono,
            ),
        ],
        [
            Paragraph("Tip-Stall Risk Assessment", cell_label),
            Paragraph(str(aero_3d.get("tip_stall_risk", "N/A")), cell_body),
            Paragraph("Tip / Root Local Cl Ratio", cell_label),
            Paragraph(f"{float(aero_3d.get('tip_to_root_cl_ratio', 0)):.3f}", cell_mono),
        ],
    ]
    story.append(_styled_kv_table(aero_rows, usable_w))

    figure = _polar_figure(design.get("polar_3d") or {}, usable_w)
    if figure is not None:
        story.append(figure)

    # 4. Propulsion Sizing Summary
    story.append(Paragraph("4. BLDC Propulsion Sizing Summary", section_hdr))
    prop_rows = [
        [
            Paragraph("Target T/W Ratio", cell_label),
            Paragraph(f"{float(propulsion.get('recommended_tw_ratio', 0)):.2f} : 1", cell_mono),
            Paragraph("Recommended Static Thrust", cell_label),
            Paragraph(
                f"{float(propulsion.get('static_thrust_g', 0)):,.0f} g ({float(propulsion.get('static_thrust_kgf', 0)):.2f} kgf / {float(propulsion.get('static_thrust_n', 0)):.1f} N)",
                cell_mono,
            ),
        ],
        [
            Paragraph("Total Cruise Drag", cell_label),
            Paragraph(f"{float(propulsion.get('cruise_drag_n', 0)):.2f} N", cell_mono),
            Paragraph("Cruise Aero / Electrical Power", cell_label),
            Paragraph(
                f"{float(propulsion.get('cruise_aero_power_w', 0)):.1f} W_aero / {float(propulsion.get('cruise_elec_power_w', 0)):.1f} W_elec",
                cell_mono,
            ),
        ],
    ]
    story.append(_styled_kv_table(prop_rows, usable_w))

    # 5. Flight Envelope, ISA Altitude & LiPo Endurance
    story.append(Paragraph("5. Flight Envelope & Altitude Performance", section_hdr))
    env_rows = [
        [
            Paragraph("Operating Altitude", cell_label),
            Paragraph(f"{float(envelope.get('altitude_m', inputs.get('altitude_m', 0))):.0f} m (ISA)", cell_mono),
            Paragraph("Air Density ρ(h)", cell_label),
            Paragraph(f"{float(envelope.get('air_density_kg_m3', 1.225)):.4f} kg/m³", cell_mono),
        ],
        [
            Paragraph("LiPo Battery Pack", cell_label),
            Paragraph(
                f"{int(envelope.get('battery_cells', inputs.get('battery_cells', 4)))}S "
                f"({float(envelope.get('battery_voltage_v', 14.8)):.1f}V) · "
                f"{int(envelope.get('battery_mah', inputs.get('battery_mah', 2200)))} mAh "
                f"({float(envelope.get('usable_energy_wh', 0)):.1f} Wh usable)",
                cell_mono,
            ),
            Paragraph("Cruise Prop Efficiency", cell_label),
            Paragraph(f"{float(envelope.get('prop_efficiency', inputs.get('prop_efficiency', 0.65))) * 100:.0f}%", cell_mono),
        ],
        [
            Paragraph("Estimated Cruise Endurance", cell_label),
            Paragraph(f"{float(envelope.get('endurance_min', 0)):.1f} min", cell_mono),
            Paragraph("Estimated Cruise Range", cell_label),
            Paragraph(f"{float(envelope.get('range_km', 0)):.2f} km", cell_mono),
        ],
        [
            Paragraph("Max Climb Rate (RC)", cell_label),
            Paragraph(f"{float(envelope.get('climb_rate_m_s', 0)):.2f} m/s", cell_mono),
            Paragraph(
                f"Takeoff Ground Roll ({str(envelope.get('runway_surface', inputs.get('runway_surface', 'paved'))).replace('_', ' ').title()}, μ={float(envelope.get('rolling_friction_mu', 0.04)):.2f})",
                cell_label,
            ),
            Paragraph(f"{float(envelope.get('takeoff_roll_m', 0)):.1f} m", cell_mono),
        ],
    ]
    story.append(_styled_kv_table(env_rows, usable_w))

    # 6. Aerodynamic Guardrails Checklist
    story.append(Paragraph("6. Flight-Readiness & Aerodynamic Guardrails Checklist", section_hdr))
    gr_table_data: list[list[Any]] = [
        [
            Paragraph("Status", cell_label),
            Paragraph("Check & Category", cell_label),
            Paragraph("Measured Metric", cell_label),
            Paragraph("Engineering Assessment & Action", cell_label),
        ]
    ]
    gr_style_cmds: list[Any] = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]

    for row_idx, chk in enumerate(guardrails, start=1):
        sev = str(chk.get("severity", "pass")).lower()
        bg_c, fg_c = _SEVERITY_COLORS.get(sev, _SEVERITY_COLORS["pass"])
        sev_style = ParagraphStyle(
            f"Sev_{sev}_{row_idx}",
            parent=cell_mono,
            fontName="Courier-Bold",
            textColor=fg_c,
        )
        gr_table_data.append(
            [
                Paragraph(sev.upper(), sev_style),
                Paragraph(
                    f"<b>{chk.get('title', '')}</b><br/><font color='#475569'>{chk.get('category', '')}</font>",
                    cell_body,
                ),
                Paragraph(str(chk.get("metric", "")), cell_mono),
                Paragraph(
                    f"{chk.get('detail', '')}<br/><i>Rec: {chk.get('recommendation', '')}</i>",
                    cell_body,
                ),
            ]
        )
        gr_style_cmds.append(("BACKGROUND", (0, row_idx), (0, row_idx), bg_c))
        if row_idx % 2 == 0:
            gr_style_cmds.append(("BACKGROUND", (1, row_idx), (-1, row_idx), colors.HexColor("#f8fafc")))

    gr_table = Table(
        gr_table_data,
        colWidths=[usable_w * 0.09, usable_w * 0.25, usable_w * 0.24, usable_w * 0.42],
        repeatRows=1,
    )
    gr_table.setStyle(TableStyle(gr_style_cmds))
    story.append(gr_table)

    # 7. Model Limitations (Conceptual Design Only)
    story.append(Paragraph("7. Model Limitations (Conceptual Design Only)", section_hdr))
    limitations_rows = [
        [
            Paragraph(
                "<b>Important Scope Notice:</b> AeroCopilot is a conceptual sizing and trade-study tool — "
                "outputs are <b>not</b> certified for structural sizing, flight-critical sign-off, or airworthiness.",
                cell_body,
            )
        ],
        [
            Paragraph(
                "<b>• Inviscid Thin-Surface VLM:</b> AeroSandbox VortexLatticeMethod models lifting-surface circulation "
                "under inviscid, incompressible potential flow; fuselage parasitic/interference drag, wing-body junctions, "
                "landing gear, and 3D boundary-layer flow separation are omitted.",
                cell_body,
            )
        ],
        [
            Paragraph(
                "<b>• 2D Polar Stall &amp; Profile Drag Approximation:</b> Stall onset (Cl_max) and viscous profile drag "
                "are approximated from 2D NeuralFoil polars at MAC Reynolds number and do not resolve 3D spanwise stall "
                "progression, tip vortex rollup stalling, or compressibility/Mach effects.",
                cell_body,
            )
        ],
        [
            Paragraph(
                "<b>• 1st-Order Performance &amp; Propulsion:</b> Takeoff ground roll uses constant rolling lift (CL = 0.35), "
                "constant friction coefficient (mu), and 0.85x static thrust; excess-power climb rate and LiPo endurance/range "
                "assume constant drivetrain efficiency and 80% usable capacity without dynamic battery voltage sag.",
                cell_body,
            )
        ],
    ]
    limitations_box = Table(limitations_rows, colWidths=[usable_w])
    limitations_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
                ("BACKGROUND", (0, 1), (-1, -1), colors.HexColor("#f8fafc")),
                ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#94a3b8")),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.HexColor("#cbd5e1")),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(limitations_box)
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "All aerodynamic coefficients, stability derivatives, and sizing numbers in this report were computed "
            "deterministically by NeuralFoil, AeroSandbox VortexLatticeMethod, and 1st-order flight-mechanics models "
            "for conceptual design trade studies only.",
            footer_note,
        )
    )

    doc.build(story)
    return buf.getvalue(), filename


def _styled_kv_table(rows: list[list[Any]], usable_w: float) -> Table:
    col_widths = [usable_w * 0.22, usable_w * 0.28, usable_w * 0.22, usable_w * 0.28]
    tbl = Table(rows, colWidths=col_widths)
    cmds: list[Any] = [
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
        ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f1f5f9")),
    ]
    tbl.setStyle(TableStyle(cmds))
    return tbl
