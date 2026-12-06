# Workflow History

Workflow history is queried directly in PostgreSQL with owner-scoped filtering and optional `workflows:read_all` authorization.

The list API returns bounded summaries; the detail API includes:

- Normalized intent and selected plan.
- Workflow executions and step attempts.
- Approvals and clarification history.
- Recovery attempts.
- Verification runs.
- Report artifacts.
- A redacted chronological timeline.
