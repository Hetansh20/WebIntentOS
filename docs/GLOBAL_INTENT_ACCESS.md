# Global Intent Access (`IF-105` & `IF-106`)

**Date**: 2026-12-07  

---

## 1. Architecture

1. **Shared Coordinator (`frontend/src/features/intent/WorkflowCoordinatorContext.tsx`)**:
   - `WorkflowCoordinatorProvider` wraps the authenticated `AppShell` so `/app/overview`, the Global Intent Composer Modal, and `/app/intent` share a single workflow orchestration state (`useWorkflowCoordinatorState` / `useOptionalWorkflowCoordinator`).
   - Preserves `IF-102A` (non-passing verification retry) and `IF-103A` (deferred SSE refresh flush during imperative requests) across all entry points.
2. **Global Intent Composer Modal (`frontend/src/features/intent/components/GlobalIntentComposerModal.tsx`)**:
   - Accessible from the header trigger (`data-testid="global-intent-trigger"` in `Header.tsx`), keyboard shortcut `Ctrl+J` (ignoring editable inputs), and `"Run a business objective"` in `ModuleSearchPalette.tsx` (`Ctrl+K`).
   - Supports `Escape` close with focus restoration, active-workflow warning before replacement, `Enter` submit (`Shift+Enter` for newline), role-aware examples, and saved objectives.
3. **Direct Dashboard Objective Composer (`frontend/src/features/intent/components/DashboardObjectiveComposer.tsx`)**:
   - Embedded directly on `/app/overview` (`DashboardOverviewPage.tsx`) with `#dashboard-intent-objective`, allowing users to launch an objective from the overview page without an extra navigation click.

---

## 2. Browser Verification (`accessibility-and-visual-audit.ts`)

All 4 Global Composer browser checks passed:
- `escapeAndKeyboardOpen`: `PASS`
- `readOnlySubmitSingleCall`: `PASS`
- `consequentialApprovalAndRejection`: `PASS`
- `viewerDenied`: `PASS`
