# AeroCopilot

**AeroCopilot** is a local-first Computational Aerodynamics & RC/UAV Conceptual Design Workbench built for macOS (Apple Silicon). It combines deterministic `NeuralFoil` 2D airfoil analysis and `AeroSandbox` 3D Vortex Lattice Method (VLM) flight-mechanics solvers with a PostgreSQL + `pgvector` airfoil & knowledge Hybrid RAG database, a Multi-LLM tool-calling orchestrator (Groq primary + Gemini automatic fallback with post-reply numeric grounding verification), and a Stark Monochrome Next.js workbench.

---

## Core Architecture & Stack

### Backend (`/backend`)
- **Framework:** FastAPI + Uvicorn + Pydantic (`main.py`, `models.py`)
- **2D Polar & Wing Sizing Solver (`aero_solver.py`):**
  - Deterministic [`neuralfoil`](https://github.com/peterdsharpe/NeuralFoil) (`model_size="xlarge"`) polars cached in an in-memory LRU cache (`_POLAR_CACHE`)
  - Analytical on-the-fly **NACA 4-digit & 5-digit** generator persisted into PostgreSQL
  - ISA atmosphere model ($\rho(h), \nu(h), T(h)$), Reynolds computation, wing area/loading, and custom UIUC/XFLR5 `.dat` upload parser
- **3D VLM Synthesis, Stability & Trade Studies (`aircraft_3d_solver.py` & `guardrails.py`):**
  - Full-span `AeroSandbox` `VortexLatticeMethod` solving cruise $\alpha$, 3D $C_L$, induced drag $C_{D,i}$, pitching moment slope $dC_m/d\alpha$, neutral point $x_{\text{NP}}$, and spanwise lift distribution across 7 mission presets (`cargo_lifter`, `endurance_glider`, `trainer`, `aerobatic`, `sae_aero_regular`, `fpv_mapping_uav`, `stol_utility`)
  - Canonical static margin thresholds (`UNSTABLE <5%`, `SENSITIVE 5–8%`, `NOMINAL 8–20%`, `NOSE-HEAVY >20%`) evaluated in `guardrails.py` and shared directly with the frontend
  - Surface-aware ground takeoff roll (`paved` $\mu=0.04$, `short_grass` $\mu=0.10$, `long_grass` $\mu=0.20$), LiPo pack endurance/range estimation, XFLR5 XML/`.dat` ZIP export (`build_xflr5_zip_bundle`), side-by-side Baseline A vs Variant B trade studies, and ReportLab PDF engineering reports (`report_generator.py`)
- **Hybrid RAG Database (`database.py`, `seed_airfoils.py`, `rag_engine.py`):**
  - PostgreSQL + `pgvector` (`VECTOR(768)` HNSW index) + `tsvector` GIN full-text search fused via Reciprocal Rank Fusion (RRF)
  - Local `BAAI/bge-base-en-v1.5` embeddings (`sentence-transformers`) warmed on API startup
- **Tool-Calling Co-Pilot & Guardrails (`agent.py`):**
  - Groq primary router + automatic Gemini fallback with live startup model catalog validation (`validate_configured_models`), structured fallback logging, and post-reply deterministic numeric grounding verification (`verify_reply_numbers`)

### Frontend (`/frontend`)
- **Framework:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS v4
- **Visualization:** Interactive `plotly.js-dist-min` 2D polar comparisons, airfoil overlays, spanwise lift distributions, and 3D VLM aircraft/CG/NP geometry meshes
- **Workbench UI:** Resizable split-pane chat + telemetry studio (`Inter` & `JetBrains Mono` with `tabular-nums`), interactive live CG/Static Margin slider, live battery & runway surface controls, Trade Study matrix, `.dat` & `.pdf`/`.md` upload workflows, XFLR5 ZIP download, and 1-click PDF engineering report export

---

## Setup & Local Development

### Prerequisites
- Python 3.12+ (tested on Python 3.14)
- Node.js 20+ & `npm`
- Local PostgreSQL with `pgvector` extension enabled

### 1. Database & Backend Setup
```bash
# Create PostgreSQL database and enable pgvector (adjust user/host if needed)
createdb aerocopilot
psql -d aerocopilot -c "CREATE EXTENSION IF NOT EXISTS vector;"

# Configure Python virtual environment
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Configure environment variables
cp .env.example .env
# Edit backend/.env to set GEMINI_API_KEY, optional GROQ_API_KEY, and Postgres settings
```

Seed the UIUC airfoil database & starter knowledge documents:
```bash
cd backend
.venv/bin/python seed_airfoils.py
```

Start the FastAPI backend:
```bash
cd backend
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### 2. Frontend Setup
```bash
cd frontend
npm install
# Optional: set NEXT_PUBLIC_API_URL in .env.local (defaults to http://localhost:8000)
npm run dev
```
Open `http://localhost:3000`.

### 3. Running Validation Tests & Typechecks
```bash
# Backend physics, API, numeric grounding, and fallback validation tests
cd backend
.venv/bin/pytest -v tests/

# Frontend strict typecheck & production build
cd frontend
npm run typecheck && npm run build
```

---

## Model Limitations (Conceptual Design Only)

AeroCopilot is designed strictly for **conceptual aircraft sizing, preliminary stability intuition, and configuration trade studies**—never for structural design, flight-critical certification, or safety-of-flight sign-off without wind-tunnel, high-fidelity RANS CFD, structural load, and flight testing:

1. **Inviscid Thin-Surface 3D VLM:** `AeroSandbox` `VortexLatticeMethod` computes circulation assuming inviscid, attached, incompressible potential flow over thin lifting surfaces. Fuselage parasitic/interference drag, wing-body fairing losses, landing gear drag, and 3D boundary-layer separation are omitted (tail/fuselage parasitic drag uses a first-order wetted-area approximation).
2. **2D Polar Extrapolation for Stall & Profile Drag:** Stall angle, $C_{l,\max}$, and viscous profile drag $C_{d,0}$ are approximated from 2D `NeuralFoil` neural-surrogate polars evaluated at the wing MAC Reynolds number. The 3D solver does not capture 3D cross-flow separation, spanwise boundary-layer pumping, tip-vortex-induced stall, or compressibility/Mach effects.
3. **1st-Order Performance & Propulsion Models:** Ground takeoff roll estimates assume a constant average lift coefficient ($C_L = 0.35$), constant surface rolling friction ($\mu \in \{0.04, 0.10, 0.20\}$), and $0.85 \times T_{\text{static}}$; excess-power climb rate assumes $0.70 \times T_{\text{static}}$ climb lapse; LiPo endurance and range assume constant drivetrain efficiency and 80% usable capacity without dynamic voltage sag or thermal derating.
4. **Assumed Rigid Airframe & Simplified Inertial/CG Model:** Aeroelastic wing twist/bending and mass-buildup weight distribution are not modeled; the CG location defaults to a mission-calibrated percentage of MAC (`29%–31% MAC`) for parametric exploration.
