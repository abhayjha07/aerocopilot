import test from "node:test";
import assert from "node:assert/strict";
import { wing } from "./engine.mjs";
test("rectangular wing converges and unloads at the tip", () => {
  const w = wing(8, 1);
  assert.ok(w.e > 0.9 && w.e < 1 && w.slope > 4 && w.slope < 5.1);
  assert.equal(w.load.at(-1), 0);
  assert.ok(Math.abs(w.slope - wing(8, 1, 20).slope) < 0.001);
  assert.ok(wing(12, 1).slope > w.slope);
});
import { defaults, search } from "./engine.mjs";
test("Pareto designs are feasible and undominated", () => {
  const { front, feasible, rejected } = search(defaults);
  assert.ok(front.length > 1);
  assert.equal(feasible.length + rejected.stall + rejected.cruise, 4896);
  for (const g of front) {
    assert.ok(g.margin >= 0 && g.span <= defaults.span);
    assert.ok(!feasible.some((h) => h.span <= g.span && h.minutes > g.minutes));
  }
  assert.equal(search({ ...defaults, mass: 20 }).front.length, 0);
});
import { beam, risk } from "./engine.mjs";
test("repeatable risk and bounded cantilever reaction", () => {
  const g = search(defaults).front.at(-1);
  const r = risk(defaults, g);
  assert.deepEqual(r, risk(defaults, g));
  assert.ok(r.low < g.minutes && r.high > g.minutes);
  const b = beam(defaults, g);
  assert.ok(
    b.moment > 0 &&
      b.moment < (defaults.mass * 9.81 * g.span) / 4 &&
      b.deflection > 0,
  );
});
import { section, inverse } from "./section.mjs";
test("thin airfoil symmetry and inverse round trip", () => {
  assert.equal(section(0, 0.4, 0).cl, 0);
  assert.ok(Math.abs(section(inverse(0.6, 0.4, 2), 0.4, 2).cl - 0.6) < 1e-9);
});
