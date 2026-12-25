// Thin airfoil Fourier expansion for a four-digit mean line.
export function section(camber, position, angle) {
  const a = (angle * Math.PI) / 180;
  let a0 = a,
    a1 = 0,
    a2 = 0;
  const points = [];
  for (let i = 0; i < 160; i++) {
    const t = (Math.PI * (i + 0.5)) / 160,
      x = (1 - Math.cos(t)) / 2;
    const k = camber / (x < position ? position : 1 - position) ** 2;
    const slope = 2 * k * (position - x);
    a0 -= slope / 160;
    a1 += (2 * slope * Math.cos(t)) / 160;
    a2 += (2 * slope * Math.cos(2 * t)) / 160;
    points.push([
      x,
      k * ((x < position ? position : 1 - position) ** 2 - (x - position) ** 2),
      t,
    ]);
  }
  return {
    cl: Math.PI * (2 * a0 + a1),
    cm: (Math.PI * (a2 - a1)) / 4,
    pressure: points
      .slice(12)
      .map(([x, , t]) => [
        x,
        4 * (a0 / Math.tan(t / 2) + a1 * Math.sin(t) + a2 * Math.sin(2 * t)),
      ]),
    points,
  };
}
export function inverse(target, position, angle) {
  const base = section(0, position, angle).cl;
  return Math.max(
    0,
    Math.min(
      0.09,
      ((target - base) * 0.01) / (section(0.01, position, angle).cl - base),
    ),
  );
}
