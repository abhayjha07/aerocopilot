# AeroCopilot — Project Specification & Architecture

## 1. Overview

**AeroCopilot** is a local-first Computational Aerodynamics & RC Aircraft Design Workbench built specifically for macOS (Apple Silicon, 16 GB RAM). It pairs deterministic NeuralFoil & flight-mechanics solvers with a full 1,600+ UIUC airfoil PostgreSQL/`pgvector` database, on-the-fly analytical NACA 4/5-digit generation, local Hybrid RAG (`BAAI/bge-base-en-v1.5` + `pgvector` + `tsvector` RRF), and a Gemini Function-Calling orchestrator.

### Core Engineering Principle
> **Zero Hallucinated Physics:** An LLM must **never** guess, estimate, or fabricate aerodynamic coefficients ($C_l$, $C_d$, $C_m$, $L/D$, stall angles, Reynolds numbers, or wing sizing metrics). Every numerical aerodynamic output is computed deterministically in Python via `neuralfoil` and standard flight-mechanics equations.

---

## 2. Target Environment & Constraints

- **Platform:** macOS on Apple Silicon (`arm64`, 16 GB unified memory).
- **Native Execution Only:** Zero Windows-only binaries (no Wine, no `XFLR5.exe`, no `.NET` shims).
- **Aerodynamic Engine:** [`neuralfoil`](https://github.com/peterdsharpe/NeuralFoil) (pure NumPy/SciPy neural surrogate trained on XFoil polars across low-to-moderate Reynolds numbers typical of RC aircraft and UAVs).
- **Local Embeddings:** `BAAI/bge-base-en-v1.5` (768-dim) via `sentence-transformers` running offline on Apple Silicon.
- **Database:** Local PostgreSQL 16 with `pgvector` (`VECTOR(768)`, HNSW cosine indexes) and `tsvector` GIN full-text search indexes.
- **LLM Orchestrator:** Google Gemini (`gemini-2.5-flash`) via `google-genai` native Function Calling.

---

## 3. Repository Structure

```text
aerocopilot/
├── PROJECT_SPEC.md          # Architecture, constraints, and component specification
├── backend/                 # Deterministic physics API, Hybrid RAG, and agent orchestrator
│   ├── requirements.txt     # Python dependencies
│   ├── .env.example         # Local PostgreSQL & GEMINI_API_KEY configuration template
│   ├── database.py          # PostgreSQL + pgvector connection, migrations, & indexes
│   ├── models.py            # SQL DDL schemas & Pydantic API/domain models
│   ├── seed_airfoils.py     # Full UIUC GitHub mirror seeder (1,600–2,100+ airfoils + tags + BGE embeddings)
│   ├── aero_solver.py       # NeuralFoil polar solver, dynamic NACA 4/5-digit generator, .dat uploader, & wing sizing
│   ├── rag_engine.py        # Local BAAI/bge-base-en-v1.5 embeddings, ingestion, & Hybrid Search (RRF)
│   ├── agent.py             # Gemini 2.5 Flash 5-tool deterministic aerodynamics orchestrator
│   ├── knowledge_docs/      # Starter aerodynamics reference documents ingested into aero_docs
│   └── main.py              # FastAPI application exposing solver, RAG, upload, & chat endpoints
└── frontend/                # Web UI workspace (planned interactive airfoil & polar dashboard)
    └── README.md            # Planned frontend stack and integration notes
```

---

## 4. Backend Architecture (`/backend`)

### 4.1 Database Schema (`database.py` & `models.py`)
PostgreSQL database (`aerocopilot`) with `CREATE EXTENSION IF NOT EXISTS vector;`:

1. **`airfoils`**
   - `id`: `SERIAL PRIMARY KEY`
   - `name`: `TEXT UNIQUE NOT NULL` (canonical lowercase identifier, e.g., `goe506`, `s3021`, `naca23012`)
   - `max_thickness`: `DOUBLE PRECISION NOT NULL` (fraction of chord)
   - `max_camber`: `DOUBLE PRECISION NOT NULL` (fraction of chord)
   - `coordinates`: `JSONB NOT NULL` (unit-chord normalized `[x, y]` array in counterclockwise Selig order)
   - `description`: `TEXT` (generated aerodynamic & geometric summary)
   - `category_tags`: `TEXT[] NOT NULL DEFAULT ARRAY['general']::TEXT[]` (`symmetrical`, `high-lift`, `low-reynolds`, `glider`, `reflex`, `general`)
   - `embedding`: `VECTOR(768)` (indexed via HNSW cosine ops; paired with `tsvector` GIN index)

2. **`aero_docs`**
   - `id`: `SERIAL PRIMARY KEY`
   - `source_file`: `TEXT NOT NULL`
   - `chunk_text`: `TEXT NOT NULL` (indexed via `to_tsvector('english', chunk_text)` GIN index)
   - `embedding`: `VECTOR(768)` (indexed via HNSW cosine ops)

### 4.2 Full UIUC Seeder & Dynamic NACA (`seed_airfoils.py` & `aero_solver.py`)
- Pulls the full UIUC Airfoil Coordinates collection (`~1,600–2,174` `.dat` files) from an open GitHub mirror (`peterdsharpe/AeroSandbox`, with bundled offline fallback), parses Selig & Lednicer formats, normalizes unit chord `[0, 1]`, auto-classifies category tags, generates 768-dim BGE embeddings, and batch-upserts into PostgreSQL.
- Dynamically generates analytical **NACA 4-digit** (e.g. `NACA 6412`, `NACA 0009`) and **NACA 5-digit** (e.g. `NACA 23012`, `NACA 23112`) airfoils on-the-fly if absent from PostgreSQL, persists them, and evaluates with `neuralfoil`.
- Exposes `POST /api/airfoils/upload` for custom `.dat` files (e.g., XFLR5 or UIUC exports).

### 4.3 Local Hybrid RAG (`rag_engine.py`)
- Uses `BAAI/bge-base-en-v1.5` locally via `sentence-transformers` for zero-cost offline 768-dim embeddings.
- Combines pgvector cosine similarity with PostgreSQL `tsvector` keyword ranking via **Reciprocal Rank Fusion (RRF, $k=60$)**.
- Exposes `POST /api/ingest` for `.pdf`, `.md`, and `.txt` files and auto-seeds starter aerodynamics reference docs (`knowledge_docs/`).

### 4.4 Deterministic Tool-Calling Agent (`agent.py`)
- Powered by `google-genai` (`gemini-2.5-flash`) with 5 deterministic Python tools:
  1. `search_airfoils(query, max_thickness_range, min_camber)`
  2. `compare_airfoils(airfoil_names, reynolds)`
  3. `recommend_airfoil(mtow_kg, wingspan_cm, chord_cm, mission_type)`
  4. `calculate_wing_sizing(mtow_kg, wingspan_cm, chord_cm, cruise_speed_ms)`
  5. `search_aero_knowledge(query)`
- `POST /api/chat` returns `{"reply", "tool_calls_used", "visual_payload": {"airfoils", "polars", "sizing"}}`.
