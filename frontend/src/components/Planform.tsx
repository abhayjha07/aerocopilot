// Match the sizing equations in aircraft_3d_solver._build_airplanes_and_sizing.
// This is an untwisted reference planform, not a VLM solution.
const targetAR: Record<string, number> = {
  cargo_lifter: 8.5,
  endurance_glider: 13.5,
  trainer: 7.5,
  aerobatic: 6,
  sae_aero_regular: 9,
  fpv_mapping_uav: 11,
  stol_utility: 7.2,
};
export function Planform({
  mission,
  values,
}: {
  mission: string;
  values: string[];
}) {
  const [mass, limit, stall, taper, height, cruise, dihedral] =
    values.map(Number);
  if (
    !values.every((v) => v.trim() && Number.isFinite(Number(v))) ||
    !targetAR[mission] ||
    mass <= 0 ||
    limit <= 20 ||
    stall <= 1 ||
    cruise <= stall ||
    taper < 0.25 ||
    taper > 1 ||
    height < 0 ||
    height > 10000 ||
    dihedral < -5 ||
    dihedral > 15
  )
    return (
      <div role="alert">
        Check mission limits. Cruise speed must exceed stall speed.
      </div>
    );
  const temp = 288.15 - 0.0065 * height,
    rho =
      (101325 * (temp / 288.15) ** (9.80665 / (287.058 * 0.0065))) /
      (287.058 * temp);
  const area = (2 * mass * 9.80665) / (rho * stall ** 2 * 1.2),
    span = Math.min(limit / 100, Math.sqrt(targetAR[mission] * area));
  const root = (2 * area) / span / (1 + taper),
    tip = root * taper,
    k = Math.min(320 / span, 85 / root),
    x = (span * k) / 2,
    y = 60 - root * k * 0.25,
    dy = x * Math.tan((dihedral * Math.PI) / 180);
  return (
    <div className="draft">
      <svg
        viewBox="-175 0 350 180"
        aria-label="Draft reference wing planform and front view"
        stroke="#66e6ff"
        fill="#33caff36"
      >
        <polygon
          points={[
            [0, y],
            [x, 60 - tip * k * 0.25],
            [x, 60 + tip * k * 0.75],
            [0, y + root * k],
            [-x, 60 + tip * k * 0.75],
            [-x, 60 - tip * k * 0.25],
          ]
            .map((p) => p.join(","))
            .join(" ")}
        />
        <path d="M-170 60H170 M0 10V167" strokeDasharray="4 4" opacity=".6" />
        <polyline
          fill="none"
          points={[-x, 150 - dy, 0, 150, x, 150 - dy].join(" ")}
          strokeWidth="2"
        />
      </svg>
      <div>
        <strong>Wing preview · before twist</strong>
        <p>
          Span {(100 * span).toFixed(1)} cm · Area {area.toFixed(3)} m²
        </p>
        <p>
          Root {(root * 100).toFixed(1)} cm · Tip {(tip * 100).toFixed(1)} cm
        </p>
        <p>
          AR {(span ** 2 / area).toFixed(2)} · Dihedral {dihedral}°
        </p>
      </div>
    </div>
  );
}
