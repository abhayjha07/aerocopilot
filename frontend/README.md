# AeroCopilot frontend

Next.js App Router interface for comparing airfoil geometry and 2D polars,
sizing wings, running conceptual 3D aircraft studies, and asking the AI co-pilot.

Follow the [root setup and walkthrough](../README.md#installation-and-quick-start)
for PostgreSQL, seed data, and the FastAPI backend. From this directory:

```bash
npm ci
cp .env.local.example .env.local
npm run dev
```

`NEXT_PUBLIC_API_URL` defaults to `http://localhost:8000`. Restart the frontend
when changing it. Open http://localhost:3000 with the backend running. The
starter comparison is computed by the backend; it is not an offline demo.
Chat needs a backend AI key; the direct solver controls do not.

```bash
npm run typecheck
npm run build
```

See [contributor guidance](../docs/DEVELOPMENT.md) before changing solvers or API contracts.
