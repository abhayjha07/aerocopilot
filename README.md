<p align="center">
  <img src="docs/images/banner.svg" width="100%" alt="AeroCopilot — Interactive aerodynamics and AI-assisted aircraft design">
</p>

<p align="center"><strong>Compare airfoils, size a wing and test aircraft design choices against a common mission.</strong></p>
<p align="center"><img src="docs/images/stack.svg" width="535" alt="Next.js · FastAPI · NeuralFoil · AeroSandbox · PostgreSQL"></p>

<p align="center">
  <a href="https://abhayjha07.github.io/aerocopilot/"><strong>Launch live demo</strong></a> ·
  <a href="#flight-lab">Flight Lab</a> ·
  <a href="#demonstrations">Demos</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#engineering-models">Equations</a> ·
  <a href="#getting-started">Run locally</a> ·
  <a href="#verification">Verification</a>
</p>

![GOE 506 and S3021 at a shared chord scale, with a changing angle of attack and a moving thickness probe](docs/images/demos/airflow.gif)

**Illustrative airflow visualization** · The outlines come from airfoil coordinates. The particles follow the visible contours and convey no measured velocity or pressure. [Still image](docs/images/redesign/airflow.png) · [Original recording](docs/previews/flow.mp4)

## Overview

Which section would you choose for a slow cargo aircraft? At a Reynolds number of 250,000, GOE 506 reaches a higher peak lift coefficient. S3021 delivers a higher peak lift-to-drag ratio. The [starter comparison](docs/images/redesign/workbench.png) shows why a single ranking would hide the trade-off.

| Section | Peak lift coefficient | Peak lift-to-drag ratio |
| --- | ---: | ---: |
| GOE 506 | 1.566 at 15.5° | 68.99 at 2.0° |
| S3021 | 1.260 at 13.5° | 81.82 at 5.5° |

*NeuralFoil predictions from the default sweep. Each angle refers to the maximum in its own column.*

AeroCopilot connects section data, finite-wing analysis and mission constraints in one browser workspace. Follow the same sample across three charts, then check how a complete configuration affects static margin, climb and takeoff distance. **All direct analysis workflows run without AI credentials.**

### Capabilities

| Design question | Workflow |
| --- | --- |
| Which sections fit the mission? | Search the seeded UIUC collection, generate supported NACA profiles or import a Selig or Lednicer file. Inspect chord, mean line and thickness at a common scale. |
| Where is a section efficient? | Change Reynolds number and compare NeuralFoil lift, drag and efficiency samples. Download coordinates as `.dat` or chart data as JSON. |
| How large should the wing be? | Estimate loading, stall speed and thrust for a rectangular wing, or use a mission preset to preview a tapered planform. |
| What changes in three dimensions? | Solve the wing and tail with AeroSandbox. Inspect spanwise loading, induced drag, stability checks and a first-order flight envelope. |
| What should travel with the design? | Save a draft locally, pin a baseline, compare a variant, then export the solved case as a PDF report or XFLR5 bundle. |

## Flight Lab

[Open the workbench](https://abhayjha07.github.io/aerocopilot/) or [jump to Flight Lab](https://abhayjha07.github.io/aerocopilot/lab/). The public demo includes eight airfoil sections, 96 saved NeuralFoil sweeps per section, browser-based wing sizing, seven 3D mission presets with saved VLM solutions and interactive Flight Lab optimization. Run locally for live AI, uploads, the full catalogue, custom VLM solves, trade studies and report generation.

To reproduce the public build, start the seeded API on port 8000, install the frontend dependencies and run `python3 scripts/build_demo.py` followed by `sh scripts/pages.sh` from the repository root. Serve `frontend/out` at `/aerocopilot/`. Set `PAGES_URL` to the deployed workbench URL when running `node frontend/tests/pages.mjs`.

![Flight Lab showing the selected aircraft, constraints and span loading](docs/images/flight-lab.png)

Run `python3 -m http.server 8150 --bind 127.0.0.1 -d frontend/public` and open [Flight Lab](http://localhost:8150/lab/). The guest lab runs in the browser without a database or API keys. You can also open it from the workbench header.

### How much endurance would you trade for a larger stall margin?

The default 2.5 kg example has a 1.8 m span cap and a 10 m/s stall cap. The nominal winner misses a speed constraint in 152 of 512 simulated conditions. Changing the ranking costs 4.8 minutes of nominal endurance and reduces those misses to zero in this sample.

| Selection | Nominal endurance | Fifth percentile | Speed constraint misses |
| --- | ---: | ---: | ---: |
| Longest nominal endurance | 128.4 min | 109.7 min | 152 / 512 |
| Robust ranking | 123.6 min | 105.7 min | 0 / 512 |

Why does the robust choice have a lower fifth percentile? The search first excludes wings with more than 5% misses, then maximizes fifth-percentile endurance among the remaining candidates. Both percentiles include failed trials. The sampling assumptions affect the outcome. Zero observed misses does not establish flight safety.

1. Run the default mission and pin the longest-endurance wing.
2. Switch to robust ranking and compare the outlines. Drag the aircraft to orbit. Use the slider to trade span for endurance.
3. Inspect the span overlay or mesh. Use arrow keys on a chart to read individual samples. In the workbench, **Review with Copilot** prepares an editable prompt.
4. Save a revision in the browser or export JSON, CSV or a concept STL in millimetres. **Library** restores exported JSON by rerunning the mission with the current solver. Pin a wing before loading another to compare across runs.

The grid combines 17 spans, nine aspect ratios, four tapers and eight speeds. A 12-mode symmetric lifting-line solver estimates induced drag. Screening assumes maximum lift coefficient 1.35, cruise speed at least 1.3 times stall speed, a simplified efficiency curve and 20% battery reserve. The robust frontier maximizes fifth-percentile endurance at each span budget with at most 5% speed-constraint failures in 512 seeded trials. These are conceptual estimates. The model does not check battery fit, structural safety or flight readiness.

In the full workbench, ask Copilot to optimize wing taper for a trainer at 2 kg, 180 cm maximum span, 16 m/s cruise and 10 m/s target stall. This separate tool compares three VLM solutions and reports warnings.

### Reproduce the benchmark

Run `cd backend && python benchmark.py` with backend dependencies installed. The [Ladson wind-tunnel data](https://tmbwg.github.io/turbmodels/NACA0012_validation/CLCD_Ladson_expdata.dat) cover NACA 0012 at Mach 0.15 and Reynolds number 6 million. Using the 80-grit series and assumed 5% transition, NeuralFoil 0.3.3 with AeroSandbox 4.2.10 gave mean absolute lift coefficient errors of 0.02684 through 10° and 0.13670 above 10°. This comparison only covers the section model.

Run `node --test frontend/public/lab/engine.test.mjs` from the repository root. With Chrome, frontend dependencies and the guest server running, use `node frontend/tests/lab.mjs` for browser checks.

## Demonstrations

### Inspect the solved aircraft

![Aircraft rotates, highlights individual lifting surfaces and switches from solid to wireframe through top and isometric views](docs/images/demos/aircraft.gif)

The viewer projects the solver’s triangular surface geometry. Select a component, change camera presets or inspect the mesh in wireframe. The gaps between wing and tail reflect the lifting surfaces included in the model. [Static view](docs/images/redesign/studio-results.png) · [Orbit recording](docs/previews/orbit.mp4)

### Change the planform before solving

![Taper, dihedral, span constraint and mass controls update wing shape and dimensions](docs/images/demos/planform.gif)

The browser updates the reference outline, root and tip chords, area and aspect ratio as inputs change. **Run 3D VLM** sends the brief to Python for a new solution. [Still image](docs/images/redesign/parameters.png)

### Follow one operating point

![Linked hover across the lift curve, efficiency curve and drag polar before and after a Reynolds change](docs/images/demos/polars.gif)

Hover over a lift sample and read its efficiency and drag at the same angle. Changing Reynolds number requests a fresh sweep for each active section. [Still image](docs/images/redesign/polar-curves.png)

### Compare baseline and variant

![Synchronized baseline and variant aircraft rotate together and switch between split and overlay views above the comparison table](docs/images/demos/trade.gif)

Pin a solved design as **Baseline A**, change one input in **Variant B**, then run the trade study. Both views share a camera and scale. Read the signed differences alongside the guardrails, especially when an efficiency gain comes with a shift in static margin. [Still image](docs/images/redesign/trade-study.png)

## Gallery

![Main workbench with section inspection, comparison cards and the resizable Copilot panel](docs/images/redesign/workbench.png)

**Section workbench** · Toggle individual outlines, drag to pan and inspect local thickness. Use **⌘K** or **Ctrl+K** to switch tools. Favourites, recent sections and layout preferences stay in the browser.

<details>
<summary><strong>Analysis and configuration</strong> · Linked polars and the mission brief</summary>

![Two airfoils plotted against angle of attack and drag coefficient](docs/images/redesign/polar-curves.png)

**Polar analysis** · Each trace represents one section and Reynolds number.

![Mission editor with numeric inputs, sliders and a reference wing planform](docs/images/redesign/parameters.png)

**Mission brief** · The span constraint can limit the aspect ratio achievable at the target stall speed.

</details>

<details>
<summary><strong>Aircraft and trade studies</strong> · Solved surfaces and comparative performance</summary>

![Solved aircraft with mesh controls and component selector](docs/images/redesign/studio-results.png)

**Aircraft studio** · Inspect the surface geometry and [VLM diagnostics](docs/images/redesign/vlm.png).

![Synchronized cyan and amber configurations with numerical differences and spanwise loading](docs/images/redesign/trade-study.png)

**Trade study** · The spanwise plot shows where the load distribution changes.

</details>

<details>
<summary><strong>Mobile workspace</strong> · Section inspection and stacked aircraft comparison</summary>

<p align="center">
  <img src="docs/images/redesign/mobile.png" width="43%" alt="Phone layout with airfoil controls and an angle slider">
  <img src="docs/images/redesign/mobile-trade.png" width="43%" alt="Phone layout with vertically stacked aircraft sharing one camera">
</p>

On narrow screens the workbench and [Copilot](docs/images/redesign/copilot.png) have separate views.

</details>

---

## Architecture

```mermaid
flowchart TD
    UI["Next.js workbench"] --> View["Canvas, SVG and Plotly"]
    UI <-->|HTTP| API["FastAPI · main.py"]
    API --> Sections["aero_solver.py<br/>NeuralFoil and sizing"]
    API --> Aircraft["aircraft_3d_solver.py<br/>AeroSandbox VLM"]
    Aircraft --> Sections
    Sections <--> DB[("PostgreSQL + pgvector")]
    API --> Exports["ReportLab PDF and XFLR5 ZIP"]
    API --> Chat["agent.py · optional chat"]
    Chat <--> Models["Groq or Gemini"]
    Chat --> Retrieval["rag_engine.py"]
    Retrieval <--> DB
    Chat -->|tool calls| Aircraft
    Chat -->|tool calls| Sections
```

The [workbench](frontend/src/app/page.tsx) owns the current selection and sends requests through the [API client](frontend/src/lib/api.ts). The browser handles drawing, camera movement, measurements and draft previews. [FastAPI](backend/main.py) validates inputs and dispatches solver calls. A 3D response carries the geometry, operating conditions, coefficients and checks together so the viewer and report can use the same case.

<details>
<summary><strong>HTTP reference</strong> · Routes and request formats</summary>

Open `http://localhost:8000/docs` with the backend running to try requests and inspect the [Pydantic schemas](backend/models.py).

| Method and path | Input and result |
| --- | --- |
| `GET /health` | Database connectivity, vector extension and record counts |
| `GET /api/airfoils` | Filter by `category` and page with `limit` and `offset` |
| `GET /api/airfoils/{airfoil_name}` | Stored or generated section coordinates |
| `POST /api/airfoils/upload` | Multipart `file` with optional `name` and `description`. Creates or updates a section. |
| `GET /api/polar/{airfoil_name}` | `reynolds`, `alpha_min`, `alpha_max` and `step` select the sweep |
| `POST /api/wing-sizing` | Mass, span, chord and cruise speed → loading, stall speed and thrust targets |
| `POST /api/design/synthesize-3d` | Mission brief → geometry, VLM results, envelope and guardrails |
| `POST /api/design/trade-study` | `config_a` and `config_b` → two solutions and signed deltas |
| `POST /api/design/export-report` | Brief or solved design → PDF |
| `POST /api/design/export-xflr5` | Brief → ZIP containing XML, airfoil files and import guide |
| `POST /api/ingest` | Multipart PDF, Markdown or text file → stored reference chunks |
| `GET /api/knowledge/search` | `q` and `top_k` → ranked passages |
| `POST /api/chat` | `message`, `history` and `provider` → reply, tool calls and visual results |

</details>

## Engineering models

### From coordinates to section polars

The [section solver](backend/aero_solver.py) loads normalized coordinates and evaluates NeuralFoil at a specified chord Reynolds number. The default sweep covers −5° to 16° in 0.5° steps.

```math
Re = \frac{V c}{\nu}
\qquad
\left(\frac{L}{D}\right)_{\mathrm{section}} = \frac{C_l}{C_d}
```

Here $V$ is airspeed in m/s, $c$ is chord in m and $\nu$ is kinematic viscosity in m²/s. Both Reynolds number and the ratio of section lift to drag coefficients are dimensionless. The reported stall angle is the sample with maximum $C_l$ in the sweep. A peak at the boundary warrants a wider sweep.

### From stall speed to wing geometry

```math
q = \tfrac{1}{2}\rho V^2
\qquad L = q S C_L
\qquad D = q S C_D
```

Dynamic pressure $q$ is in Pa, density $\rho$ in kg/m³ and wing area $S$ in m². Lift $L$ and drag $D$ are in N. The [aircraft solver](backend/aircraft_3d_solver.py) uses weight $mg$ as the target lift for level flight. At the specified stall speed it sizes the wing using an assumed $C_{L,\max}=1.2$.

```math
S = \frac{2mg}{\rho V_{\mathrm{stall}}^2 C_{L,\max}}
\qquad AR = \frac{b^2}{S}
\qquad \frac{m}{S}\;[\mathrm{g/dm^2}] = \frac{10\,m_{\mathrm{kg}}}{S_{\mathrm{m^2}}}
```

Here $m$ is mass in kg and $g$ is gravitational acceleration in m/s². The rectangular calculator starts from span $b$ and chord $c$, uses $S=bc$, and solves for stall speed instead. The displayed wing loading is **mass per area**. The factor of 10 converts kg/m² to g/dm².

### Finite-wing solution and stability

The mission preset supplies a target aspect ratio. The span limit can force a shorter wing. With taper ratio $\lambda$, the reference trapezoid has these dimensions.

```math
b = \min\left(b_{\max}, \sqrt{AR_{\mathrm{target}} S}\right)
\qquad c_r = \frac{2S}{b(1+\lambda)}
\qquad c_t = \lambda c_r
```

The [live planform](frontend/src/components/Planform.tsx) displays root chord $c_r$ and tip chord $c_t$ before twist. The server builds wing and tail surfaces, estimates cruise angle from two lift samples, then runs AeroSandbox’s vortex lattice method at the selected angle. VLM models circulation on lifting surfaces and provides induced drag and spanwise loading.

```math
C_D = C_{D,i} + C_{D,\mathrm{wing\ profile}} + C_{D,\mathrm{parasitic}}
\qquad
SM_{\%} = 100\,\frac{x_{\mathrm{NP}} - x_{\mathrm{CG}}}{\bar{c}}
```

NeuralFoil supplies the wing profile term at the mean aerodynamic chord Reynolds number. An area-based allowance estimates other parasitic drag. Static margin measures the distance from the centre of gravity to the neutral point as a percentage of mean aerodynamic chord $\bar{c}$. The [guardrails](backend/guardrails.py) apply a nominal band of 8–20% of mean aerodynamic chord, so a larger margin does not always mean a better design.

## AI assistance

**Explain current analysis** prepares an editable prompt from the active sections and Reynolds number, wing sizing, aircraft inputs or trade summary. The [chat panel](frontend/src/components/ChatPanel.tsx) sends the submitted text, conversation history and provider choice. Review the prompt before sharing sensitive design information with an external service.

- **Routing.** [Auto mode](backend/agent.py) tries Groq and can fall back to Gemini. Selecting a provider limits the request to that provider. If neither is configured, the solver controls remain available.
- **Retrieval.** The [retrieval engine](backend/rag_engine.py) combines PostgreSQL text search with optional Gemini embeddings and pgvector similarity. SQL keyword search remains available without embeddings.
- **Grounding.** The model can request calculations through Python tools. A numeric check compares generated claims with available evidence and can trigger a retry or warning. Treat the prose as interpretation and inspect the underlying solver results.

## Technology stack

| Layer | Technology | Role |
| --- | --- | --- |
| Workbench | Next.js, React, TypeScript, Tailwind CSS | Typed workspace state, responsive controls and keyboard navigation |
| Visualizations | Canvas 2D, SVG, Plotly.js | Animated section inspection, projected meshes, 3D diagnostics and linked charts |
| API | FastAPI, Pydantic, Uvicorn | Validate requests and serve analysis and export endpoints |
| Numerical models | NeuralFoil, AeroSandbox, NumPy, SciPy | Predict section polars, solve lifting surfaces and process numerical results |
| Storage | PostgreSQL, pgvector, psycopg2 | Store coordinates, metadata and searchable documents |
| Assistance | Groq, Google Gen AI, React Markdown, KaTeX | Tool calls, retrieval, explanations and equation rendering |
| Reports | ReportLab, AeroSandbox | Generate PDF plots and XFLR5 geometry bundles |
| Tests | pytest, FastAPI TestClient, Playwright Core | Check model behaviour, API contracts and browser workflows |

---

## Getting started

Use a fresh checkout and an empty PostgreSQL database. The commands below assume a POSIX shell, Python 3.12+, Node.js 20+, npm, gzip, and a running PostgreSQL 16 server with **pgvector installed on the server**. Use current PostgreSQL 16 client tools (16.15 or newer) for the dump’s `\restrict` directive.

A [clean setup check](docs/SETUP_VERIFICATION.md) used Python 3.14.3, Node.js 26.6.0, npm 11.18.0 and PostgreSQL 16.15 on macOS. Python requirements are unpinned. The frontend uses the committed npm lockfile.

### 1. Install dependencies

```bash
git clone --branch feature/premium-ui-redesign https://github.com/abhayjha07/aerocopilot.git
cd aerocopilot
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
npm ci --prefix frontend
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Set `PGUSER` and, if needed, `PGPASSWORD` in `backend/.env`. Leave the AI keys blank for the first run. Keep both environment files private.

### 2. Restore the catalogue

Replace `YOUR_DB_ROLE` with the same PostgreSQL role. The role needs permission to create the database and enable the extension, or an administrator can perform those steps.

```bash
export PGUSER=YOUR_DB_ROLE
export PGHOST=localhost PGPORT=5432
createdb aerocopilot
psql -d aerocopilot -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector;"
gzip -dc backend/aerocopilot_seed.sql.gz | psql -d aerocopilot -v ON_ERROR_STOP=1
```

The bundled snapshot restored **2,156 airfoils and 20 reference chunks** in the clean setup check. Use a separate database for tests that create or update records.

### 3. Start the workbench

```bash
bash start.sh
```

Open [localhost:3000](http://localhost:3000). Check [API health](http://localhost:8000/health) for `status: "ok"`, an enabled vector extension and a nonzero airfoil count. Stop both servers with Ctrl+C.

**First run** · Open **2D Polars**, hover over a lift sample and change **Re**. Then open **3D Studio**, choose **Run 3D VLM**, and use **Pin baseline A** to compare a second configuration.

<details>
<summary><strong>Alternative setup</strong> · Remote database, manual launch and rebuilding the catalogue</summary>

For a remote database, create an empty database through the provider. Use the same connection URI for `DATABASE_URL` and the two `psql` commands in place of `-d aerocopilot`. The launcher's `pg_isready` probe reads host and port separately. For URI-only setups, start the servers in separate terminals from the repository root.

```bash
# Terminal 1
cd backend
.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

```bash
# Terminal 2
cd frontend
npm run dev
```

If the UI cannot reach the API, check the backend terminal, allowed origin and frontend API URL, then refresh database status in the header.

To build a catalogue **instead of restoring the dump**, run `(cd backend && .venv/bin/python seed_airfoils.py)` against an empty database. The [seeder](backend/seed_airfoils.py) uses the AeroSandbox mirror of the UIUC collection with an installed-package fallback. To deliberately refresh document vectors with Gemini configured, run `(cd backend && .venv/bin/python reembed_docs.py)`. A [backend Dockerfile](backend/Dockerfile) is also available.

</details>

## Environment configuration

Use the [backend example](backend/.env.example) and [frontend example](frontend/.env.local.example). Only the public API address belongs in the frontend.

| Setting | When to supply it |
| --- | --- |
| `PGHOST`, `PGPORT`, `PGDATABASE` | Local defaults are `localhost`, `5432` and `aerocopilot`. |
| `PGUSER`, `PGPASSWORD` | Blank user selects the current OS user. Supply a password if the server requires one. |
| `DATABASE_URL` | Optional full PostgreSQL connection string. [Takes precedence](backend/database.py) over individual connection fields. |
| `ALLOWED_ORIGINS` | Comma-separated frontend origins. The example allows `http://localhost:3000`. An unset value defaults to `*`. |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | Chat requires at least one key. Gemini enables vector embeddings. |
| `GROQ_MODEL`, `GEMINI_MODEL` | Optional model identifiers overriding the defaults in `agent.py`. |
| `NEXT_PUBLIC_API_URL` | Frontend API base URL. Defaults to `http://localhost:8000`. |

## Verification

With Chrome installed and the workbench running on port 3000, run these checks from the repository root.

```sh
node --test frontend/public/lab/engine.test.mjs
LAB_URL=http://localhost:3000/lab/index.html node frontend/tests/lab.mjs
node frontend/tests/bridge.mjs
```

The bridge check stops at the draft and never sends a prompt.

These local results cover the [interactive redesign](https://github.com/abhayjha07/aerocopilot/commit/8fef138). The JavaScript comparison uses the [previous interface](https://github.com/abhayjha07/aerocopilot/commit/3dcc0a8) as its baseline.

| Check | Observed result |
| --- | --- |
| [Backend regression suite](backend/tests) | **32 passed** across solver, request handling, AI grounding, fallback and PDF plotting tests |
| [Browser smoke test](frontend/tests/smoke.mjs) | Passed against development and production servers in Chrome, including linked hover, draft restoration, export guards and A/B solving |
| Layout | Checked widths of 375, 390, 430, 768, 1024, 1280, 1440 and 1920 px plus 844 × 390 landscape |
| TypeScript and Next.js | Type check and production build passed. Reported first-load JS fell from 181 kB to 145 kB, about 20% across the two local builds. |
| Downloads | Checked DAT coordinates, PDF values and plot inclusion, ZIP integrity, XML units and bundled airfoils. Native XFLR5 import remains unverified. |

Run from the repository root with the seeded database available. Stop the frontend development server before building because the two modes share `.next`.

```bash
(cd backend && .venv/bin/python -m pytest -q)
npm run typecheck --prefix frontend
npm run build --prefix frontend
```

For a production-mode smoke check, start the API with the manual command above and run `npm start --prefix frontend` after building. With both servers running on the default ports and Google Chrome installed, run `npm run smoke --prefix frontend` in another terminal.

## Engineering decisions

| Problem | Implementation and consequence |
| --- | --- |
| A late Reynolds response could overwrite a newer sweep. | The [workbench](frontend/src/app/page.tsx) clears stale samples, debounces requests and only accepts the current generation. |
| An exact zero-lift sample could hide a closer interpolated crossing. | The solver pools exact and sign-changing candidates, then selects the smallest absolute angle. A [regression case](backend/tests/test_aero_validation.py) exercises both in one sweep. |
| Invalid coefficients could appear as plausible efficiency values. | Reject nonfinite inputs, excessive sweep sizes, incomplete arrays and nonpositive drag before reporting section efficiency. |
| A change of viewpoint could look like a change of shape. | The [comparison renderer](frontend/src/components/Orbit.tsx) projects both aircraft with one camera, origin and scale. Percentage changes are undefined when the baseline is zero. |
| An edited brief could diverge from an exported solution. | The [studio](frontend/src/components/Aircraft3DStudio.tsx) labels draft changes and disables aircraft exports pending a new solve. Live CG adjustments remain previews. |
| Drawing and formatting compete with input handling. | The [airfoil renderer](frontend/src/components/Tunnel.tsx) suspends drawing offscreen or in a hidden tab. The UI loads rich answer formatting on demand. |

## Limitations

- **Flow and stall.** The animation illustrates geometry. It supplies no CFD field, pressure distribution or separation prediction. Section polars are model predictions with a finite sampling interval.
- **Aircraft model.** Thin-surface VLM omits viscous separation and detailed fuselage and junction effects. Cruise angle estimation uses a bounded linear approximation. The planform preview omits twist.
- **Flight envelope.** Range and endurance assume constant efficiencies and 80% usable battery capacity. Takeoff and climb use simplified thrust and friction models. Independent experimental validation, structural analysis and airworthiness assessment remain outside the current scope.
- **Verification scope.** Browser checks used Chrome viewport emulation. Live provider responses and physical phone behaviour were not verified. The studio stores one local draft per browser origin.

## Roadmap

Potential follow-up work includes expanding the measured polar benchmark to additional sections, automating native XFLR5 import checks, testing additional browser engines and supporting multiple named drafts.

## Credits and licensing

Airfoil coordinates draw on the [UIUC Airfoil Coordinates Database](https://m-selig.ae.illinois.edu/ads/coord_database.html) through [AeroSandbox](https://github.com/peterdsharpe/AeroSandbox). [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil) supplies the section model. [pgvector](https://github.com/pgvector/pgvector) provides PostgreSQL vector search.

This checkout contains no project-level license file. Consult the project owner about reuse and check the terms of each upstream dataset and dependency.

[Contributor guide](docs/DEVELOPMENT.md) · [Setup verification](docs/SETUP_VERIFICATION.md) · [Back to overview](#overview)
