import type {
  ActionApprovalPolicy,
  ActionCost,
  ActionFactType,
  ActionId,
  ActionPortType,
  ActionPrecondition,
  ActionRiskLevel,
  ActionSideEffect,
  ActionVerificationStrategy,
  DatasetCompleteness,
  OptimalityClassification,
  PermissionCode,
  PlanTerminationReason,
  ScopedFact,
} from "@intentflow/shared";

export interface PlannerLimits {
  readonly maxExpandedStates: number;
  readonly maxGeneratedTransitions: number;
  readonly maxStepsPerPlan: number;
  readonly maxCandidatesPerState: number;
  readonly maxAlternatives: number;
  readonly timeoutMs: number;
}

export const DEFAULT_PLANNER_LIMITS: PlannerLimits = Object.freeze({
  maxExpandedStates: 10_000,
  maxGeneratedTransitions: 50_000,
  maxStepsPerPlan: 20,
  maxCandidatesPerState: 100,
  maxAlternatives: 3,
  timeoutMs: 2_000,
});

export interface SymbolicBindingRequirement {
  readonly targetInput: string;
  readonly requiredPortType: ActionPortType;
  readonly requiredFactPredicate: ActionFactType;
  readonly scopeId: string;
}

export interface GroundedActionCandidate {
  readonly candidateKey: string;
  readonly actionId: ActionId;
  readonly actionVersion: number;
  readonly title: string;
  readonly domain: string;
  readonly scopeId: string;
  readonly concreteInput: Record<string, unknown>;
  readonly symbolicBindings: readonly SymbolicBindingRequirement[];
  readonly requiredPermissions: readonly PermissionCode[];
  readonly preconditions: readonly ActionPrecondition[];
  readonly effects: readonly ScopedFact[];
  readonly sideEffect: ActionSideEffect;
  readonly riskLevel: ActionRiskLevel;
  readonly approvalPolicy: ActionApprovalPolicy;
  readonly requiresFutureApproval: boolean;
  readonly verificationStrategy: ActionVerificationStrategy;
  readonly cost: ActionCost;
  readonly outputPorts: ReadonlyArray<{ key: string; type: ActionPortType }>;
}

export interface PlanningState {
  readonly facts: ReadonlyMap<string, ScopedFact>;
  readonly stepCount: number;
  readonly appliedCandidateKeys: readonly string[];
  readonly approvalObligations: readonly ActionId[];
}

export interface DijkstraSearchParams<TState, TAction> {
  readonly initialState: TState;
  readonly getStateKey: (state: TState) => string;
  readonly isGoal: (state: TState) => boolean;
  readonly getTransitions: (state: TState) => readonly TAction[];
  readonly applyTransition: (state: TState, action: TAction) => TState;
  readonly getCost: (action: TAction) => number;
  readonly getTieBreakKey: (action: TAction) => string;
  readonly limits: PlannerLimits;
  readonly nowMs?: () => number;
}

export interface DijkstraSearchResult<TAction> {
  readonly status: "FOUND" | "NO_FEASIBLE_SOLUTION" | "LIMIT_REACHED";
  readonly optimality: OptimalityClassification;
  readonly terminationReason: PlanTerminationReason;
  readonly path: readonly TAction[];
  readonly totalCost: number;
  readonly expandedStates: number;
  readonly generatedTransitions: number;
  readonly prunedTransitions: number;
  readonly elapsedMs: number;
}
