# Audit Engine

The Audit Engine reuses the existing append-only `AuditLog` model. It provides:

- Server-side event persistence from workflow lifecycle modules.
- Recursive redaction for passwords, tokens, CSRF secrets, API keys and database credentials.
- Metadata length/depth bounds.
- Global audit access gated by `audit:read_all`.
- Stable chronological timeline reconstruction using `createdAt` and audit ID ordering.

Audit storage is application-enforced append-only behavior, not cryptographic tamper-proof storage.
