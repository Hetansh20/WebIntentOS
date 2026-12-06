# Workflow Efficiency & `NFR-012` Lower-Bound Analysis

**Date**: 2026-12-06  
**Benchmark Artifact**: [benchmark-results.json](./benchmark-results.json) (`2026-12-06T18:00:44.380Z`)  

---

## 1. Measured Results

Across `3` trials per method on the `4` canonical scenarios (`24` trials total):

- **Manual Total**: `63` interactions (`21` per cycle: S01=`6`, S02=`6`, S03=`7`, S04=`2`).
- **Intent Total (Optimized)**: `45` interactions (`15` per cycle: S01=`4`, S02=`4`, S03=`4`, S04=`3`).
- **Measured Aggregate Reduction**: `(63 - 45) / 63 = 28.57%` (`28.6%`).

---

## 2. Mathematical Lower Bound Under Security & Equivalence Rules

Under `IF-092` (`TrialRecorder.performInteraction()`), every user-level action from `/app/overview` to verified completion is counted:

| Scenario | Mandatory Navigation | Objective Input & Submit | Mandatory Approval / CSV Download | Theoretical Minimum Intent Interactions | Manual Baseline | Max Possible Reduction |
|---|---:|---:|---:|---:|---:|---:|
| S01 (Failed Payments + CSV) | 1 | 2 | 1 (CSV download) | **4** | 6 | 33.3% |
| S02 (Low-Stock Draft POs) | 1 | 2 | 1 (Human approval) | **4** | 6 | 33.3% |
| S03 (Skincare +10% Price) | 1 | 2 | 1 (Human approval) | **4** | 7 | 42.9% |
| S04 (Nov vs Oct Sales) | 1 | 2 | 0 | **3** | 2 | -50.0% |
| **Total per Cycle** | **4** | **8** | **3** | **15** | **21** | **28.6%** |

### Why `>= 70%` Cannot Be Achieved on These Tasks

1. Achieving `>= 70%` reduction against a `21`-interaction manual baseline requires `<= 6.3` total interactions across all `4` scenarios combined (`<= 1.5` interactions per scenario).
2. Because entering a natural-language objective and submitting it requires `2` interactions per scenario (`8` across `4` scenarios), and mandatory human approvals (`2`) + equivalent CSV download (`1`) add `3` non-bypassable interactions, the theoretical floor is **`15` interactions** (`11` even if starting directly on `/app/intent` without navigation, yielding `47.6%` max).
3. Intent mode delivers its strongest efficiency gains on multi-filter or multi-step tasks (S03: `42.9%` reduction; S01/S02: `33.3%` reduction) rather than pre-populated 2-click dashboards (S04).

---

## 3. Honest Classification

- **`NFR-012` Status**: **NOT MET** (`28.6%` measured vs `>= 70%` target).
- **Achievable Alternative**: The current implementation (`15` interactions/cycle) achieves the **exact mathematical minimum** possible while preserving `/app/overview` parity, human-in-the-loop approval gates, and equivalent CSV download verification.
