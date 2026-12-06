# Phase 15 Workflow Optimization Report (`NFR-012` Remediation)

**Date**: 2026-12-06  
**Generated Benchmark Timestamp**: `2026-12-06T18:00:44.380Z`  

---

## 1. Optimization Objective

The handover benchmark (`3ba2a6a`) measured only `9.5%` interaction reduction (`63` manual vs `57` intent interactions across `24` trials) and slower intent execution (`0.69x`–`0.77x` speedup). The root cause in the UI was requiring users to manually click `"Execute workflow"` after `interpret -> plan` (and again after submitting clarifications), plus redundant `refreshDetail` calls on SSE open.

---

## 2. Implemented Changes

- **`frontend/src/features/intent/pages/IntentWorkspacePage.tsx`**:
  - Added `runExecutionAndFollowup(wfId, gen)` to automatically execute/prepare (`executeWorkflow`) and, when read-only (`COMPLETED` / `VERIFICATION_FAILED` / `EXECUTED`), verify (`verifyWorkflow`) immediately after `planWorkflow` succeeds in both `submit()` and `handleClarifySubmit()`.
  - Consequential workflows (`products.update_price`, `purchase_orders.create_draft`) automatically transition to `AWAITING_APPROVAL` and render the exact before/after `approval-panel` without an extra click.
  - Added `executeInFlightRef` and `detailInFlightRef` coalescing (`wfId:gen`) and removed redundant `eventSource.onopen` `refreshDetail` calls.
- **`frontend/tests/IntentWorkspace.test.tsx`**:
  - Added `"automatically orchestrates interpret -> plan -> execute -> verify for read-only workflows without duplicate requests"`.
- **Browser & Benchmark Harnesses**:
  - Updated `backend/tests/browser-acceptance.ts`, `backend/tests/benchmark-runner.ts`, and `backend/tests/live-gemini-browser.ts` to remove the obsolete `"Execute workflow"` click.

---

## 3. Before vs. After Benchmark Comparison

| Scenario | Manual Interactions (3 trials) | Intent Before (`3ba2a6a`) | Intent After | Interaction Reduction Before | Interaction Reduction After |
|---|---:|---:|---:|---:|---:|
| S01: Failed Payments Analysis & CSV | 6 (18) | 5 (15) | **4 (12)** | +16.7% | **+33.3%** |
| S02: Low-Stock Restock Draft POs | 6 (18) | 5 (15) | **4 (12)** | +16.7% | **+33.3%** |
| S03: Premium Skincare +10% Price Update | 7 (21) | 5 (15) | **4 (12)** | +28.6% | **+42.9%** |
| S04: Nov vs Oct 2026 Sales Comparison | 2 (6) | 4 (12) | **3 (9)** | -100.0% | **-50.0%** |
| **Total (3 cycles)** | **63** | **57** | **45** | **+9.5%** | **+28.6%** |

- **Pass Rate**: `24/24` (`100%` Manual, `100%` Intent) against independent PostgreSQL/UI/CSV oracles.
- **Latency (`Deterministic Replay Provider, 5 ms`)**: Intent medians improved in S02 (`1779.2 ms -> 1531.7 ms`), S03 (`1699.8 ms -> 1428.5 ms`), and S04 (`1483.9 ms -> 1230.0 ms`), while S01 was `1807.1 ms` vs manual `1126.4 ms`. Intent remains slower overall (`0.62x`–`0.84x` speedup) due to multi-stage workflow persistence, planning, execution, and verification round-trips.

---

## 4. Security & Integrity Guarantees Preserved

- Human-in-the-loop approval remains mandatory and parameter-bound for S02 and S03.
- `StateVerificationEngine` independently verifies every completed workflow.
- No production rate limits were altered (`rateLimitMax: 2000` / `aiRateLimitMax: 500` remain isolated to the test harness).
