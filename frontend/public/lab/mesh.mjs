// Ruled, closed NACA 0012 loft. Body and tail are illustrative.
export function mesh(g) {
  const faces = [];
  function loft(rings, color) {
    const tri = (a, b, c) => faces.push({ points: [a, b, c], color });
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1],
        b = rings[i];
      a.forEach((p, j) => {
        const k = (j + 1) % a.length;
        tri(p, a[k], b[k]);
        tri(p, b[k], b[j]);
      });
    }
    const a = rings[0],
      b = rings.at(-1);
    for (let i = 1; i < a.length - 1; i++) {
      tri(a[0], a[i + 1], a[i]);
      tri(b[0], b[i], b[i + 1]);
    }
  }
  const s = g.span,
    root = (2 * g.area) / s / (1 + g.taper);
  function foil(x, y, z, c, vertical = false) {
    return Array.from({ length: 32 }, (_, i) => {
      const t = (i * Math.PI) / 16,
        u = (1 - Math.cos(t)) / 2;
      const h =
        0.6 *
        c *
        Math.sign(Math.sin(t)) *
        (0.2969 * Math.sqrt(u) -
          0.126 * u -
          0.3516 * u * u +
          0.2843 * u ** 3 -
          0.1036 * u ** 4);
      return vertical ? [x - h, y + c * u, z] : [x, y + c * u, z + h];
    });
  }
  for (const side of [-1, 1]) {
    const ring = (t) =>
      foil(
        (side * s * t) / 2,
        root * (1 - g.taper) * t * 0.25,
        s * t * 0.032,
        root * (1 - t * (1 - g.taper)),
      );
    for (const [a, b, color] of [
      [0, 0.86, 0],
      [0.86, 0.92, 1],
      [0.92, 1, 2],
    ])
      loft(side === 1 ? [ring(a), ring(b)] : [ring(b), ring(a)], color);
  }
  loft(
    [
      foil(-0.17 * s, 0.51 * s, 0, 0.065 * s),
      foil(0, 0.48 * s, 0, 0.1 * s),
      foil(0.17 * s, 0.51 * s, 0, 0.065 * s),
    ],
    0,
  );
  loft(
    [
      foil(0, 0.46 * s, 0, 0.125 * s, true),
      foil(0, 0.53 * s, 0.115 * s, 0.05 * s, true),
    ],
    1,
  );
  loft(
    [
      [-0.15, 0.003],
      [-0.115, 0.032],
      [0.03, 0.04],
      [0.18, 0.026],
      [0.58, 0.008],
    ].map(([y, r]) =>
      Array.from({ length: 16 }, (_, i) => [
        s * r * Math.sin((i * Math.PI) / 8),
        s * y,
        s * r * Math.cos((i * Math.PI) / 8),
      ]),
    ),
    2,
  );
  return faces;
}
export function stl(g) {
  return (
    "solid concept_mm\n" +
    mesh(g)
      .map(
        (f) =>
          "facet normal 0 0 0\nouter loop\n" +
          f.points
            .map((p) => "vertex " + p.map((x) => x * 1000).join(" "))
            .join("\n") +
          "\nendloop\nendfacet",
      )
      .join("\n") +
    "\nendsolid concept_mm"
  );
}
export function render(svg, g, yaw, pitch) {
  const project = ([x, y, z]) => {
    const d = x * Math.sin(yaw) + y * Math.cos(yaw);
    return [
      320 + (510 * (x * Math.cos(yaw) - y * Math.sin(yaw))) / g.span,
      200 - (510 * (d * Math.sin(pitch) + z * Math.cos(pitch))) / g.span,
      d * Math.cos(pitch) - z * Math.sin(pitch),
    ];
  };
  const faces = mesh(g).map((f) => ({ ...f, points: f.points.map(project) }));
  const depth = (f) => f.points.reduce((sum, p) => sum + p[2], 0);
  svg.innerHTML = faces
    .sort((a, b) => depth(b) - depth(a))
    .map(({ points, color }) => {
      const [a, b, c] = points;
      const shade = Math.min(
        1,
        Math.abs(
          (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ) / 120,
      );
      const fill = [
        "hsl(202 34% " + (52 + 24 * shade) + "%)",
        "#ff7243",
        "#244760",
      ][color];
      return (
        '<polygon fill="' +
        fill +
        '" stroke="' +
        fill +
        '" stroke-width=".6" points="' +
        points.map((p) => p.slice(0, 2).join(",")).join(" ") +
        '"/>'
      );
    })
    .join("");
}
