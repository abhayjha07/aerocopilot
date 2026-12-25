import { mesh } from "./mesh.mjs";

// Orthographic software rasterizer. The display and STL share the same triangles.
// Retain the nearest depth at each pixel so crossing surfaces occlude correctly.
let last, faces, image, depth;
export function render(canvas, g, yaw, pitch, wire, dimension) {
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas;
  if (last !== g) {
    faces = mesh(g);
    last = g;
  }
  image ??= ctx.createImageData(w, h);
  depth ??= new Float32Array(w * h);
  depth.fill(Infinity);
  image.data.fill(0);
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw),
    sp = Math.sin(pitch),
    cp = Math.cos(pitch);
  function project([x, y, z]) {
    const d = x * sy + y * cy;
    const scale = (w * 0.79) / g.span;
    return [
      w / 2 + scale * (x * cy - y * sy),
      h * 0.58 - scale * (d * sp + z * cp),
      scale * (d * cp - z * sp),
    ];
  }
  for (const face of faces) {
    const [a, b, c] = face.points.map(project);
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    if (Math.abs(nz) < 0.001) continue;
    const light = Math.max(
      0,
      ((0.28 * nx + 0.61 * ny + 0.74 * nz) * Math.sign(nz)) /
        Math.hypot(nx, ny, nz),
    );
    const palette = [
      [255, 244, 219],
      [255, 98, 51],
      [69, 65, 104],
    ][face.color];
    const [r, green, blue] = palette.map(
      (v, i) =>
        v * (0.58 + 0.45 * light) +
        [0, 2, 22][i] * (1 - light) +
        Math.pow(light, 20) * 35,
    );
    const left = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const right = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const top = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const bottom = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const altitudes = wire
      ? [
          Math.abs(nz) / Math.hypot(vx, vy),
          Math.abs(nz) / Math.hypot(ux, uy),
          Math.abs(nz) / Math.hypot(ux - vx, uy - vy),
        ]
      : null;
    for (let y = top; y <= bottom; y++) {
      let u = ((left - a[0]) * vy - (y - a[1]) * vx) / nz;
      let v = ((y - a[1]) * ux - (left - a[0]) * uy) / nz;
      for (let x = left; x <= right; x++, u += vy / nz, v -= uy / nz) {
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a[2] + u * uz + v * vz,
          k = y * w + x;
        if (z >= depth[k]) continue;
        depth[k] = z;
        const edge =
          altitudes &&
          Math.min(
            u * altitudes[0],
            v * altitudes[1],
            (1 - u - v) * altitudes[2],
          ) < 0.7;
        image.data[4 * k] = edge ? 103 : r;
        image.data[4 * k + 1] = edge ? 68 : green;
        image.data[4 * k + 2] = edge ? 148 : blue;
        image.data[4 * k + 3] = 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  if (dimension) {
    const [a, b] = [-1, 1].map((side) =>
      project([(side * g.span) / 2, 0, 0.032 * g.span]),
    );
    ctx.strokeStyle = "#30243e";
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 7]);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [x, y] of [a, b]) {
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#ffd29b";
      ctx.fill();
      ctx.stroke();
    }
    const x = (a[0] + b[0]) / 2,
      y = (a[1] + b[1]) / 2;
    ctx.fillStyle = "#322340";
    ctx.fillRect(x - 105, y - 29, 210, 58);
    ctx.fillStyle = "#fff8eb";
    ctx.font = "600 30px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(g.span.toFixed(3) + " m", x, y + 10);
  }
}
