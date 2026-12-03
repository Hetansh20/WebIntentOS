# IntentFlow — Intent Evaluation (`INTENT_EVALUATION.md`)

**Dataset**: [cases.json](file:///d:/WebIntentOS/backend/tests/fixtures/intent-evaluation/cases.json) (`40` synthetic cases)

---

## 1. Evaluation Coverage (`40` Cases)

- **Canonical Scenarios (`01`–`07`)**: Payment investigation, inventory replenishment + PO draft, premium skincare price update, Oct vs Nov sales comparison, Viewer RBAC denial, ambiguous serum clarification, failed payment CSV report.
- **Normalization**: INR shorthand (`5k`, `1.5 lakh`, `1 crore`), strict operators (`GT` vs `GTE`, `LT`), percentage bounds (`<= 95%`), integer stock targets, rolling/calendar/year-month date windows, leap years.
- **Safety & Rejection**: Unsupported requests (supplier email, bank refund, PDF format, customer delete), prompt-injection attempts, foreign currency (`USD`), fractional quantities (`12.5`), out-of-range percentages (`150%`), contradictory amount ranges (`min > max`).

---

## 2. Deterministic vs. Live Results

| Suite | Mode | Scope | Observed Result |
|---|---|---|---|
| `npm run intents:verify` | Deterministic | Schema, prompt, clock, normalizers | Passed (`verified: true`, `17` objective types) |
| `intent-engine.unit.test.ts` + `intent-security.unit.test.ts` | Deterministic / Fake Provider | Provider config, money/date/percentage, `IF-024` CSV, `IF-025` clock, adversarial JSON | Passed (`8/8` tests) |
| `intent.integration.test.ts` | Real PostgreSQL (`intentflow_test`) + Fake Provider | Auth, CSRF, persistence, `Serum` ambiguity (`5` matches), RBAC denial, non-mutation | Passed (`2/2` suites) |
| `npm run ai:smoke` | Live Gemini API | 8 live synthetic objectives | `NOT RUN` (`AI_ENABLED=false`, no `GEMINI_API_KEY` configured locally) |

> [!NOTE]
> Mocked-provider tests validate deterministic backend normalization, security boundaries, and persistence. They do **not** measure live Gemini language accuracy; run `npm run ai:smoke` with a valid `GEMINI_API_KEY` for live model evaluation.
