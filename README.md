<div align="center">

# AeroCopilot

**Deterministic Computational Aerodynamics Workbench & AI-Assisted Aircraft Design Studio**

*Computational Aerodynamics. AI-Assisted Aircraft Design.*

<p>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-15-09090B?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 15" /></a>
  <a href="https://fastapi.tiangolo.com/"><img src="https://img.shields.io/badge/FastAPI-0.167-09090B?style=flat-square&logo=fastapi&logoColor=38BDF8" alt="FastAPI 0.167" /></a>
  <a href="https://github.com/peterdsharpe/NeuralFoil"><img src="https://img.shields.io/badge/NeuralFoil-0.3.3-09090B?style=flat-square&color=0C0C0E" alt="NeuralFoil 0.3.3" /></a>
  <a href="https://github.com/peterdsharpe/AeroSandbox"><img src="https://img.shields.io/badge/AeroSandbox_VLM-4.2.10-09090B?style=flat-square&color=0C0C0E" alt="AeroSandbox 4.2.10" /></a>
  <a href="https://github.com/pgvector/pgvector"><img src="https://img.shields.io/badge/PostgreSQL-pgvector_768d-09090B?style=flat-square&logo=postgresql&logoColor=38BDF8" alt="PostgreSQL pgvector" /></a>
  <a href="#llm-orchestration--guardrails"><img src="https://img.shields.io/badge/Router-Groq_%2B_Gemini-09090B?style=flat-square&color=0C0C0E" alt="Groq + Gemini Router" /></a>
</p>

<p>
  <a href="#introduction--what-is-aerocopilot">Overview</a> ·
  <a href="#application-showcase">Showcase</a> ·
  <a href="#system-architecture">Architecture</a> ·
  <a href="#installation-and-quick-start">Quick Start</a> ·
  <a href="#api-reference">API Reference</a> ·
  <a href="#testing-and-validation">Validation</a> ·
  <a href="https://github.com/abhayjha07/aerocopilot">GitHub</a>
</p>

</div>

---

## Introduction — What is AeroCopilot?

**AeroCopilot** is an interactive computational aerodynamics and conceptual aircraft design workstation combining **deterministic physics solvers**, a **PostgreSQL + `pgvector` airfoil and knowledge retrieval engine**, and a **tool-calling LLM co-pilot** inside a telemetry-first Next.js interface.

Built for **aerospace engineers**, **UAV / RC competition teams (e.g., SAE Aero Design)**, **researchers**, and **engineering reviewers**, AeroCopilot bridges the gap between raw aerodynamic solvers and conversational design exploration around one strict engineering invariant:

> **Zero Hallucinated Physics:** The language model **never** computes, estimates, or guesses aerodynamic coefficients ($C_l$, $C_d$, $C_m$, $L/D$), stall angles, Reynolds numbers, or static margins from weights. Every quantitative claim is routed through deterministic Python solvers (`NeuralFoil`, `AeroSandbox` Vortex Lattice Method, ISA atmosphere, and analytical flight mechanics) and audited post-reply by a numeric grounding verifier.

Unlike generic AI chatbots that invent plausible-sounding numbers or isolated desktop tools that separate geometry from mission sizing, AeroCopilot unifies 2D section analysis, 3D finite-wing VLM stability, baseline-vs-variant trade studies, and CAD/report exports into one reproducible API + UI workflow.

---

## Problem Statement

Preliminary UAV and light-aircraft sizing traditionally suffers from fragmented engineering workflows:

- **Disconnected Toolchain:** Switching manually between `.dat` coordinate repositories, XFoil/XFLR5 polar runs, sizing spreadsheets, and stability balance calculators breaks iteration speed.
- **Opaque Airfoil Selection:** Comparing candidate sections across operating Reynolds numbers ($Re \sim 60{,}000\text{–}500{,}000$) requires normalizing contour ordering, calculating chord thickness/camber metrics, and running consistent alpha sweeps.
- **2D-to-3D Translation Friction:** Converting a promising 2D section polar into finite-wing 3D lift ($C_L$), induced drag ($C_{D,i}$), spanwise loading ($C_l(y)$), neutral point ($x_{\text{NP}}$), and static margin requires full wing/empennage synthesis.
- **Iteration Overhead in Trade Studies:** Evaluating how an airfoil swap, wingspan constraint, density altitude, battery pack change, or grass vs. paved runway affects climb rate, takeoff roll, and flight guardrails is error-prone when tracked manually.
- **Unreliable AI Assistants:** Vanilla LLMs frequently fabricate aerodynamic coefficients or misquote tool outputs unless constrained by strict deterministic execution and post-generation verification.

AeroCopilot consolidates discovery, deterministic solving, guardrail auditing, comparative trade studies, and export generation behind a unified Next.js + FastAPI architecture.

---

## Key Features

### Implemented Core Capabilities

| Domain | Capabilities Verified in Source Code |
|---|---|
| **Airfoil Database & Discovery** | Pre-seeded **2,156** normalized UIUC & NACA sections in PostgreSQL (`pgvector` `VECTOR(768)` + `tsvector` + SQL `ILIKE` hybrid RRF search), thickness/camber/tag filtering, custom Selig/Lednicer `.dat` upload, and on-the-fly analytical **NACA 4-digit & 5-digit** generation (`aero_solver.py`). |
| **2D Polar Analysis (`NeuralFoil`)** | Deterministic $\alpha \in [-5^\circ, 16^\circ]$ sweeps (`model_size="xlarge"`), bounded in-memory LRU cache (`512` entries), summary metrics ($C_{l,\max}$, $\alpha_{\text{stall}}$, $(L/D)_{\max}$, $\alpha_{\text{best } L/D}$, $\alpha_{L=0}$), analysis confidence, and 2D guardrail checks. |
| **Parametric Wing Sizing** | Wing area ($S$), aspect ratio ($AR$), wing loading ($\text{g/dm}^2$), chord Reynolds number, stall speed ($V_{\text{stall}}$), and `0.6:1` trainer/cargo vs. `1.1:1` aerobatic static thrust recommendations. |
| **3D Aircraft Synthesis & VLM** | Full-span `AeroSandbox` `VortexLatticeMethod` solving cruise trim $\alpha$, 3D $C_L$, $C_{D,i}$, NeuralFoil profile + parasitic $C_{D,0}$, $dC_m/d\alpha$, neutral point $x_{\text{NP}}$, mission-calibrated CG (`29.0%–31.0%` MAC), spanwise $C_l(y)$ tip-stall assessment, and $[-4^\circ, 14^\circ]$ 3D polars (`aircraft_3d_solver.py`). |
| **7 Calibrated Mission Presets** | Dedicated target aspect ratio, tail volumes ($V_H$, $V_V$), thrust-to-weight, tail decalage, and default CG for `cargo_lifter`, `endurance_glider`, `trainer`, `aerobatic`, `sae_aero_regular`, `fpv_mapping_uav`, and `stol_utility`. |
| **Flight Envelope & Live Controls** | ISA density altitude $\rho(h)$ (`0–10,000 m`), LiPo endurance & range (`3S`/`4S`/`6S`, `mAh`, prop $\eta$), excess-power climb rate, surface-dependent takeoff ground roll (`paved` $\mu=0.04$, `short_grass` $\mu=0.10$, `long_grass` $\mu=0.20$), plus real-time frontend CG slider and battery/runway recalculation (`Aircraft3DStudio.tsx`). |
| **Side-by-Side Trade Studies** | Pin **Baseline A** against an editable **Variant B** (airfoil override, mission, span, taper, altitude, battery, or runway) via `POST /api/design/trade-study` with signed deltas and overlaid spanwise lift traces (`TradeStudyPanel.tsx`). |
| **Flight-Readiness Guardrails** | Single canonical `STATIC_MARGIN_THRESHOLDS` source of truth (`UNSTABLE <5%`, `SENSITIVE 5–8%`, `NOMINAL 8–20%`, `NOSE-HEAVY >20%`) shared from `guardrails.py` through API payloads to UI components, paired with Reynolds, tip-stall, wing-loading, and T/W checks. |
| **CAD & Engineering Exports** | Downloadable **XFLR5 v6** `<explane>` XML + `.dat` airfoils + `IMPORT_GUIDE.txt` ZIP archive (`export-xflr5`) and 7-section **ReportLab PDF** engineering report (`export-report`). |
| **AI Co-Pilot & Hybrid RAG** | Multi-LLM router (**Groq** primary with **Gemini** automatic fallback), 7 deterministic Python tools, `.pdf`/`.md`/`.txt` ingestion (`gemini-embedding-001` 768-dim + SQL fallback), startup model catalog validation, structured fallback logging, and post-reply numeric grounding (`agent.py`). |

> **Scope Distinction:** Aerodynamic coefficients, stability derivatives, XFLR5 XML geometry, and PDF reports are fully functional deterministic outputs verified in automated tests. XFLR5 import compatibility is generated per XFLR5 v6 XML structure via `AeroSandbox`, rather than executed inside an external XFLR5 GUI process; endurance, climb, and takeoff roll figures use analytical 1st-order conceptual models.

---

## Application Showcase

### Application Dashboard

![Application Dashboard](docs/images/dashboard.png)

*Split-pane engineering workbench pairing the AI Co-Pilot (`Auto · Groq | Groq | Gemini` router invoking `design_and_analyze_3d_aircraft`) with the 3D Aircraft Studio telemetry cards (`Static Margin 13.0% MAC NOMINAL (8-20%)`, `3D VLM L/D 6.46`, `Wing Loading 54.2 g/dm²`, `Motor Thrust 1,800 g`), Flight Envelope metrics (`Endurance`, `Range`, `Climb Rate`, `Takeoff Roll`), live CG slider, Flight-Readiness Guardrails (`5 PASS`), and live database counters (`2,156 Airfoils / 20 KB Chunks`).*

---

### Aerodynamic Analysis

![Aerodynamic Analysis](docs/images/aerodynamic-analysis.png)

*Deterministic 3D VLM aerodynamic diagnostics rendered in dark monochrome Plotly panels: half-span sectional lift coefficient distribution $C_l(y)$ with tip-stall assessment (`MODERATE`), full $\alpha \in [-4^\circ, 14^\circ]$ 3D $C_L$ and $L/D$ sweep curves, and the embedded `Model Limitations (Conceptual Design Only)` engineering disclosure.*

---

### Aircraft Design & AI Copilot

![Aircraft Design & AI Copilot](docs/images/aircraft-design.png)

*Normalized airfoil section inspector (`Geometry & .dat` tab) displaying equal-aspect-ratio ($1:1$, $x/c \in [0, 1]$) contour geometry for the AI-selected Selig `S1223` lifting section (`Max Thickness 12.14% c`, `Max Camber 8.71% c`, `high-lift` / `low-reynolds` tags) alongside direct `.dat` coordinate export—while Screenshot 1 above shows the companion AI Co-Pilot + `3D Aircraft Studio` parameter readout.*

---

## How AeroCopilot Works

1. **Request Intake & Validation:** The engineer enters a mission brief, adjusts interactive studio controls, or submits a natural-language query in the chat panel. FastAPI validates all inputs with strict Pydantic v2 physical bounds (`MTOW > 0`, `cruise_speed > stall_speed`, `0.25 <= taper_ratio <= 1.0`, `15 <= cg_pct_mac <= 40`).
2. **Deterministic Tool Selection:** Either directly via REST endpoints (`/api/polar/...`, `/api/design/synthesize-3d`, `/api/design/trade-study`) or via Co-Pilot function calling (`agent.py` across 7 bound tools), FastAPI invokes pure-Python solvers rather than relying on LLM math.
3. **Aerodynamic Computation:**
   - 2D queries evaluate normalized coordinates via `NeuralFoil` and store/reuse dynamic NACA 4/5-digit profiles in PostgreSQL.
   - 3D synthesis builds a full-span `asb.Airplane` (main wing, horizontal stabilizer, vertical fin), runs cruise + alpha-sweep `AeroSandbox` VLM for lift, induced drag, spanwise loading, neutral point, and stability derivatives ($dC_m/d\alpha$), layers NeuralFoil profile drag + parasitic drag, and evaluates ISA altitude performance and guardrails.
4. **Hybrid RAG Context (Optional Theory Queries):** `search_aero_knowledge` and `search_airfoils` fuse `gemini-embedding-001` (`768`-dim `pgvector` cosine distance) with PostgreSQL `tsvector` + SQL `ILIKE` via Reciprocal Rank Fusion ($k = 60$).
5. **Post-Reply Numeric Grounding (`verify_reply_numbers`):** Before returning any tool-backed chat reply, `agent.py` extracts numeric claims (filtering benign airfoil designations, list numbers, battery tags, and dimension markers), checks them against deterministic `tool_results` + unit-matched prompt values (`abs_tol=0.05`, `rel_tol=0.02`), triggers one automatic correction retry if mismatches are found, and flags unverified claims if discrepancies remain.
6. **Visualization & Export:** Structured geometry, polars, meshes, and guardrail arrays populate `visual_payload` for Plotly rendering, while dedicated endpoints export XFLR5 ZIP archives and multi-section PDF reports.

---

## System Architecture

```mermaid
flowchart TB
    UI["Next.js 15 Workbench (App Router, Tailwind CSS v4, Plotly.js)"]
    API["FastAPI Backend & Pydantic v2 Schemas (main.py, models.py)"]

    subgraph Solvers["Deterministic Physics & Export Layer"]
        Aero2D["2D Polar & Sizing Solver (aero_solver.py · NeuralFoil)"]
        Aero3D["3D VLM Synthesis & Trade Study (aircraft_3d_solver.py · AeroSandbox)"]
        Guard["Canonical Guardrails (guardrails.py · STATIC_MARGIN_THRESHOLDS)"]
        Exports["ReportLab PDF & XFLR5 XML Exporter (report_generator.py)"]
    end

    subgraph Copilot["AI Orchestration & Verification (agent.py)"]
        Router["Multi-LLM Router (Groq Primary + Gemini Fallback)"]
        Verifier["Numeric Grounding Verifier (verify_reply_numbers)"]
    end

    subgraph Data["PostgreSQL + pgvector Retrieval Layer"]
        PG["PostgreSQL 16 (airfoils · aero_docs · rag_metadata)"]
        RAG["Hybrid RAG Engine (rag_engine.py · gemini-embedding-001 + tsvector + ILIKE RRF)"]
    end

    UI <-->|"REST JSON / Binary Downloads"| API
    API --> Aero2D
    API --> Aero3D
    API --> Exports
    API --> Router
    Aero3D --> Aero2D
    Aero3D --> Guard
    Router <-->|"7 Deterministic Tools"| Aero2D
    Router <-->|"7 Deterministic Tools"| Aero3D
    Router <-->|"Hybrid Search Tools"| RAG
    Router --> Verifier
    Verifier -->|"Verified Response + visual_payload"| API
    Aero2D <--> PG
    RAG <--> PG
```

---

## Technology Stack

Versions below reflect the fresh install of commit `5622bc7` on 11 December 2026.
See [the clean-checkout verification record](docs/SETUP_VERIFICATION.md) for exact
commands, runtime versions, and walkthrough results. Python requirements are
unpinned; these versions describe that run, not a dependency lock.

| Category | Technologies & Verified Versions |
|---|---|
| **Frontend** | Next.js (`^15.3.0`, verified build `15.5.29`), React (`^19.0.0`), TypeScript (`^5.8.0`), Tailwind CSS (`^4.1.0`), `plotly.js-dist-min` (`^2.35.3`), `lucide-react` (`^0.511.0`), `react-markdown` (`^10.1.0`), `remark-gfm` (`^4.0.1`) |
| **Backend** | Python `3.12+` (verified on `3.14.3`; Docker base is `python:3.11-slim`, not tested in this run), FastAPI (`0.167.0`), Uvicorn (`0.56.0`), Pydantic (`2.14.4`), `httpx` (`0.29.0`), `python-dotenv`, `python-multipart` |
| **Computational Aerodynamics** | `NeuralFoil` (`0.3.3`), `AeroSandbox` (`4.2.10` VLM), `NumPy` (`2.5.5`), `SciPy` (`1.18.1`) |
| **AI & LLM Orchestration** | `groq` SDK (`1.7.0` — `openai/gpt-oss-20b` primary; `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` fallbacks), `google-genai` SDK (`3.9.0` — `gemini-3.5-flash-lite` primary fallback chain) |
| **Database** | PostgreSQL `16.15` with server extension `pgvector` `0.8.7` (`VECTOR(768)` HNSW cosine index + GIN `tsvector` FTS), Python client `pgvector` `0.5.1`, and `psycopg2-binary` `2.9.13` |
| **Retrieval & Embeddings** | Google `gemini-embedding-001` API (`output_dimensionality=768`, L2-normalized) + Reciprocal Rank Fusion + SQL `tsvector` & `ILIKE` keyword fallback (`rag_engine.py`, zero local PyTorch dependency) |
| **Reporting & Validation** | `ReportLab` (`5.1.3`) PDF engine, `pypdf` (`7.3.1`), Python `xml.etree.ElementTree` + `zipfile` XFLR5 exporter, `pytest` (`9.2.0`) |

---

## Installation and Quick Start

### Prerequisites

- Python 3.12+ (this checkout was validated with Python 3.14).
- Node.js 20+ and npm.
- A running PostgreSQL 16 server with the `pgvector` extension installed on the server,
  plus `createdb` and `psql` on your PATH. Use a current PostgreSQL 16 client (16.15+
  for the bundled dump's `\restrict` command).

The deterministic workbench needs PostgreSQL but **no AI API key**. Chat needs
at least one of `GROQ_API_KEY` or `GEMINI_API_KEY`; vector search additionally
needs Gemini. With no Gemini key, retrieval falls back to SQL keyword search.

### 1. Clone and install

Run from the repository root:

```bash
git clone https://github.com/abhayjha07/aerocopilot.git
cd aerocopilot
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cp backend/.env.example backend/.env
npm ci --prefix frontend
cp frontend/.env.local.example frontend/.env.local
```

Edit `backend/.env` before starting. For a local database, set `PGUSER` to your
PostgreSQL role (often your OS username), `PGPASSWORD` to its password or blank
for local trust authentication, and keep `PGDATABASE=aerocopilot`. Leave API keys
blank for the deterministic walkthrough. Never commit your `.env` files.
Frontend dependencies use the committed npm lockfile; Python dependencies in
`requirements.txt` are currently unpinned, so future installs may resolve newer versions.

### 2. Create and populate the database

For the default local setup, using the same PostgreSQL role as `backend/.env`:

```bash
# Replace YOUR_DB_ROLE with PGUSER from backend/.env.
createdb -h localhost -p 5432 -U YOUR_DB_ROLE aerocopilot
psql -h localhost -p 5432 -U YOUR_DB_ROLE -d aerocopilot -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector;"
gzip -dc backend/aerocopilot_seed.sql.gz | psql -h localhost -p 5432 -U YOUR_DB_ROLE -d aerocopilot -v ON_ERROR_STOP=1
```

Restore into a **new, empty database**; the dump creates tables and includes
precomputed airfoil coordinates and knowledge embeddings. If `vector` is
unavailable, install pgvector for your PostgreSQL server before retrying.
For a remote database, pass the same connection URI used by `DATABASE_URL` to
`psql` and create the empty database through your database provider first.

Alternatively, skip the dump and run `cd backend && .venv/bin/python seed_airfoils.py`.
The seeder initializes the schema, fetches the UIUC collection from the AeroSandbox
mirror (falling back to the installed AeroSandbox collection), and loads starter
reference documents. Gemini embeddings are optional. Re-embedding is only needed
when deliberately refreshing existing vectors: `cd backend && .venv/bin/python reembed_docs.py`.

### 3. Start and check

```bash
# From the repository root; no chmod step required.
bash start.sh
```

Open [the workbench](http://localhost:3000) and check
[backend health](http://localhost:8000/health). Health should report `status: "ok"`,
`pgvector_enabled: true`, and a nonzero `airfoils_count`. API docs are at
[localhost:8000/docs](http://localhost:8000/docs). Stop both servers with Ctrl+C.

If the launcher reports a database error, check that PostgreSQL is running and
that `backend/.env` matches your connection. For a `DATABASE_URL` connection,
use the manual commands below: the launcher's `pg_isready` probe uses `PGHOST` /
`PGPORT` and does not parse the URI. If the UI says “Backend unavailable,” check
the backend terminal and `NEXT_PUBLIC_API_URL` in `frontend/.env.local`, then
use the header's refresh control after resolving the connection.

Manual launch, in two terminals from the repository root:

```bash
# Terminal 1
cd backend
.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# Terminal 2
cd frontend
npm run dev
```

Docker backend configuration is in [backend/Dockerfile](backend/Dockerfile).

### Short walkthrough: compare two airfoils without AI keys

1. Open the workbench. GOE 506 and S3021 load as a labeled starter comparison
   at Reynolds number 250,000; these are computed predictions, not flight measurements.
2. Click **Compare 2D polars** to inspect lift, drag, and lift-to-drag curves.
3. Enter `naca2412` in the airfoil field and click **Add to comparison**.
   Change the **Re** slider to recompute curves for the active sections.
4. Open **Geometry & .dat** to inspect the section and download its coordinates.
   For a different workflow, **Design a 3D aircraft** opens a prefilled example
   mission brief; edit its inputs and click **Synthesize & Run 3D VLM**.

All results are conceptual model predictions. Review the displayed model limitations
before interpreting a design.

---

## Environment Variables

Documented directly from [backend/.env.example](backend/.env.example), [frontend/.env.local.example](frontend/.env.local.example), [backend/database.py](backend/database.py), and [backend/agent.py](backend/agent.py).

### Backend (`backend/.env`)

| Variable | Purpose | Required? |
|---|---|---|
| `PGHOST` | PostgreSQL server hostname (default `localhost`) | Optional if `DATABASE_URL` set |
| `PGPORT` | PostgreSQL server port (default `5432`) | Optional if `DATABASE_URL` set |
| `PGDATABASE` | Target database name (default `aerocopilot`) | Optional if `DATABASE_URL` set |
| `PGUSER` | PostgreSQL username (default current OS user or placeholder `postgres`) | Optional if `DATABASE_URL` set |
| `PGPASSWORD` | PostgreSQL password (leave blank for local trust/peer auth) | Optional if `DATABASE_URL` set |
| `DATABASE_URL` | Full PostgreSQL DSN (e.g., Neon/Supabase URI with `?sslmode=require`); overrides `PG*` vars | Required for cloud DB / optional locally |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins (defaults to `*` when unset) | Optional |
| `GROQ_API_KEY` | Groq API key for primary chat router (`openai/gpt-oss-20b` chain) | Optional (falls back to Gemini if unset) |
| `GEMINI_API_KEY` | Google Gemini API key (`gemini-embedding-001` 768-dim RAG + Gemini chat fallback chain) | Optional for chat if Groq is configured; required for vector embeddings (SQL keyword fallback works without it) |
| `GROQ_MODEL` | Optional override for primary Groq model ID (default `openai/gpt-oss-20b`) | Optional |
| `GEMINI_MODEL` | Optional override for primary Gemini model ID (default `gemini-3.5-flash-lite`) | Optional |

### Frontend (`frontend/.env.local`)

| Variable | Purpose | Required? |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | Base URL of the FastAPI backend (defaults to `http://localhost:8000`, no trailing slash) | Optional locally / Required on Vercel |

---

## API Reference

All endpoints are exposed by [backend/main.py](backend/main.py) with auto-generated OpenAPI docs at `GET /docs`.

### System & Database

| Method | Path | Purpose | Key Request Params / Body | Response Information |
|---|---|---|---|---|
| `GET` | `/health` | Database connectivity & index counts | None | `HealthResponse` (`status`, `database`, `pgvector_enabled`, `airfoils_count`, `aero_docs_count`) |

### Airfoils & 2D Polars

| Method | Path | Purpose | Key Request Params / Body | Response Information |
|---|---|---|---|---|
| `GET` | `/api/airfoils` | List stored airfoils | Query: `category` (optional), `limit` (`1–10000`, default `100`), `offset` (`>= 0`) | `list[AirfoilSummary]` (`id`, `name`, `max_thickness`, `max_camber`, `category_tags`, `description`, `point_count`) |
| `GET` | `/api/airfoils/{airfoil_name}` | Fetch full airfoil geometry & metadata | Path: `airfoil_name` (DB lookup or dynamic NACA 4/5-digit) | `AirfoilRecord` (`id`, `name`, `max_thickness`, `max_camber`, `coordinates`, `category_tags`, `description`); `404` / `400` on missing/invalid |
| `POST` | `/api/airfoils/upload` | Parse, normalize, & upsert `.dat` airfoil | Multipart form: `file` (Selig/Lednicer `.dat`), optional `name`, `description` | `AirfoilSummary` |
| `GET` | `/api/polar/{airfoil_name}` | Run deterministic NeuralFoil polar sweep | Path: `airfoil_name` (DB or NACA 4/5-digit); Query: `reynolds` (`250000`), `alpha_min` (`-5`), `alpha_max` (`16`), `step` (`0.5`) | `PolarAnalysisResponse` (`alpha`, `cl`, `cd`, `cm`, `cl_cd`, `analysis_confidence`, `summary`, `guardrails`) |

### Wing Sizing, 3D Synthesis, Trade Studies & Exports

| Method | Path | Purpose | Key Request Params / Body | Response Information |
|---|---|---|---|---|
| `POST` | `/api/wing-sizing` | Deterministic wing loading & static thrust sizing | JSON (`WingSizingRequest`): `mtow_kg`, `wingspan_cm`, `chord_cm`, `cruise_speed_ms` | `WingSizingResponse` (`wing_area_m2`, `aspect_ratio`, `wing_loading_g_dm2`, `reynolds_number`, `stall_speed_ms`, `recommended_thrust`, `assumptions`) |
| `POST` | `/api/design/synthesize-3d` | Synthesize 3D aircraft & run AeroSandbox VLM | JSON (`Synthesize3DRequest`): `mission_type`, `mtow_kg`, `max_wingspan_cm`, `cruise_speed_ms`, `stall_speed_ms`, `taper_ratio`, `dihedral_deg`, `altitude_m`, `battery_cells`, `battery_mah`, `prop_efficiency`, `runway_surface`, `cg_pct_mac`, `airfoil_override` | Full 3D synthesis payload (`airfoil_selected`, `sizing`, `propulsion`, `aero_3d`, `spanwise_distribution`, `polar_3d`, `mesh_3d`, `flight_envelope`, `static_margin_thresholds`, `guardrails`) |
| `POST` | `/api/design/trade-study` | Solve Baseline A vs. Variant B side-by-side | JSON (`TradeStudyRequest`): `label_a`, `label_b`, `config_a`, `config_b` | `TradeStudyResponse` (`config_a`, `config_b`, `deltas`, `trade_summary`) |
| `POST` | `/api/design/export-xflr5` | Export XFLR5 v6 XML + `.dat` ZIP bundle | JSON (`Synthesize3DRequest`) | Binary `application/zip` attachment |
| `POST` | `/api/design/export-report` | Generate 7-section PDF engineering report | JSON (`Synthesize3DRequest` or pre-solved 3D payload dict) | Binary `application/pdf` attachment |

### Knowledge Retrieval & AI Co-Pilot

| Method | Path | Purpose | Key Request Params / Body | Response Information |
|---|---|---|---|---|
| `POST` | `/api/ingest` | Ingest `.pdf`, `.md`, or `.txt` into RAG store | Multipart form: `file` | `IngestResponse` (`source_file`, `chunks_stored`, `characters_processed`) |
| `GET` | `/api/knowledge/search` | Hybrid semantic + FTS/ILIKE knowledge query | Query: `q`, `top_k` (`1–20`, default `5`) | `{"query": q, "results": [...]}` ranked by RRF score |
| `POST` | `/api/chat` | Run Multi-LLM tool-calling orchestrator | JSON (`ChatRequest`): `message`, `history`, `provider` (`auto` \| `groq` \| `gemini`) | `ChatResponse` (`reply`, `tool_calls_used`, `visual_payload`, `latency_ms`, `provider_used`, `model_used`, `numeric_grounding_status`) |

---

## Testing and Validation

AeroCopilot enforces physics sanity bounds and response verification across three automated `pytest` suites under [backend/tests/](backend/tests) alongside strict Next.js / TypeScript checks (run the suites below against your configured database):

```bash
# Backend physics, API, numeric grounding, and fallback validation
cd backend
.venv/bin/pytest -v tests/

# Frontend typecheck and production build
cd ../frontend
npm run typecheck && npm run build
```

**Implemented Validation Mechanisms:**
- **Physical Sanity Assertions (`aero_solver.py`, `aircraft_3d_solver.py`):** Rejects non-positive cruise $C_L$, non-positive induced drag $C_{D,i}$, or $C_{D,\text{total}} \le C_{D,i}$.
- **Airfoil & Atmosphere Invariants ([test_aero_validation.py](backend/tests/test_aero_validation.py)):** Verifies symmetric NACA 0012 zero-lift ($|C_l(0^\circ)| < 0.02$), monotonic $C_l(\alpha)$ lift slope over $0^\circ\text{–}6^\circ$, ISA sea-level/altitude density $\rho(h)$, CG-aft static margin monotonicity, surface-dependent takeoff roll monotonicity (`paved < short_grass < long_grass`), invalid airfoil HTTP `404` handling, and all 7 mission presets via FastAPI `TestClient` (`200 OK`, finite values, `25%–33%` CG, `8%–15%` static margin, canonical threshold parity).
- **LLM Guardrails & Fallbacks ([test_agent_guardrails.py](backend/tests/test_agent_guardrails.py)):** Verifies `verify_reply_numbers` passes grounded numeric answers with unit conversions, detects fabricated metrics (e.g., `L/D = 99.4`), exercises single-retry self-correction and persistent-mismatch notice flagging, checks startup missing-model warning logs, and tests HTTP `404` fallback telemetry logging.
- **API Route & Schema Regression Suite ([test_api_routes.py](backend/tests/test_api_routes.py)):** Verifies mocked `GET /api/airfoils/{airfoil_name}` `200` `AirfoilRecord` serialization, `404` on `AirfoilNotFoundError`, `400` on `ValueError`, and unique route registration across all FastAPI routes (ensuring exactly one `POST /api/design/trade-study`).
- **Note on Test Scope:** Physics integration tests run against the local PostgreSQL `aerocopilot` database (`TestClient`), while LLM chat loop tests and route regression tests use deterministic local/mocked helpers without external API or live DB dependencies.

---

## Engineering Limitations

AeroCopilot is designed strictly for **conceptual and preliminary aircraft sizing, educational exploration, and configuration trade studies**. It is **not** a substitute for:

- High-fidelity RANS / LES Computational Fluid Dynamics (CFD).
- Structural Finite Element Analysis (FEA), aeroelastic flutter, or composite/spar load sizing.
- Wind-tunnel aerodynamic validation.
- Physical prototype bench thrust / ground-handling tests.
- Flight testing or certified flight-safety / airworthiness sign-off.

Specific solver approximations documented in the codebase (`aircraft_3d_solver.py`, `report_generator.py`, `Aircraft3DStudio.tsx`):
- **Inviscid Thin-Surface 3D VLM:** `AeroSandbox` `VortexLatticeMethod` omits fuselage parasitic and interference drag, wing-body junctions, landing gear drag, and 3D boundary-layer flow separation (parasitic drag outside the wing relies on a simplified wetted-area term).
- **2D Polar Stall & Drag Extrapolation:** Stall angle ($C_{l,\max}$) and viscous profile drag ($C_{d,0}$) are taken from 2D `NeuralFoil` predictions at MAC Reynolds number and do not resolve 3D spanwise stall progression, cross-flow pumping, or compressibility/Mach effects.
- **1st-Order Flight-Envelope Models:** Ground takeoff roll uses fixed average lift ($C_L = 0.35$), constant rolling friction ($\mu \in \{0.04, 0.10, 0.20\}$), and `0.85x` static thrust; climb rate assumes `0.70x` static thrust lapse; endurance/range assume constant drivetrain efficiency and `80%` usable battery capacity without voltage sag or thermal derating.
- **Mission-Calibrated Inertial Simplification:** Component weight-and-balance buildup is lumped by default into percentage MAC offsets (`29%–31% MAC`) rather than CAD inertia tensors.

---

## Repository Structure

```text
aerocopilot/
├── README.md                       # Main technical documentation
├── start.sh                        # Executable one-command launcher (Postgres check + FastAPI + Next.js)
├── docs/
│   ├── DEVELOPMENT.md             # Contributor guidance and validation standards
│   └── images/
│       ├── dashboard.png           # Application dashboard screenshot
│       ├── aerodynamic-analysis.png# Spanwise lift & 3D VLM polar screenshot
│       └── aircraft-design.png     # Normalized airfoil geometry & .dat view screenshot
├── backend/
│   ├── Dockerfile                  # Non-root production container image (Port 7860 / $PORT)
│   ├── .dockerignore               # Container build exclusions
│   ├── .env.example                # Backend & database configuration template
│   ├── requirements.txt            # Python backend & solver dependencies
│   ├── aerocopilot_seed.sql.gz     # Pre-seeded PostgreSQL + pgvector dump (2,156 airfoils, 20 docs)
│   ├── main.py                     # FastAPI application entrypoint, CORS, lifespan & REST endpoints
│   ├── models.py                   # SQL DDL schemas & Pydantic v2 API models
│   ├── database.py                 # PostgreSQL + pgvector connection pool/context & migrations
│   ├── aero_solver.py              # NeuralFoil 2D solver, dynamic NACA 4/5-digit generator, .dat parser, sizing
│   ├── aircraft_3d_solver.py       # AeroSandbox 3D VLM synthesizer, flight envelope, XFLR5 ZIP & trade study
│   ├── guardrails.py               # Canonical static margin thresholds & 2D/3D sanity diagnostics
│   ├── report_generator.py         # 7-section ReportLab engineering PDF generator
│   ├── rag_engine.py               # gemini-embedding-001 (768d) + pgvector + tsvector/ILIKE Hybrid RAG
│   ├── reembed_docs.py             # Idempotent CLI utility to re-embed aero_docs with Gemini
│   ├── seed_airfoils.py            # UIUC airfoil collection parser & batch PostgreSQL seeder
│   ├── agent.py                    # Groq/Gemini router, startup model validator, fallback logs & numeric verifier
│   ├── knowledge_docs/             # Starter aerodynamics Markdown reference corpus (5 files)
│   └── tests/
│       ├── test_aero_validation.py # 2D/3D aerodynamics, ISA, static margin, runway & API tests
│       ├── test_agent_guardrails.py# Post-reply numeric grounding, startup check & fallback tests
│       └── test_api_routes.py      # Deterministic API route, AirfoilRecord schema & duplicate checks
└── frontend/
    ├── .env.example                # Frontend API base URL template
    ├── .env.local.example          # Local Next.js API base URL template
    ├── next.config.ts              # Next.js React strict-mode configuration
    ├── package.json                # Node dependencies & typecheck/build scripts
    ├── tsconfig.json               # TypeScript compiler configuration
    └── src/
        ├── app/                    # Next.js App Router layout, page shell & Tailwind CSS
        ├── lib/
        │   ├── api.ts              # Typed Fetch API client backed by NEXT_PUBLIC_API_URL
        │   └── types.ts            # Shared TypeScript interfaces matching backend schemas
        └── components/
            ├── TopNav.tsx          # Header, live DB/KB telemetry pill & upload modal triggers
            ├── ChatPanel.tsx       # Co-Pilot UI, provider selector, tool-call inspector & latency badges
            ├── AeroCanvas.tsx      # Split-pane right canvas tabs, 2D polars, airfoil geometry & sizing
            ├── Aircraft3DStudio.tsx# 3D VLM viewport, live CG/battery/runway controls & limitations box
            ├── TradeStudyPanel.tsx # Baseline A vs. Variant B comparative matrix & spanwise overlay
            ├── GuardrailsPanel.tsx # Flight-readiness pass/warn/fail diagnostics panel
            ├── PlotlyChart.tsx     # Responsive Plotly WebGL/SVG wrapper
            ├── UploadModals.tsx    # Custom .dat airfoil & PDF/MD knowledge upload dialogs
            └── ui/                 # Minimal monochrome UI primitives
```

---

## Future Improvements

The following enhancements are planned or potential next directions and are **not** currently implemented:

- **Lateral-Directional VLM Derivatives:** Enable `beta`, `p`, and `r` derivatives in `run_with_stability_derivatives` to compute weathercock stability ($C_{n\beta}$) and dihedral effect ($C_{l\beta}$) deterministically.
- **Longitudinal Trim & Elevator Sizing:** Solve required cruise elevator deflection $\delta_e$ ($C_m = 0$) and calculate trim drag penalties directly.
- **Charts Embedded in PDF Reports & `.stl`/`.obj` Mesh Export:** Embed static plots ($C_l(y)$, 3D $C_L/\alpha$, airfoil cross-sections) into generated PDFs and add watertight 3D `.stl` mesh exports alongside XFLR5 XML.
- **Saved Design Persistence & CI Automation:** Store design snapshots/trade studies in PostgreSQL and add a GitHub Actions workflow running `pytest` (with a `pgvector` service container) plus `npm run typecheck && npm run build` on every pull request.

---

## Conclusion

**AeroCopilot** demonstrates how deterministic scientific computing and modern LLM orchestration can reinforce each other cleanly when clear architectural boundaries are enforced: **Next.js** provides responsive engineering visualization, **FastAPI + PostgreSQL/`pgvector`** manages airfoil geometry and hybrid retrieval, **NeuralFoil + AeroSandbox VLM** preserve physical correctness, and the **Groq/Gemini Co-Pilot + numeric grounding verifier** translates human mission intent into reproducible aerodynamic trade studies.

- **Repository:** [https://github.com/abhayjha07/aerocopilot](https://github.com/abhayjha07/aerocopilot)
- **Contributor Guide:** [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
