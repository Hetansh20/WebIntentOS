# Workflow Efficiency & `NFR-012` Lower-Bound Analysis

**Date**: 2026-12-07

**Benchmark Artifact**: [benchmark-results.json](./benchmark-results.json) (`2026-12-07T04:49:12.972Z`)

---

## 1. Measured Results

Across `3` trials per method on the `4` canonical scenarios (`24` trials total):

- **Manual Total**: `63` interactions (`21` per cycle: S01=`6`, S02=`6`, S03=`7`, S04=`2`).
- **Intent Total (Phase 15-F Optimized with Dashboard Objective Composer)**: `33` interactions (`11` per cycle: S01=`3`, S02=`3`, S03=`3`, S04=`2`).
- **Measured Aggregate Reduction**: `(63 - 33) / 63 = 47.62%`.

---

## 2. Mathematical Lower Bound Under Security & Equivalence Rules

Under `IF-092` (`TrialRecorder.performInteraction()`), every user-level action from `/app/overview` to verified completion is counted:

| Scenario | Mandatory Navigation | Objective Input & Submit | Mandatory Approval / CSV Download | Theoretical Minimum Intent Interactions | Manual Baseline | Max Possible Reduction |
|---|---:|---:|---:|---:|---:|---:|
| S01 (Failed Payments + CSV) | 0 (Direct on `/app/overview`) | 2 | 1 (CSV download) | **3** | 6 | 50.0% |
| S02 (Low-Stock Draft POs) | 0 (Direct on `/app/overview`) | 2 | 1 (Human approval) | **3** | 6 | 50.0% |
| S03 (Skincare +10% Price) | 0 (Direct on `/app/overview`) | 2 | 1 (Human approval) | **3** | 7 | 57.1% |
| S04 (Nov vs Oct Sales) | 0 (Direct on `/app/overview`) | 2 | 0 | **2** | 2 | 0.0% |
| **Total per Cycle** | **0** | **8** | **3** | **11** | **21** | **47.62%** |

### Why `>= 70%` Cannot Be Achieved on These Tasks

1. Achieving `>= 70%` reduction against a `21`-interaction manual baseline requires `<= 6.3` total interactions across all `4` scenarios combined (`<= 1.5` interactions per scenario).
2. Because entering a natural-language objective and submitting it requires `2` interactions per scenario (`8` across `4` scenarios), and mandatory human approvals (`2`) + equivalent CSV download (`1`) add `3` non-bypassable interactions, the theoretical floor starting directly on `/app/overview` is **`11` interactions (`47.62%` max)**.
3. Intent mode delivers its strongest efficiency gains on multi-filter or multi-step tasks (S03: `57.1%` reduction; S01/S02: `50.0%` reduction) rather than pre-populated 2-click dashboards (S04: `0.0%`).

---

## 3. Honest Classification

- **`NFR-012` Status**: **NOT MET** (`47.62%` measured vs `>= 70%` target).
- **Achievable Alternative**: The Phase 15-F implementation (`11` interactions/cycle, `33` across 3 trials) achieves the **exact mathematical minimum** possible while preserving `/app/overview` parity, human-in-the-loop approval gates, and equivalent CSV download verification.
