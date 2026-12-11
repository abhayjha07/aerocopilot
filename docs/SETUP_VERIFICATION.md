# Clean-checkout setup verification

Verified on 11 December 2026 from `5622bc778a39a0c2aba529e15a1d97dede34433c`.
The starting checkout was clean. No application code or setup commands needed a
fix. The README's version list was stale and confused the Python pgvector client
version with the server extension version; those documentation claims were corrected.

## Isolation and runtime

A local Git clone with `--no-hardlinks --no-checkout` supplied only tracked files,
then explicitly checked out the requested commit. No original `.env`, `.venv`,
`node_modules`, or `.next` was copied. Python used a newly created virtual
environment and `--no-cache-dir`; npm used a new empty cache directory.
A separate empty database `aerocopilot_readme_5622bc7` protected the existing
application database. PostgreSQL itself and the system runtimes were reused.

- Platform: macOS / Darwin arm64.
- Python: 3.14.3; pip: 25.3.
- Node.js: v26.6.0; npm: 11.18.0.
- PostgreSQL server and psql: 16.15 (Homebrew).
- PostgreSQL `vector` extension: 0.8.7; Python `pgvector`: 0.5.1.
- Next.js: 15.5.29; React / React DOM: 19.3.1; TypeScript: 5.9.3.
- Tailwind CSS / PostCSS plugin: 4.3.5; Plotly: 2.35.3; vgpu: 0.6.0.
- FastAPI: 0.167.0; Uvicorn: 0.56.0; Pydantic: 2.14.4.
- AeroSandbox: 4.2.10; NeuralFoil: 0.3.3; NumPy: 2.5.5; SciPy: 1.18.1.
- Groq: 1.7.0; google-genai: 3.9.0. Both API keys were blank.

## Exact setup commands

These commands were run on this host. The absolute source path and PostgreSQL
role are host-specific. The alternative database name is the only setup
configuration change from the README's local defaults. Redirected logs live
outside the checkout; they contain install / restore output, not configuration secrets.

```bash
git clone --no-hardlinks --no-checkout /Users/abhaykumarjha/.gemini/antigravity/scratch/aerocopilot /private/tmp/aerocopilot-readme-5622bc7
git -C /private/tmp/aerocopilot-readme-5622bc7 checkout -b codex/readme-verification 5622bc7
git -C /private/tmp/aerocopilot-readme-5622bc7 status --short
cd /private/tmp/aerocopilot-readme-5622bc7
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install --no-cache-dir -r backend/requirements.txt > /private/tmp/aerocopilot-python-install.log 2>&1
npm ci --prefix frontend --cache /private/tmp/aerocopilot-readme-npm-cache > /private/tmp/aerocopilot-npm-install.log 2>&1
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
python3 - <<'ENV'
from pathlib import Path
p=Path('backend/.env');p.write_text(p.read_text().replace('PGDATABASE=aerocopilot','PGDATABASE=aerocopilot_readme_5622bc7'))
ENV
createdb -h localhost -p 5432 -U abhaykumarjha aerocopilot_readme_5622bc7
psql -h localhost -p 5432 -U abhaykumarjha -d aerocopilot_readme_5622bc7 -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector;"
gzip -dc backend/aerocopilot_seed.sql.gz | psql -h localhost -p 5432 -U abhaykumarjha -d aerocopilot_readme_5622bc7 -v ON_ERROR_STOP=1 > /private/tmp/aerocopilot-db-restore.log 2>&1
backend/.venv/bin/python -m pip check
```

The dump restored successfully: 2,156 airfoils and 20 knowledge chunks.
`pip check` reported no broken requirements. npm installed 164 packages and
reported 4 audit findings (1 moderate, 3 high), plus install-script warnings for
`@vgpu/adapter-node` and `webgpu`. Neither prevented the browser workflow or build;
no dependency upgrades or script approvals were applied.

## Checks and app launch

Before starting the development server:

```bash
cd /private/tmp/aerocopilot-readme-5622bc7/frontend
npm run typecheck && npm run build
```

Both passed. Then, in one terminal:

```bash
cd /private/tmp/aerocopilot-readme-5622bc7
bash start.sh
```

The launcher confirmed PostgreSQL and started FastAPI on port 8000 and Next.js
on port 3000. Backend startup completed with blank AI keys. In another terminal:

```bash
cd /private/tmp/aerocopilot-readme-5622bc7/backend
.venv/bin/pytest -q tests/
```

Result: **22 passed in 11.82s**.

Health and solver checks, from the isolated checkout root:

```bash
curl --fail --silent http://localhost:8000/health
curl --fail --silent 'http://localhost:8000/api/polar/naca2412?reynolds=250000' > /private/tmp/aerocopilot-naca2412-250k.json
```

Health returned `status: "ok"`, database `aerocopilot_readme_5622bc7`,
`pgvector_enabled: true`, 2,156 airfoils and 20 documents.

## Browser walkthrough

1. Opened `http://localhost:3000`. GOE506 and S3021 loaded at Re 250,000.
2. Clicked **Compare 2D polars**; verified the 2D Polars tab was selected.
3. Entered `naca2412` and clicked **Add to comparison**. The active list,
   chart legends and results table all included NACA2412 alongside both starters.
4. At Re 250,000, NACA2412 had 43 alpha samples: maximum Cl 1.344504,
   stall alpha 14.5 degrees, maximum L/D 71.858175, best-L/D alpha 6 degrees,
   and zero-lift alpha -2.143 degrees. The API and displayed rounded values agreed.
5. Pressed Right Arrow on the Re slider to reach 260,000. All three chart legends
   and results rows updated. NACA2412 then displayed max Cl 1.347 and max L/D 72.71.
6. Opened **Geometry & .dat** and verified the NACA2412 geometry heading.

These are solver predictions, not flight measurements. The UI download, optional
3D study, alternative seeder, Docker, and live AI chat were outside this walkthrough.
No application code changed. The documentation correction was checked against
runtime package metadata and SQL server / extension queries.

## Version inspection commands

```bash
python3 --version
node --version
npm --version
psql --version
uname -sm
backend/.venv/bin/python -m pip --version
backend/.venv/bin/python -m pip freeze
npm ls --prefix frontend --depth=0
psql -h localhost -p 5432 -U abhaykumarjha -d aerocopilot_readme_5622bc7 -Atc "SELECT version(); SELECT extversion FROM pg_extension WHERE extname='vector'; SELECT count(*) FROM airfoils; SELECT count(*) FROM aero_docs;"
```

## Resolved Python environment

This is an observed environment snapshot, not a cross-platform lockfile. The
README's unpinned requirements can resolve differently on later runs.

```text
AeroSandbox==4.2.10
annotated-doc==0.0.7
annotated-types==0.8.0
anyio==4.16.0
casadi==3.8.2
certifi==2026.11.20
cffi==2.1.1
charset-normalizer==3.5.3
click==8.5.1
contourpy==1.4.0
cryptography==51.0.1
cycler==0.12.1
dill==0.4.1
distro==1.9.0
fastapi==0.167.0
fonttools==4.69.1
google-auth==2.63.5
google-genai==3.9.0
groq==1.7.0
h11==0.16.0
httpcore==1.0.9
httpcore2==2.18.1
httpx==0.29.0
httpx2==2.18.1
idna==3.22
iniconfig==2.3.1
kiwisolver==1.5.1
matplotlib==3.11.2
NeuralFoil==0.3.3
numpy==2.5.5
opentelemetry-api==1.46.1
packaging==26.4
pandas==3.1.2
pgvector==0.5.1
pillow==13.0.0
pluggy==1.7.0
psycopg2-binary==2.9.13
pyasn1==0.6.5
pyasn1_modules==0.4.2
pycparser==3.12
pydantic==2.14.4
pydantic_core==2.50.5
Pygments==2.21.0
pyparsing==3.3.3
pypdf==7.3.1
pytest==9.2.0
python-dateutil==4.0.0
python-dotenv==1.2.4
python-multipart==0.0.34
reportlab==5.1.3
requests==2.34.2
scipy==1.18.1
seaborn==0.13.2
sniffio==1.3.1
sortedcontainers==2.4.0
starlette==1.10.0
tenacity==9.1.4
tqdm==4.70.1
truststore==0.10.5
typing-inspection==0.4.5
typing_extensions==4.16.0
tzdata==2026.6
urllib3==2.8.0
uvicorn==0.56.0
websockets==17.4
```
