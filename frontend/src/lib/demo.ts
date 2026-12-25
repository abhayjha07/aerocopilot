import type { Synthesize3DInput, Aircraft3DData } from "./types";
export const demo = process.env.NEXT_PUBLIC_PAGES === "true";
export const base = demo ? "/aerocopilot" : "";
export async function sample<T>(name: string): Promise<T> {
  if (!/^[a-z0-9-]+$/i.test(name))
    throw Error("Choose a section from the demo catalogue.");
  const res = await fetch(base + "/samples/" + name.toLowerCase() + ".json");
  if (!res.ok)
    throw Error(
      "Sample unavailable. Choose a section from the demo catalogue.",
    );
  return res.json();
}
export async function mission(params: Synthesize3DInput) {
  const presets = await sample<Synthesize3DInput[]>("missions");
  const i = presets.findIndex((p) =>
    Object.entries(p).every(
      ([k, v]) => params[k as keyof Synthesize3DInput] === v,
    ),
  );
  if (i < 0 || params.airfoil_override || params.cg_pct_mac != null)
    throw Error(
      "Choose Reset preset to view the saved VLM solution. Custom solves require the local backend.",
    );
  return sample<Aircraft3DData>("wing" + i);
}
// Mirrors backend/aero_solver.py calculate_wing_sizing for the static site.
export function sizeWing({
  mtow_kg: m,
  wingspan_cm: b,
  chord_cm: c,
  cruise_speed_ms: v,
}: {
  mtow_kg: number;
  wingspan_cm: number;
  chord_cm: number;
  cruise_speed_ms: number;
}) {
  if (![m, b, c, v].every((x) => Number.isFinite(x) && x > 0))
    throw Error("Use positive wing dimensions, mass and speed.");
  const area = (b * c) / 10000;
  const thrust = (t: number) => ({
    tw_ratio: t,
    thrust_kgf: m * t,
    thrust_g: m * t * 1000,
    thrust_n: m * t * 9.80665,
  });
  return {
    wing_area_m2: area,
    aspect_ratio: b / c,
    wing_loading_g_dm2: (m * 10) / area,
    reynolds_number: (v * c) / 100 / 1.48e-5,
    stall_speed_ms: Math.sqrt((2 * m * 9.80665) / (1.225 * area * 1.2)),
    recommended_thrust: { trainer_cargo: thrust(0.6), aerobatic: thrust(1.1) },
    assumptions: {
      air_density_kg_m3: 1.225,
      kinematic_viscosity_m2_s: 1.48e-5,
      cl_max: 1.2,
      gravity_m_s2: 9.80665,
    },
  };
}
