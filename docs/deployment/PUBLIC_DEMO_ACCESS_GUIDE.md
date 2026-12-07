# Public Demo Access Guide (`IF-120`)

---

## 1. Synthetic Data Isolation

- The demonstration database contains **only** synthetic hackathon data (`10` categories, `15` suppliers, `100` products, `100` inventory rows, `200` customers, `500` orders, `501` order items, `500` payments).
- Never connect the public demo to personal, employer, or real customer databases.

---

## 2. Safe Judge Access Policy

- **Read-Only Evaluation**: Prefer providing `VIEWER` credentials (`viewer@intentflow.demo`) for public browsing and read-only authorization testing (Viewer is blocked from mutations and sensitive financial/supplier exports).
- **Controlled Mutation Evaluation**: Provide `MANAGER` (`manager@intentflow.demo`) or `ADMIN` (`admin@intentflow.demo`) credentials **privately** to hackathon judges for testing human-in-the-loop approvals (Scenario 02, Scenario 03). Never publish unrestricted `ADMIN` passwords in public READMEs, screenshots, or Git history.
- **Failure Recovery (`DEMO_FAILURE_INJECTION_ENABLED=false`)**: Intentional failure injection is disabled in production; Scenario 06 failure recovery is demonstrated using local test evidence or an isolated local demo instance.
