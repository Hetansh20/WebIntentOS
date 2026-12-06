# Performance Test Report

## API Endpoint Latency (`phase15-security.integration.test.ts`)
- Measured across `5` iterations each against Express + PostgreSQL 16 (`intentflow_test`):
  - `GET /api/v1/health`: `< 1000 ms` (all samples)
  - `GET /api/v1/products?limit=20`: `< 1000 ms` (all samples)
  - `GET /api/v1/workflows?limit=20`: `< 1000 ms` (all samples)
  - `GET /api/v1/benchmarks`: `< 1000 ms` (all samples)

## End-to-End Browser Workflow Latency (`docs/benchmarks/benchmark-results.json`)
- Scenario 01 (Intent): `1463.1 ms` median (`3` interactions) vs `2040.5 ms` manual (`5` interactions).
- Scenario 02 (Intent): `1777.3 ms` median (`4` interactions) vs `1177.2 ms` manual (`5` interactions).
- Scenario 03 (Intent): `1663.7 ms` median (`4` interactions) vs `1119.2 ms` manual (`6` interactions).
- Scenario 04 (Intent): `1449.1 ms` median (`3` interactions) vs `1026.9 ms` manual (`5` interactions).
