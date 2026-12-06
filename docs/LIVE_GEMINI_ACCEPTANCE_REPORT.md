# Live Gemini Acceptance Report

## Environment

- Provider: `gemini`
- Model: `gemini-2.5-flash`
- API key: configured privately in `backend/.env`; never logged or exposed.
- Persisted default: `AI_ENABLED=false`. The bounded live run enabled AI only in its process environment.
- Database: guarded isolated PostgreSQL `intentflow_test`; the runner checked the connected database identity before fixture setup.

## Final Live Browser Workflow

- **Scenario**: Scenario 04 — “Compare November 2026 sales with October 2026 and show the five best-selling products.”
- **Provider invocation**: Exactly one invocation (`live-gemini-1`), bound to the exact submitted objective; provider `gemini`, model `gemini-2.5-flash`, `1729 ms` latency, `2381` total tokens (`2035` prompt, `346` output).
- **Workflow result**: `COMPLETED`; persisted verification run `PASSED`; all `5` mandatory goals were covered by the verified goals; `6` workflow audit events were present (reverified post-auto-orchestration in `live-gemini-browser.ts`).
- **Independent result oracle**: The exact October/November totals, delta, ranking metric, and ranked November top five matched a separate PostgreSQL-derived calculation.
- **Evidence**: [live-gemini-scenario04.png](evidence/phase15/live-gemini-scenario04.png).

## Quota and Readiness

- A previous bounded eight-call smoke run produced `1/8` valid interpretations; the remaining calls were rate-limited with `AI_PROVIDER_UNAVAILABLE` on the configured free tier.
- The final single-call browser workflow succeeded. A multi-call live smoke was not rerun, so multi-call availability and sustained quota remain unverified.
- **Live AI demonstration readiness: CONDITIONAL** — one real end-to-end workflow is verified; provider quota resilience is not.

The report establishes only the single scenario and invocation above. It does not claim general intent accuracy, production availability, or benchmark latency for live Gemini.
