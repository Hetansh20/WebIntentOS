import {
  PLAN_ERROR_CODES,
  type PlanEdge,
  type PlanStep,
  type SymbolicBinding,
} from "@intentflow/shared";
import { buildFactKey } from "./state-key.js";
import { PlannerError } from "./planner.errors.js";
import type { GroundedActionCandidate, PlanningState } from "./planner.types.js";

export function topologicalSortSteps(
  steps: readonly PlanStep[],
  edges: readonly PlanEdge[],
): { acyclic: boolean; orderedStepIds: string[] } {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const step of steps) {
    if (inDegree.has(step.stepId)) {
      return { acyclic: false, orderedStepIds: [] };
    }
    inDegree.set(step.stepId, 0);
    adjacency.set(step.stepId, []);
  }

  for (const edge of edges) {
    if (edge.fromStepId === edge.toStepId) {
      return { acyclic: false, orderedStepIds: [] };
    }
    if (!inDegree.has(edge.fromStepId) || !inDegree.has(edge.toStepId)) {
      return { acyclic: false, orderedStepIds: [] };
    }
    adjacency.get(edge.fromStepId)!.push(edge.toStepId);
    inDegree.set(edge.toStepId, (inDegree.get(edge.toStepId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [stepId, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(stepId);
    }
  }
  queue.sort((a, b) => a.localeCompare(b));

  const orderedStepIds: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    orderedStepIds.push(current);
    for (const neighbor of adjacency.get(current) ?? []) {
      const nextDeg = (inDegree.get(neighbor) ?? 0) - 1;
      inDegree.set(neighbor, nextDeg);
      if (nextDeg === 0) {
        queue.push(neighbor);
        queue.sort((a, b) => a.localeCompare(b));
      }
    }
  }

  return {
    acyclic: orderedStepIds.length === steps.length,
    orderedStepIds,
  };
}

export function buildDependencyGraphAndSteps(
  path: readonly GroundedActionCandidate[],
  initialState: PlanningState,
): { steps: PlanStep[]; edges: PlanEdge[] } {
  const steps: PlanStep[] = [];
  const edges: PlanEdge[] = [];
  const factProducers = new Map<
    string,
    { stepId: string; stepIndex: number; candidate: GroundedActionCandidate }
  >();

  for (const factKey of initialState.facts.keys()) {
    // Initial facts have no producer step
    void factKey;
  }

  path.forEach((candidate, idx) => {
    const stepId = `step-${String(idx + 1).padStart(2, "0")}`;
    const dependsOnStepIds = new Set<string>();
    const dependsOnStepIndices = new Set<number>();
    const resolvedBindings: SymbolicBinding[] = [];

    // 1. Resolve symbolic input bindings against preceding steps
    for (const req of candidate.symbolicBindings) {
      if (Object.prototype.hasOwnProperty.call(candidate.concreteInput, req.targetInput)) {
        throw new PlannerError({
          statusCode: 500,
          code: PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED,
          message: `Conflicting literal and symbolic binding for '${req.targetInput}' on '${candidate.actionId}'.`,
          classification: "INTERNAL",
        });
      }
      const matchingProducers: Array<{
        stepId: string;
        stepIndex: number;
        candidate: GroundedActionCandidate;
      }> = [];
      for (const producer of factProducers.values()) {
        const hasScopedFact = producer.candidate.effects.some(
          (e) => e.predicate === req.requiredFactPredicate && e.scopeId === req.scopeId,
        );
        const hasCompatiblePort = producer.candidate.outputPorts.some(
          (p) =>
            p.type === req.requiredPortType ||
            (req.requiredPortType === "CONFIRMATION_ID" && p.type === "MUTATION_PREVIEW_RESULT"),
        );
        if (hasScopedFact && hasCompatiblePort) {
          matchingProducers.push(producer);
        }
      }
      if (matchingProducers.length === 0) {
        throw new PlannerError({
          statusCode: 422,
          code: PLAN_ERROR_CODES.PLAN_NO_FEASIBLE_PLAN,
          message: `Could not bind input '${req.targetInput}' (${req.requiredPortType}) for '${candidate.actionId}' within scope '${req.scopeId}'.`,
          classification: "VALIDATION",
        });
      }
      if (matchingProducers.length > 1) {
        throw new PlannerError({
          statusCode: 422,
          code: PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED,
          message: `Ambiguous producer bindings (${matchingProducers.length}) for '${req.targetInput}' on '${candidate.actionId}'.`,
          classification: "VALIDATION",
        });
      }
      const matchedProducer = matchingProducers[0]!;
      const sourcePort = matchedProducer.candidate.outputPorts.find(
        (p) =>
          p.type === req.requiredPortType ||
          (req.requiredPortType === "CONFIRMATION_ID" && p.type === "MUTATION_PREVIEW_RESULT"),
      )!;
      resolvedBindings.push({
        targetInput: req.targetInput,
        sourceStepId: matchedProducer.stepId,
        sourceActionId: matchedProducer.candidate.actionId,
        sourceOutput: sourcePort.key,
        portType: req.requiredPortType,
        scopeId: req.scopeId,
      });
      dependsOnStepIds.add(matchedProducer.stepId);
      dependsOnStepIndices.add(matchedProducer.stepIndex);
      edges.push({
        fromStepId: matchedProducer.stepId,
        toStepId: stepId,
        edgeType: "DATA_DEPENDENCY",
        portType: req.requiredPortType,
        sourceOutput: sourcePort.key,
        targetInput: req.targetInput,
      });
    }

    // 2. Capture data precondition ordering edges from preceding steps
    for (const pre of candidate.preconditions) {
      if (pre.preconditionClass !== "DATA_DEPENDENCY") continue;
      for (const producer of factProducers.values()) {
        if (producer.candidate.effects.some((e) => e.predicate === pre.factType)) {
          if (!dependsOnStepIds.has(producer.stepId)) {
            dependsOnStepIds.add(producer.stepId);
            dependsOnStepIndices.add(producer.stepIndex);
            edges.push({
              fromStepId: producer.stepId,
              toStepId: stepId,
              edgeType: "SEQUENCING",
            });
          }
        }
      }
    }

    // 3. Enforce deterministic side-effect ordering if a mutation follows read/analysis steps
    if (
      (candidate.sideEffect === "BUSINESS_MUTATION" ||
        candidate.sideEffect === "ARTIFACT_CREATION") &&
      steps.length > 0 &&
      dependsOnStepIds.size === 0
    ) {
      const prevStep = steps[steps.length - 1]!;
      dependsOnStepIds.add(prevStep.stepId);
      dependsOnStepIndices.add(prevStep.stepIndex);
      edges.push({
        fromStepId: prevStep.stepId,
        toStepId: stepId,
        edgeType: "SIDE_EFFECT_ORDER",
      });
    }

    const step: PlanStep = {
      stepId,
      stepIndex: idx,
      actionId: candidate.actionId,
      actionVersion: candidate.actionVersion,
      title: candidate.title,
      concreteInput: candidate.concreteInput,
      symbolicBindings: resolvedBindings,
      dependsOnStepIds: [...dependsOnStepIds].sort((a, b) => a.localeCompare(b)),
      dependsOnStepIndices: [...dependsOnStepIndices].sort((a, b) => a - b),
      scopeId: candidate.scopeId,
      requiredPermissions: [...candidate.requiredPermissions],
      sideEffect: candidate.sideEffect,
      riskLevel: candidate.riskLevel,
      approvalPolicy: candidate.approvalPolicy,
      requiresFutureApproval: candidate.requiresFutureApproval,
      verificationStrategy: candidate.verificationStrategy,
      cost: candidate.cost,
      expectedEffects: [...candidate.effects],
    };
    steps.push(step);

    for (const effect of candidate.effects) {
      factProducers.set(buildFactKey(effect), { stepId, stepIndex: idx, candidate });
    }
  });

  return { steps, edges };
}
