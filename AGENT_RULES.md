# AeroCopilot Engineering Rules (`AGENT_RULES.md`)

These rules govern all engineering, physics solver, backend API, and frontend development work in AeroCopilot.

## 1. Never Assume Code Works Without Execution
- After every backend change, run unit/integration tests and live `FastAPI` `TestClient` / HTTP checks against actual endpoints.
- Never claim a solver calculation, XML export, or tool call works without observing its actual execution output after the final edit.

## 2. Zero TypeScript / Build Regressions
- After every frontend change, run `npm run typecheck` (`tsc --noEmit`) and `npm run build` in `/frontend`.
- Fix 100% of TypeScript errors, lint issues, and Next.js build warnings/errors before concluding.

## 3. Deterministic Physics Only
- Never mock, fabricate, or hardcode aerodynamic outputs ($C_l$, $C_d$, $C_m$, $L/D$, $C_{D,i}$, $dC_m/d\alpha$, stall speeds, or Reynolds numbers).
- Validate every deterministic physics calculation against physical sanity bounds before returning or accepting results (e.g., $C_{L,\text{cruise}} > 0$, induced drag $C_{D,i} > 0$, and longitudinal static stability derivative $dC_m/d\alpha < 0$ for stable designs).

## 4. Self-Correction Loop
- If any test, import, solver convergence check, or API call fails, inspect the full traceback and inputs, fix the root cause cleanly, and re-run until green.
- Never leave broken imports, placeholder stubs, or untested endpoints.
