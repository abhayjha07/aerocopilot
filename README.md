# AeroCopilot

**AeroCopilot** — *Deterministic Computational Aerodynamics & AI-Assisted Conceptual Aircraft Design Workbench*  
Repository: [https://github.com/abhayjha07/aerocopilot](https://github.com/abhayjha07/aerocopilot)

---

## Project Overview

**AeroCopilot** is a local-first aerodynamic analysis, airfoil selection, and 3D conceptual aircraft design workstation built for macOS (Apple Silicon). Its core engineering guarantee is **zero hallucinated physics**: LLMs never invent aerodynamic coefficients or sizing figures—every metric is computed deterministically in Python via [`neuralfoil`](https://github.com/peterdsharpe/NeuralFoil), [`aerosandbox`](https://github.com/peterdsharpe/AeroSandbox) Vortex Lattice Method (VLM), and standard flight-mechanics equations, backed by post-reply numeric grounding verification.

---

## Stark Monochrome Avionics UI & Features

Designed with a precision **Stark Monochrome Avionics** aesthetic (`#000000` shell, `#09090B` / `#141417` surfaces, neutral `#222226` 1px hairlines, semantic `PASS`/`WARN`/`FAIL` telemetry indicators, `Inter` + `JetBrains Mono` with `tabular-nums`):

- **Resizable Split-Pane Workbench:** Drag-captured copilot chat pane + interactive telemetry & Plotly visualization studio (`2D Polars`, `Airfoil Shapes`, `Wing Sizing`, and `3D VLM Studio`).
- **3D Aircraft Synthesis Studio (7 Mission Presets):** Parametric synthesis & VLM analysis across `cargo_lifter`, `endurance_glider`, `trainer`, `aerobatic`, `sae_aero_regular`, `fpv_mapping_uav`, and `stol_utility` with live airframe + CG + Neutral Point 3D viewport, spanwise lift distribution ($C_l(y)$), and 3D VLM polar sweeps.
- **Interactive Flight-Envelope Controls:** Live CG (`% MAC`) & Static Margin slider with instantaneous stability status updates, live LiPo pack (`3S`/`4S`/`6S`, `mAh`, prop efficiency) recalculation, ISA altitude air density $\rho(h)$, and **Runway Surface** friction selection (`Paved` $\mu=0.04$, `Short Grass` $\mu=0.10$, `Long Grass` $\mu=0.20$).
- **Baseline A vs Variant B Trade Study Matrix:** Side-by-side 3D VLM configuration comparisons (e.g., comparing airfoils via `airfoil_override`, wingspans, batteries, or runway surfaces) with signed performance deltas and overlaid spanwise lift curves.
- **CAD & Engineering Exports:** One-click **XFLR5 ZIP** (`plane.xml` + `.dat` airfoils + import guide) and structured 7-section **PDF Engineering Report** generation.
- **Custom Airfoils & Knowledge Ingestion:** Upload UIUC/XFLR5 `.dat` coordinates (`POST /api/airfoils/upload`) and `.pdf`/`.md`/`.txt` aerodynamics references (`POST /api/ingest`) directly from the top navigation bar.
- **Multi-LLM Latency Telemetry Badge:** Real-time per-turn breakdown of deterministic tool execution time, LLM latency, active provider/model (`Groq` primary + `Gemini` automatic fallback), and numeric grounding status.

---

## Architecture & Tech Stack

### Backend (`/backend`)
- **API & Validation:** FastAPI, Uvicorn, Pydantic v2 (`main.py`, `models.py`)
- **2D Polar & Sizing Engine (`aero_solver.py`):**
  - Deterministic `NeuralFoil` (`model_size="xlarge"`) viscous polar sweeps with bounded in-memory LRU caching (`_POLAR_CACHE`)
  - Analytical **NACA 4-digit & 5-digit** generator persisted automatically into PostgreSQL
  - ISA atmosphere model ($\rho(h), \nu(h), T(h)$), Reynolds calculation, wing loading, and `.dat` parser
- **3D VLM Solver & Guardrails (`aircraft_3d_solver.py`, `guardrails.py`, `report_generator.py`):**
  - Full-span `AeroSandbox` `VortexLatticeMethod` solving cruise trim $\alpha$, 3D $C_L$, induced drag $C_{D,i}$, pitching moment derivative $dC_m/d\alpha$, neutral point $x_{\text{NP}}$, and mission-calibrated CG/Static Margin (`8%–15% MAC`)
  - Single canonical `STATIC_MARGIN_THRESHOLDS` table (`UNSTABLE <5%`, `SENSITIVE 5–8%`, `NOMINAL 8–20%`, `NOSE-HEAVY >20%`) enforced in guardrails and streamed to the frontend
  - Takeoff ground roll (`paved`/`short_grass`/`long_grass`), LiPo endurance/range, XFLR5 bundle builder, and ReportLab 7-section PDF report builder
- **Hybrid RAG Storage (`database.py`, `seed_airfoils.py`, `rag_engine.py`, `reembed_docs.py`):**
  - PostgreSQL + `pgvector` (`VECTOR(768)` HNSW index) + PostgreSQL `tsvector` GIN full-text & SQL `ILIKE` keyword search fused via Reciprocal Rank Fusion (RRF)
  - Lightweight Google `gemini-embedding-001` API (`output_dimensionality=768`, zero local PyTorch/transformers footprint for 512 MB cloud tiers) with idempotent `aero_docs` re-embedding (`reembed_docs.py`) and automatic SQL `ILIKE` fallback if offline
- **Multi-LLM Orchestrator & Verifier (`agent.py`):**
  - Groq primary + Gemini automatic fallback across deterministic function-calling tools
  - Startup catalog validation (`validate_configured_models`) checking every Groq & Gemini model ID against live provider APIs
  - Structured `[fallback]` exception logging (`provider`, `failed_model`, `http_status`, `exc`, `detail`, `next_model`)
  - Deterministic post-reply `verify_reply_numbers` verifier with automatic single-retry correction and `numeric_grounding_status` tracking

### Frontend (`/frontend`)
- Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, `lucide-react`, `react-markdown`, `plotly.js-dist-min`

---

## Quick Start (`./start.sh`)

### Prerequisites
- Python 3.12+ (tested on Python 3.14)
- Node.js 20+ & `npm`
- Local PostgreSQL with `pgvector` enabled (`brew install postgresql@16 pgvector`)

### 1. Clone, Install, & Seed Database
```bash
git clone https://github.com/abhayjha07/aerocopilot.git
cd aerocopilot

# Create PostgreSQL database and enable pgvector
createdb aerocopilot
psql -d aerocopilot -c "CREATE EXTENSION IF NOT EXISTS vector;"

# Set up backend virtual environment
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Configure environment variables (add your Groq / Gemini API keys & DB settings)
cp .env.example .env

# Seed the UIUC airfoil database & starter knowledge docs
.venv/bin/python seed_airfoils.py

# Install frontend packages & copy frontend env template
cd ../frontend
npm install
cp .env.local.example .env.local
cd ..
```

### 2. Launch Full Stack with One Command
```bash
chmod +x start.sh
./start.sh
```
`./start.sh` verifies PostgreSQL is running, starts FastAPI (`http://localhost:8000`) and Next.js (`http://localhost:3000`), and cleanly shuts down both child processes on `Ctrl+C`.

---

## Verification & Test Suite (18/18 Passing)

All physics invariants, API routes, numeric grounding checks, startup model catalog checks, and fallback paths are verified with `pytest`:

```bash
cd backend
.venv/bin/pytest -v tests/
```
Verified test modules (`18 passed` — `18/18`):
- `tests/test_aero_validation.py` (`13 passed`): NACA 0012 zero-lift & monotonic $C_l(\alpha)$, ISA sea-level/altitude density $\rho(h)$, CG-aft static margin monotonicity & canonical thresholds, surface-dependent takeoff roll monotonicity (`paved < short_grass < long_grass`), invalid airfoil HTTP `404`, and all 7 mission presets via `TestClient` (HTTP `200`, zero `NaN`/`Inf`, `25–33%` CG, `8–15%` SM, physical sanity bounds).
- `tests/test_agent_guardrails.py` (`5 passed`): grounded reply verification with benign tokens & unit conversions, detection of fabricated metrics (`L/D = 99.4`), single-retry correction loop recovery, persistent-hallucination warning flagging, startup invalid model warning, and structured fallback logging.

Frontend strict TypeScript check and Next.js production build:
```bash
cd frontend
npm run typecheck && npm run build
```

---

## Model Limitations (Conceptual Design Only)

AeroCopilot is built strictly for **conceptual aircraft sizing, preliminary stability intuition, and configuration trade studies**—never for structural design, flight-critical certification, or safety-of-flight sign-off without wind-tunnel, high-fidelity RANS CFD, structural load, and flight testing:

1. **Inviscid Thin-Surface 3D VLM:** `AeroSandbox` `VortexLatticeMethod` computes circulation assuming inviscid, attached, incompressible potential flow over thin lifting surfaces. Fuselage parasitic/interference drag, wing-body fairing losses, landing gear drag, and 3D boundary-layer separation are omitted (tail/fuselage parasitic drag uses a first-order wetted-area approximation).
2. **2D Polar Extrapolation for Stall & Profile Drag:** Stall angle, $C_{l,\max}$, and viscous profile drag $C_{d,0}$ are approximated from 2D `NeuralFoil` neural-surrogate polars evaluated at the wing MAC Reynolds number. The 3D solver does not capture 3D cross-flow separation, spanwise boundary-layer pumping, tip-vortex-induced stall, or compressibility/Mach effects.
3. **1st-Order Performance & Propulsion Models:** Ground takeoff roll estimates assume a constant average lift coefficient ($C_L = 0.35$), constant surface rolling friction ($\mu \in \{0.04, 0.10, 0.20\}$), and $0.85 \times T_{\text{static}}$; excess-power climb rate assumes $0.70 \times T_{\text{static}}$ climb lapse; LiPo endurance and range assume constant drivetrain efficiency and 80% usable capacity without dynamic voltage sag or thermal derating.
4. **Assumed Rigid Airframe & Simplified Inertial/CG Model:** Aeroelastic wing twist/bending and mass-buildup weight distribution are not modeled; the CG location defaults to a mission-calibrated percentage of MAC (`29%–31% MAC`) for parametric exploration.
