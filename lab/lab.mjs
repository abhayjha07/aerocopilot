import { defaults, risk, beam } from "./engine.mjs";
import { stl } from "./mesh.mjs";
import { render } from "./viewer.mjs";
const $ = (id) => document.getElementById(id);
const fmt = (x, n = 1) => x.toFixed(n);
const fields = {
  mass: ["Mass · kg", 0.5, 20],
  span: ["Span cap · m", 1, 4],
  stall: ["Stall cap · m/s", 5, 18],
  energy: ["Energy · Wh", 10, 500],
  altitude: ["Altitude · m", 0, 4000],
};
let m,
  run,
  g,
  worker,
  yaw = 0.58,
  pitch = 0.62,
  front;
const mode = () => $("mode").selectedIndex;
const form = $("brief");
for (const [key, [label, min, max]] of Object.entries(fields)) {
  form.insertAdjacentHTML(
    "beforeend",
    "<label>" +
      label +
      '<input name="' +
      key +
      '" type="number" min="' +
      min +
      '" max="' +
      max +
      '" required step="any" value="' +
      defaults[key] +
      '"></label>',
  );
}
form.insertAdjacentHTML(
  "beforeend",
  "<button>Explore 4,896 designs →</button>",
);
let previous;
function markStale() {
  $("stale").hidden = !g;
  $("summary").hidden = true;
  for (const id of ["save", "export", "csv", "json", "pin", "ask"])
    $(id).disabled = true;
}
function solve(revision) {
  worker?.terminate();
  const draft = Object.fromEntries(
    [...new FormData(form)].map(([k, v]) => [k, +v]),
  );
  markStale();
  $("status").textContent = "Running seeded simulations…";
  $("pending").hidden = !!g;
  document.querySelector("progress").value = 0;
  worker = new Worker("./worker.mjs", { type: "module" });
  worker.onerror = () => {
    $("pending").hidden = true;
    $("status").textContent =
      "Simulation interrupted. Reload in a current browser.";
  };
  worker.onmessage = ({ data }) => {
    if (data.p) {
      document.querySelector("progress").value = data.p;
      return;
    }
    $("pending").hidden = true;

    $("status").textContent =
      data.feasible.length +
      " feasible. Rejected by stall cap: " +
      data.rejected.stall +
      ". By cruise margin: " +
      data.rejected.cruise +
      ".";
    if (!data.front.length) {
      $("status").textContent += " Increase span or reduce gross mass.";
      return;
    }
    previous = g;
    m = draft;
    run = data;
    $("stale").hidden = true;
    for (const id of ["export", "csv", "json", "pin", "ask"])
      $(id).disabled = false;
    $("results").hidden = $("details").hidden = $("save").disabled = false;
    $("mode").options[1].disabled = !run.robust.length;
    $("mode").selectedIndex = run.robust.length
      ? (revision?.mode ?? mode())
      : 0;
    const options = mode() ? run.robust : run.front;
    const matched = revision?.wing
      ? options.findIndex((h) =>
          ["span", "ar", "speed", "taper"].every(
            (k) => h[k] === revision.wing[k],
          ),
        )
      : revision?.index;
    choose(matched >= 0 ? matched : undefined);
    if (matched === -1)
      $("status").textContent +=
        " Selected wing unavailable. Showing best endurance.";
  };
  worker.postMessage(draft);
}
form.onsubmit = (e) => {
  e.preventDefault();
  solve();
};
form.oninput = () => {
  $("history").selectedIndex = 0;
  $("pending").hidden = true;
  $("status").textContent = "Inputs changed. Run again to update results.";
  worker?.terminate();
  markStale();
};
function choose(index) {
  front = mode() ? run.robust : run.front;
  $("pick").max = front.length - 1;
  $("pick").value = index ?? front.length - 1;
  update();
}
$("mode").onchange = () => choose();
$("pick").oninput = update;
import { graph } from "./charts.mjs";
function bindFrontier({ X }) {
  $("plot").onclick = (e) => {
    if (!e.target.closest("svg")) return;
    const svg = $("plot").querySelector("svg");
    const target = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    ).x;
    const dist = front.map((h) => Math.abs(X(h.span) - target));
    $("pick").value = dist.indexOf(Math.min(...dist));
    update();
  };
}
let animation,
  wire = false,
  dimension = false;
function draw() {
  if (g) render($("plane"), g, yaw, pitch, wire, dimension);
}
$("plane").onpointerdown = (e) => {
  cancelAnimationFrame(animation);
  $("plane").setPointerCapture(e.pointerId);
};
$("plane").onpointermove = (e) => {
  if ($("plane").hasPointerCapture(e.pointerId)) {
    yaw += e.movementX * 0.01;
    pitch = Math.min(1.57, Math.max(0.1, pitch + e.movementY * 0.01));
    draw();
  }
};
$("plane").onkeydown = (e) => {
  if (e.key.startsWith("Arrow")) {
    cancelAnimationFrame(animation);
    e.preventDefault();
    yaw += e.key === "ArrowLeft" ? -0.15 : e.key === "ArrowRight" ? 0.15 : 0;
    pitch = Math.min(
      1.57,
      Math.max(
        0.1,
        pitch +
          (e.key === "ArrowUp" ? 0.15 : e.key === "ArrowDown" ? -0.15 : 0),
      ),
    );
    draw();
  }
};
function camera(target, tilt) {
  cancelAnimationFrame(animation);
  const start = performance.now(),
    from = yaw,
    angle = pitch;
  const delta = Math.atan2(Math.sin(target - from), Math.cos(target - from));
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 380;
  function step(now) {
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    const blend = t * t * (3 - 2 * t);
    yaw = from + delta * blend;
    pitch = angle + (tilt - angle) * blend;
    draw();
    if (t < 1) animation = requestAnimationFrame(step);
  }
  step(start);
}
$("home").onclick = () => camera(0.58, 0.62);
$("side").onclick = () => camera(Math.PI / 2, 0);
$("view").onclick = () => camera(0, Math.PI / 2);
$("dimension").onclick = () => {
  dimension = !dimension;
  $("dimension").setAttribute("aria-pressed", String(dimension));
  if (dimension) camera(0, Math.PI / 2);
  else draw();
};
$("wire").onclick = () => {
  wire = !wire;
  $("wire").setAttribute("aria-pressed", String(wire));
  draw();
};
const signed = (x) => (x > 0 ? "+" : "") + fmt(x, 2);
let pinned;
function update() {
  g = front[+$("pick").value];
  compare();
  const r = risk(m, g),
    b = beam(m, g);
  $("title").textContent =
    fmt(g.span, 2) + " m wing · AR " + g.ar + " · taper " + g.taper;
  draw();
  $("summary").hidden = !$("stale").hidden;
  $("summary").textContent =
    fmt(g.span, 2) +
    " m  ·  " +
    (mode() ? "P05 " : "Nominal ") +
    fmt(mode() ? r.low : g.minutes) +
    " min  ·  " +
    fmt(r.fail * 100) +
    "% missed";
  $("verdict").className = r.fail > 0.05 ? "warn" : "pass";
  $("verdict").textContent =
    (r.fail > 0.05 ? "Above 5% limit" : "Within 5% limit") +
    " · " +
    fmt(r.fail * 100) +
    "% missed a speed constraint (" +
    Math.round(r.fail * 512) +
    "/512)";
  $("basis").textContent =
    "Nominal cruise: " +
    fmt(m.energy * 0.8, 2) +
    " usable Wh ÷ " +
    fmt(g.power, 2) +
    " W × 60 = " +
    fmt(g.minutes) +
    " min. P05 endurance: " +
    fmt(r.low) +
    " min across 512 trials, including failed trials. Cruise must reach 1.3 × stall speed. Assumed maximum lift coefficient 1.35. Estimates only.";
  $("stats").innerHTML = [
    [
      fmt(mode() ? r.low : g.minutes) + " min",
      mode() ? "P05 endurance" : "Nominal endurance",
    ],
    [
      fmt(mode() ? g.minutes : r.low) + " min",
      mode() ? "Nominal endurance" : "P05 endurance",
    ],
    [fmt(g.range) + " km", "Still air"],
    [fmt(g.stall) + " m/s", "Stall estimate"],
  ]
    .map(([v, k]) => "<div><b>" + v + "</b>" + k + "</div>")
    .join("");
  if (previous)
    $("stats").insertAdjacentHTML(
      "beforeend",
      '<span class="change">Since last run · nominal ' +
        signed(g.minutes - previous.minutes) +
        " min · stall " +
        signed(g.stall - previous.stall) +
        " m/s</span>",
    );
  $("pick").setAttribute("aria-valuetext", $("title").textContent);
  const point = (h) => [h.span, mode() ? h.low : h.minutes];
  $("plot").innerHTML = graph(
    [
      ["#b1cbd6", mode() ? [] : run.feasible.map(point), 2],
      ["#007f80", front.map(point), 4, true],
      ["#ed5b29", [point(g)], 8],
    ],
    "Span (m)",
    mode() ? "P05 minutes" : "Nominal minutes",
    bindFrontier,
  );
  $("explain").textContent =
    "Select a point on the teal frontier. " +
    (mode()
      ? "At most 5% of samples miss the stall or cruise margin."
      : "Grey points are feasible alternatives. Orange marks your selection.") +
    (!run.robust.length ? " No design passed the robust filter." : "");
  $("details").innerHTML =
    "<article><small>STRESS TEST / 512 RUNS</small><h2>" +
    fmt(r.low) +
    "–" +
    fmt(r.high) +
    " min</h2>5th to 95th percentile<p>" +
    fmt(100 * r.fail) +
    '% missed a speed constraint. Endurance includes failed samples.</p><meter low="0.05" high="0.051" optimum="0" max="1" value="' +
    r.fail +
    '"></meter><h3>Endurance sensitivity</h3>' +
    r.sensitivity
      .map(([k, d]) => {
        const names = {
          energy: "Energy",
          eff: "Efficiency",
          mass: "Mass",
          drag: "Drag",
          lift: "Lift",
          area: "Area",
          altitude: "Altitude",
        };
        const percent =
          (100 * Math.abs(d)) / (Math.abs(r.sensitivity[0][1]) || 1);
        return (
          '<div class="effect">' +
          names[k] +
          '<i><span style="width:' +
          percent +
          "%;background:" +
          (d > 0 ? "#128573" : "#d95a52") +
          '"></span></i><span>' +
          (d > 0 ? "+" : "") +
          fmt(d) +
          " min</span></div>"
        );
      })
      .join("") +
    "<p>Mean change between the upper and lower halves of each input range. Independent uniform variation, seed 711.</p><details><summary>Input ranges</summary><p>Mass ±8%, altitude ±250 m, energy ±12%, area ±2%, drag ±15%, efficiency ±8%, maximum lift coefficient ±10%.</p></details></article>" +
    "<article><small>WING / 1 G</small><h2>Span loading</h2>" +
    graph(
      [["#087f80", g.load.map((v, i) => [i * 2.5, v]), 1, true]],
      "Semi-span %",
      "Relative lift",
    ) +
    "Root moment · " +
    fmt(b.moment) +
    " N m<br>Root stress · " +
    fmt(b.stress) +
    " MPa<br>Tip deflection · " +
    fmt(b.deflection) +
    " mm<p>Ideal cantilever with 12/10 mm tube, E = 70 GPa. No safety assessment.</p></article>" +
    "<article><small>CRUISE / " +
    g.speed +
    " M/S</small><h2>Battery remaining</h2>" +
    graph(
      [
        [
          "#087f80",
          [
            [0, 100],
            [g.minutes, 20],
          ],
          3,
          true,
        ],
      ],
      "Minutes",
      "Charge %",
    ) +
    "Cruise power · " +
    fmt(g.power) +
    " W<br>L/D · " +
    fmt(g.ld) +
    "<br>Wing incidence to flow · " +
    fmt(g.alpha) +
    "°<p>Steady cruise to 20% reserve. Constant mass, assumed drag and efficiency. Body and tail geometry illustrative.</p></article>";
}
function download(name, data) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("export").onclick = () => download("concept.stl", stl(g));
$("json").onclick = () =>
  download(
    "flight.json",
    JSON.stringify(
      {
        version: 1,
        index: +$("pick").value,
        mode: mode(),
        seed: 711,
        m,
        g,
        risk: risk(m, g),
        beam: beam(m, g),
        rejected: run.rejected,
      },
      null,
      2,
    ),
  );
$("csv").onclick = () => {
  const keys = Object.keys(g).filter((k) => !["load", "low"].includes(k));
  download(
    "feasible.csv",
    [keys, ...run.feasible.map((h) => keys.map((k) => h[k]))].join("\n"),
  );
};
import { revisions } from "./revisions.mjs";
revisions(
  fields,
  () => ({ m, index: +$("pick").value, mode: mode() }),
  (v) => {
    for (const [k, x] of Object.entries(v.m)) form.elements[k].value = x;
    solve(v);
  },
);
solve();
fetch("./validation.json")
  .then((res) => res.json())
  .then((rows) => {
    for (const i of [1, 2]) {
      const mae = (a) =>
        fmt(a.reduce((s, p) => s + Math.abs(p[i] - p[i + 2]), 0) / a.length, 5);
      $("validation").insertAdjacentHTML(
        "beforeend",
        "<div>" +
          graph(
            [
              ["#007f80", rows.map((p) => [p[0], p[i + 2]]), 2, true],
              ["#ed5b29", rows.map((p) => [p[0], p[i]]), 4],
            ],
            "Angle (°)",
            i === 1 ? "Lift coefficient" : "Drag coefficient",
          ) +
          "Measured dots · NeuralFoil line<p>Mean absolute error through 10°: " +
          mae(rows.filter((p) => p[0] <= 10)) +
          " · above 10°: " +
          mae(rows.filter((p) => p[0] > 10)) +
          "</p></div>",
      );
    }
  });
import { section, inverse } from "./section.mjs";
$("section").onsubmit = (e) => {
  e.preventDefault();
  const pos = +$("location").value / 100,
    angle = +$("angle").value,
    target = +$("target").value;
  const c = inverse(target, pos, angle);
  const s = section(c, pos, angle);
  $("fit").textContent =
    "Camber " +
    fmt(c * 100, 2) +
    "% · CL " +
    fmt(s.cl, 3) +
    " · Quarter-chord Cm " +
    fmt(s.cm, 3) +
    (Math.abs(s.cl - target) > 0.001
      ? " · Target outside the 0–9% camber range"
      : "");
  $("curves").innerHTML =
    graph(
      [["#087f80", s.points.map(([x, y]) => [x, 100 * y]), 1, true]],
      "x/c",
      "Mean line (%)",
    ) + graph([["#ed5b29", s.pressure, 1, true]], "x/c", "ΔCp");
};
$("section").requestSubmit();
$("pin").onclick = () => {
  pinned = { g, m };
  compare();
};
$("compact").onclick = () => {
  $("pick").value = 0;
  update();
};
$("long").onclick = () => {
  $("pick").value = front.length - 1;
  update();
};
function compare() {
  if (!pinned) return;
  const outline = (h) => {
    const x = h.span / 2,
      c = (2 * h.area) / h.span / (1 + h.taper),
      y = (c * (1 - h.taper)) / 4;
    return [
      [0, 0],
      [x, y],
      [x, y + h.taper * c],
      [0, c],
      [-x, y + h.taper * c],
      [-x, y],
      [0, 0],
    ].map(([a, b]) => [a, -b]);
  };
  const delta = (x) => (x > 0 ? "+" : "") + fmt(x, 2);
  $("compare").innerHTML =
    graph(
      [
        ["#ed5b29", outline(pinned.g), 3, true],
        ["#007f80", outline(g), 3, true],
      ],
      "Span (m)",
      "−Chord position (m)",
    ) +
    "<p>Current (teal) against pinned (orange) · nominal " +
    delta(g.minutes - pinned.g.minutes) +
    " min · " +
    delta(g.span - pinned.g.span) +
    " m · " +
    delta(g.stall - pinned.g.stall) +
    " m/s stall speed." +
    (JSON.stringify(m) !== JSON.stringify(pinned.m)
      ? " Mission inputs differ."
      : "") +
    "</p>";
}

if (
  window.parent !== window &&
  new URLSearchParams(location.search).has("embedded")
) {
  const send = (type, text) =>
    parent.postMessage({ type, text }, location.origin);
  $("back").onclick = (e) => {
    e.preventDefault();
    send("lab-close");
  };
  if(new URLSearchParams(location.search).has("pages")) $("ask").textContent="View mission summary ↗";
  $("ask").hidden = false;
  $("ask").onclick = () => {
    const r = risk(m, g);
    send(
      "lab-draft",
      "Review this Flight Lab concept. Explain the speed constraint risk and suggest one change to test. Mission: " +
        m.mass +
        " kg, " +
        m.energy +
        " Wh, altitude " +
        m.altitude +
        " m, span cap " +
        m.span +
        " m, stall cap " +
        m.stall +
        " m/s. Selected wing: " +
        fmt(g.span, 3) +
        " m, AR " +
        g.ar +
        ", taper " +
        g.taper +
        ", cruise " +
        g.speed +
        " m/s, stall " +
        fmt(g.stall) +
        " m/s. Nominal " +
        fmt(g.minutes) +
        " min, P05 " +
        fmt(r.low) +
        " min. " +
        Math.round(r.fail * 512) +
        " of 512 trials missed the stall cap or 1.3× cruise margin. Conceptual estimates only.",
    );
  };
}
const links = [...document.querySelectorAll("nav a")];
function highlight() {
  const current =
    links
      .filter((a) => {
        const el = document.querySelector(a.hash);
        return (
          el.getClientRects().length && el.getBoundingClientRect().top < 90
        );
      })
      .at(-1) || links[0];
  for (const a of links) a.classList.toggle("active", a === current);
}
addEventListener("scroll", highlight, { passive: true });
highlight();
