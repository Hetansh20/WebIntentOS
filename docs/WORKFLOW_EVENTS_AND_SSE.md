# Workflow Events and SSE

`GET /api/v1/workflows/:workflowId/events` requires authentication and workflow read authorization.

The stream sends an initial workflow snapshot, database-backed audit updates, heartbeat comments and a terminal event. It:

- Limits active streams per user.
- Releases streams on request close.
- Cleans heartbeat and polling timers.
- Rejects cross-owner subscriptions.
- Has an authenticated frontend polling fallback that stops for terminal workflows.
