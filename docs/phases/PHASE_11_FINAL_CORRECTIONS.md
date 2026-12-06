# Phase 11-V Final Corrections (`IF-075`–`IF-078`)

Date: 2026-12-06

## IF-075 Goal-Specific Verification

- Removed the unsupported-objective fallback.
- Added explicit TOP_PRODUCTS ranking evidence requirements.
- Sales comparison verification now independently reconstructs the Period B top-product ranking from PostgreSQL and compares membership, rank, SKU, units, category and revenue.

## IF-076 Exact Reconciliation Identity

- Report reconciliation now rejects mismatched request hash, report type, format and source scope when an expected fingerprint is supplied.
- Preparation reconciliation rejects mismatched payload or snapshot hashes.

## IF-077 Trusted Recovery Plan

- Recovery now requires a valid normalized intent, canonical plan hash, current registry version and semantic plan validation before modifying recovery state.
- Revoked permissions are handled as `STOP_UNAUTHORIZED` rather than silently continuing.

## IF-078 Attempt Provenance

- Verification now requires authoritative execution/step/attempt/plan/action provenance for current workflow finalization.
- Missing legacy provenance is represented as `INCONCLUSIVE`, never success.

## Verification

- Recovery/verification integration suite: `6/6` passed.
- Full real PostgreSQL suite: `52/52` passed.
- Focused IF/unit suite: `13/13` passed.
