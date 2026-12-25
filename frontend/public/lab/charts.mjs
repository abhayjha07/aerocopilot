export function graph(series, xlabel, ylabel, click) {
  const pts = series.flatMap((s) => s[1]);
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  const xmin = Math.min(...xs),
    xmax = Math.max(...xs),
    ymin = Math.min(...ys),
    ymax = Math.max(...ys);
  const X = (x) => 60 + (450 * (x - xmin)) / (xmax - xmin || 1);
  const Y = (y) => 195 - (150 * (y - ymin)) / (ymax - ymin || 1);
  const num = (x) => +x.toPrecision(3);
  let html =
    '<svg viewBox="0 0 550 244" tabindex="0" class="inspect" role="img" aria-label="' +
    ylabel +
    " by " +
    xlabel +
    '"><g fill="#36546b" font-size="16"><text x="60" y="21">' +
    ylabel +
    '</text><text x="60" y="225">' +
    num(xmin) +
    '</text><text x="260" y="225">' +
    xlabel +
    '</text><text x="480" y="225">' +
    num(xmax) +
    "</text>";
  for (let i = 0; i <= 3; i++) {
    const y = ymin + ((ymax - ymin) * i) / 3;
    html +=
      '<text x="2" y="' +
      Y(y) +
      '">' +
      num(y) +
      '</text><path stroke="#dae6ec" d="M60 ' +
      Y(y) +
      'h450"/>';
  }
  for (const [color, points, r, line] of series) {
    if (line)
      html +=
        '<polyline fill="none" stroke="' +
        color +
        '" stroke-width="3" points="' +
        points.map(([x, y]) => X(x) + "," + Y(y)).join(" ") +
        '"/>';
    html += points
      .map(
        ([x, y]) =>
          '<circle data-x="' +
          x +
          '" data-y="' +
          y +
          '" fill="' +
          color +
          '" cx="' +
          X(x) +
          '" cy="' +
          Y(y) +
          '" r="' +
          r +
          '"/>',
      )
      .join("");
  }
  if (click) click({ X });
  return (
    '<div class="chart">' +
    html +
    '</g><g class="probe" visibility="hidden" pointer-events="none"><path stroke="#755996" stroke-dasharray="4 4"/><circle r="6" stroke="white" stroke-width="2"/></g></svg><button class="enlarge" aria-label="Enlarge ' +
    ylabel +
    '">⤢</button><output></output></div>'
  );
}

const cache = new WeakMap();
function inspect(svg, e) {
  let data = cache.get(svg);
  if (!data) {
    data = {
      index: -1,
      points: [...svg.querySelectorAll("[data-x]")].map((node) => ({
        node,
        x: +node.getAttribute("cx"),
        y: +node.getAttribute("cy"),
      })),
    };
    cache.set(svg, data);
  }
  const { points } = data;
  if (e.type === "keydown") {
    if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
    e.preventDefault();
    data.index = Math.max(
      0,
      Math.min(
        points.length - 1,
        data.index + (e.key === "ArrowRight" ? 1 : -1),
      ),
    );
  } else {
    const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    );
    let best = Infinity;
    points.forEach(({ x, y }, i) => {
      const d = (x - pos.x) ** 2 + (y - pos.y) ** 2;
      if (d < best) {
        best = d;
        data.index = i;
      }
    });
  }
  const { node, x, y } = points[data.index];
  const probe = svg.querySelector(".probe");
  probe.setAttribute("visibility", "visible");
  probe.firstChild.setAttribute("d", "M60 " + y + "H510 M" + x + " 45V195");
  const marker = probe.lastChild;
  marker.setAttribute("cx", x);
  marker.setAttribute("cy", y);
  marker.setAttribute("fill", node.getAttribute("fill"));
  const [vertical, horizontal] = svg.getAttribute("aria-label").split(" by ");
  const fmt = (n) => Number(Number(n).toPrecision(5));
  const output = svg.parentNode.querySelector("output");
  output.textContent =
    horizontal +
    " " +
    fmt(node.dataset.x) +
    " · " +
    vertical +
    " " +
    fmt(node.dataset.y);
  output.style.borderLeftColor = node.getAttribute("fill");
}
for (const type of ["pointermove", "keydown", "pointerdown"])
  document.addEventListener(type, (e) => {
    const svg = e.target.closest("svg.inspect");
    if (svg) inspect(svg, e);
  });
const dialog = document.createElement("dialog");
dialog.className = "expanded";
document.body.append(dialog);
document.addEventListener("click", (e) => {
  if (!e.target.matches(".enlarge")) return;
  e.stopPropagation();
  const clone = e.target.parentNode.cloneNode(true);
  clone.querySelector(".enlarge").remove();
  const close = document.createElement("button");
  close.textContent = "Close";
  close.onclick = () => dialog.close();
  const zoom = document.createElement("button");
  zoom.textContent = "Zoom 2×";
  const viewport = document.createElement("div");
  viewport.className = "plot-scroll";
  viewport.append(clone);
  zoom.onclick = () => {
    const enlarged = clone.classList.toggle("magnified");
    zoom.textContent = enlarged ? "Fit chart" : "Zoom 2×";
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
  };
  dialog.replaceChildren(close, zoom, viewport);
  dialog.showModal();
});
