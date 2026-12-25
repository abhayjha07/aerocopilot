import { search, risk } from "./engine.mjs";
self.onmessage = ({ data: m }) => {
  const result = search(m, (p) => postMessage({ p: p * 0.15 }));
  const robust = [];
  let best = 0;
  const groups = Map.groupBy(result.feasible, (g) => g.span);
  let i = 0;
  for (const group of groups.values()) {
    let pick;
    for (const g of group) {
      const r = risk(m, g, 512);
      if (r.fail <= 0.05 && r.low > best) {
        best = r.low;
        pick = { ...g, low: best };
      }
    }
    if (pick) robust.push(pick);
    postMessage({ p: 0.15 + (0.85 * ++i) / groups.size });
  }
  postMessage({ ...result, robust });
};
