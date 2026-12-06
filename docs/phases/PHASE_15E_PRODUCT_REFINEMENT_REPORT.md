# Phase 15-E Product Refinement Report

**Date**: 2026-12-06  
**Baseline Commit**: `919b6c7a1c69707fdeb244980938f3f9b5649cd6` (`main` == `origin/main`)  
**Workspace**: `D:\WebIntentOS`  

---

## 1. Targeted Reliability Corrections (Stage A)

1. **Verification Retry Guard (`IntentWorkspacePage.tsx` & `intent.api.ts`)**:
   - Replaced the sticky `verifyInFlightRef.current = wfId` flag with a `{ key, promise }` in-flight guard keyed on `${wfId}:${executionId}:${gen}` cleared in `finally`, plus a `verifiedExecutionsRef` set and authoritative `detailRef.current` checks (`COMPLETED` / mismatched `executionId` cannot be re-verified).
   - Added a `"Retry verification"` control shown only when authoritative backend state is verifiable (`VERIFYING`, `EXECUTED`, or `VERIFICATION_FAILED`).
2. **Workflow Identity Handling (`IntentWorkspacePage.tsx`)**:
   - Fixed `submit()` error recovery to use local `createdWfId` + `activeWorkflowIdRef` instead of the stale closure `workflowId`, and added unmount generation invalidation so session transitions and late responses cannot restore stale workflows.
3. **Regression Tests (`frontend/tests/IntentWorkspace.test.tsx`)**:
   - Added 2 new unit tests verifying failed verification retry and newly created `workflowId` error recovery (`28/28` frontend tests passing).

## 2. Performance Optimization (Stage B)
See [PERFORMANCE_OPTIMIZATION_REPORT.md](../PERFORMANCE_OPTIMIZATION_REPORT.md) (`-36.7%` `GET /workflows/:id` requests in benchmark run, `-83.6%` initial entry bundle size).

## 3. Design System & UI/UX Redesign (Stages C–E)
See [DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md) and [UI_REDESIGN_REPORT.md](../UI_REDESIGN_REPORT.md). Visual inspection via Playwright caught and resolved `<MiniMap />` node overlap in `WorkflowGraphPanel.tsx`, button text wrapping in `ApprovalPanel.tsx`, and missing `COMPLETED`/`VERIFYING` icon mappings in `StatusBadge.tsx`.

## 4. Fair Benchmarks & Bounded Live Gemini Check (Stage F)
- Regenerated benchmarks (`2026-12-06T18:50:23.006Z`, `24/24` trials, `benchmark:verify` `verified: true`): `28.6%` aggregate interaction reduction (`45` intent vs `63` manual), `NFR-012` remains **NOT MET**.
- Single bounded live Gemini browser check (`live-gemini-browser.ts`) passed on `gemini-2.5-flash` (`1826 ms`, `2411` tokens, `COMPLETED`, `PASSED`, `salesOraclePassed: true`, `auditCount: 6`).
