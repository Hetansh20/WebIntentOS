# PLANNING ALGORITHM & OPTIMALITY GUARANTEE

## 1. State-Space Formulation

IntentFlow models workflow planning as a shortest-path search problem `(S, T, c, s_0, G)`:

- **State (`s ∈ S`)**: `(facts, approvalObligations)` where `facts` is a canonical map of scoped facts `(predicate, domain, scopeId, completeness, qualifiers)`.
- **Canonical State Key**: SHA-256 digest of sorted fact keys and sorted approval obligations, ensuring states with different monetary bounds, date intervals, categories, or completeness are never merged.
- **Transitions (`T(s)`)**: Eligible grounded action candidates from the 14-action `ActionRegistry` whose static/dynamic permissions and `DATA_DEPENDENCY` preconditions hold in `s`, and whose `effects` add at least one new scoped fact (preventing zero-progress loops).
- **Edge Cost (`c(a)`)**: Nonnegative, finite `ActionCost.totalCost` from the Action Registry (`baseCost + databaseCost + computationCost + mutationCost + interactionCost`).
- **Goal Predicate (`G(s)`)**: Every `ScopedFact` across all decomposed `PlanningGoal`s is present in `s.facts`.

## 2. Dijkstra Search & Deterministic Tie-Breaking

`runDijkstraSearch` uses a binary `MinPriorityQueue` ordered by:
1. Cumulative heuristic cost `cost` (ascending)
2. Step count `stepCount` (ascending)
3. Lexicographical `tieBreakChain` of `candidateKey`s
4. Canonical `stateKey`

Stale queue entries (`compareEntries(current, bestKnown.get(stateKey)) > 0`) are discarded on pop. Negative, `NaN`, or `Infinity` costs throw `PlannerError(PLAN_REGISTRY_INVALID)`.

## 3. Search Bounds & Optimality Classification

Default bounds (`DEFAULT_PLANNER_LIMITS`):
- `maxExpandedStates`: `10,000`
- `maxGeneratedTransitions`: `50,000`
- `maxStepsPerPlan`: `20`
- `maxCandidatesPerState`: `100`
- `maxAlternatives`: `3`
- `timeoutMs`: `2,000` (with injectable clock for deterministic tests)

Optimality classifications:
- `PROVEN_WITHIN_SUPPORTED_GRAPH`: Goal reached without hitting any candidate or depth truncation bound.
- `FEASIBLE_BOUNDED_SEARCH_LIMIT`: Goal reached while a candidate or depth cap truncated some transitions.
- `BOUNDED_SEARCH_TRUNCATED`: Search hit `MAX_EXPANDED_STATES`, `MAX_GENERATED_TRANSITIONS`, `MAX_STEPS_PER_PLAN`, or `TIME_LIMIT_EXCEEDED`.
- `NO_FEASIBLE_SOLUTION`: Finite graph exhausted without reaching a goal state.

## 4. Limitations

- Costs are deterministic planning heuristics, not wall-clock milliseconds or monetary INR costs.
- Optimality is proven only within the supported 14-action grounded state graph; Phase 09 execution and Phase 10 human approval are not performed during planning.
