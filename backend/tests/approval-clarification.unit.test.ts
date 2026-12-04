import { describe, expect, it } from "vitest";
import {
  APPROVAL_ERROR_CODES,
  CLARIFICATION_ERROR_CODES,
  ACTION_ERROR_CODES,
  type ClarificationQuestion,
} from "@intentflow/shared";
import {
  assertValidApprovalTransition,
  canTransitionApproval,
} from "../src/engines/approval/approval-state-machine.js";
import { computeApprovalPayloadHash } from "../src/engines/approval/approval-payload-hash.js";
import { DatabaseApprovalAuthority } from "../src/engines/approval/approval-authority.js";
import { ApprovalError } from "../src/engines/approval/approval.errors.js";
import { ActionRegistryError } from "../src/engines/action-registry/action-registry.errors.js";
import { assertValidClarificationTransition } from "../src/engines/clarification/clarification-state-machine.js";
import { mergeClarificationAnswers } from "../src/engines/clarification/clarification-merger.js";
import { ClarificationError } from "../src/engines/clarification/clarification.errors.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";

describe("Phase 10 Approval & Clarification Unit Tests", () => {
  describe("ApprovalStateMachine", () => {
    it("allows legal forward transitions and blocks terminal transitions", () => {
      expect(canTransitionApproval("PENDING", "APPROVED")).toBe(true);
      expect(canTransitionApproval("PENDING", "REJECTED")).toBe(true);
      expect(canTransitionApproval("APPROVED", "CONSUMED")).toBe(true);

      expect(() => assertValidApprovalTransition("REJECTED", "APPROVED")).toThrow(ApprovalError);
      try {
        assertValidApprovalTransition("REJECTED", "APPROVED");
      } catch (err) {
        expect((err as ApprovalError).code).toBe(APPROVAL_ERROR_CODES.APPROVAL_REJECTED);
      }

      try {
        assertValidApprovalTransition("CONSUMED", "APPROVED");
        expect.unreachable("Expected CONSUMED -> APPROVED to throw");
      } catch (err) {
        expect((err as ApprovalError).code).toBe(APPROVAL_ERROR_CODES.APPROVAL_ALREADY_CONSUMED);
      }

      try {
        assertValidApprovalTransition("EXPIRED", "CONSUMED");
        expect.unreachable("Expected EXPIRED -> CONSUMED to throw");
      } catch (err) {
        expect((err as ApprovalError).code).toBe(APPROVAL_ERROR_CODES.APPROVAL_EXPIRED);
      }
    });
  });

  describe("computeApprovalPayloadHash", () => {
    it("is deterministic and rejects prototype pollution keys", () => {
      const base = {
        workflowId: "wf-1",
        executionId: "exec-1",
        logicalStepId: "step_1",
        planHash: "a".repeat(64),
        planVersion: 1,
        actionId: "products.update_price",
        actionVersion: 1,
        confirmationId: "conf-1",
        confirmationPayloadHash: "b".repeat(64),
      };
      const h1 = computeApprovalPayloadHash(base);
      const h2 = computeApprovalPayloadHash({ ...base });
      expect(h1).toHaveLength(64);
      expect(h1).toBe(h2);

      const polluted = JSON.parse(
        '{"workflowId":"wf-1","executionId":"exec-1","logicalStepId":"step_1","planHash":"aaa","planVersion":1,"actionId":"products.update_price","actionVersion":1,"confirmationId":"conf-1","confirmationPayloadHash":"bbb","__proto__":{"admin":true}}',
      ) as typeof base;

      expect(() => computeApprovalPayloadHash(polluted)).toThrow(ApprovalError);
    });
  });

  describe("DatabaseApprovalAuthority fail-closed guards", () => {
    it("allows PREPARE mode without approval evidence", async () => {
      const authority = new DatabaseApprovalAuthority({} as PrismaClient);
      await expect(
        authority.assertApproved({
          actionId: "products.update_price",
          validatedInput: { mode: "PREPARE" },
          ctx: {
            actor: { userId: "u1", role: "ADMIN", permissions: ["products:write"] },
            correlationId: "corr-1",
          },
        }),
      ).resolves.toBeUndefined();
    });

    it("fails closed in EXECUTE mode when workflow, execution, claimToken, step, or confirmation bindings are missing", async () => {
      const authority = new DatabaseApprovalAuthority({} as PrismaClient);
      await expect(
        authority.assertApproved({
          actionId: "products.update_price",
          validatedInput: { mode: "EXECUTE", confirmationId: "conf-1" },
          ctx: {
            actor: { userId: "u1", role: "ADMIN", permissions: ["products:write"] },
            correlationId: "corr-1",
            workflowId: "wf-1",
            executionId: "exec-1",
            // missing claimToken, planHash, planVersion, stepId, workflowStepId, approvalEvidenceId
          },
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ActionRegistryError &&
          err.code === ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED &&
          err.statusCode === 403,
      );
    });
  });

  describe("ClarificationStateMachine & Merger", () => {
    const questions: ClarificationQuestion[] = [
      {
        id: "q_product",
        field: "productIds",
        kind: "ENTITY_SELECTION",
        message: "Which serum product?",
        options: [
          { id: "8270cdf0-538a-466f-8162-24bc394dab95", label: "Vitamin C Serum" },
          { id: "11111111-1111-4111-8111-111111111111", label: "Hyaluronic Serum" },
        ],
      },
      {
        id: "q_price",
        field: "normalizedPriceAdjustment",
        kind: "MISSING_PARAMETER",
        message: "How should the price change?",
      },
    ];

    it("blocks illegal transitions from terminal clarification states", () => {
      expect(() => assertValidClarificationTransition("RESOLVED", "OPEN")).toThrow(
        ClarificationError,
      );
      try {
        assertValidClarificationTransition("RESOLVED", "PARTIALLY_ANSWERED");
      } catch (err) {
        expect((err as ClarificationError).code).toBe(
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ALREADY_RESOLVED,
        );
      }
    });

    it("handles partial answers, validates options, preserves IF-025 reference clock, and resolves on completion", () => {
      const referenceIso = "2026-12-04T09:00:00.000+05:30";
      const partial = mergeClarificationAnswers({
        partialIntentRaw: {
          schemaVersion: "1.0",
          interpretationId: "00000000-0000-4000-8000-000000000001",
          workflowId: "00000000-0000-4000-8000-000000000002",
          referenceTimestampIso: referenceIso,
          businessTimezone: "Asia/Kolkata",
          objectiveType: "PRODUCT_PRICE_UPDATE",
          entity: "PRODUCTS",
          subObjectives: [],
          resolvedDateRange: null,
          resolvedComparisonPeriodA: null,
          resolvedComparisonPeriodB: null,
          normalizedMoneyFilter: null,
          normalizedPriceAdjustment: null,
          normalizedStockTarget: null,
          normalizedFilters: { isActive: true },
          resolvedEntities: { productIds: [], supplierIds: [] },
          canonicalScopeFingerprint: "0123456789abcdef0123456789abcdef",
          requestedOutputs: ["PRICE_PREVIEW"],
          requiredPermissions: ["products:read", "products:update_price"],
          requiresHumanApproval: true,
          autonomousExecutionBlockedByPhase: false,
          candidateActionIds: ["products.update_price"],
          promptVersion: "intent-interpreter.v2",
          providerId: "gemini",
          modelId: "gemini-2.5-flash",
        },
        questions,
        previousAnswers: [],
        newAnswers: [
          {
            questionId: "q_product",
            field: "productIds",
            productId: "8270cdf0-538a-466f-8162-24bc394dab95",
          },
        ],
        referenceTimestampIso: referenceIso,
      });

      expect(partial.isResolved).toBe(false);
      expect(partial.remainingQuestions).toHaveLength(1);
      expect(partial.remainingQuestions[0]?.id).toBe("q_price");

      // Invalid option rejected
      expect(() =>
        mergeClarificationAnswers({
          partialIntentRaw: partial.partialIntentJson,
          questions,
          previousAnswers: [],
          newAnswers: [
            {
              questionId: "q_product",
              field: "productIds",
              productId: "99999999-9999-4999-8999-999999999999",
            },
          ],
          referenceTimestampIso: referenceIso,
        }),
      ).toThrow(ClarificationError);

      // Complete second answer
      const resolved = mergeClarificationAnswers({
        partialIntentRaw: partial.partialIntentJson,
        questions,
        previousAnswers: partial.mergedAnswers,
        newAnswers: [
          {
            questionId: "q_price",
            field: "normalizedPriceAdjustment",
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          },
        ],
        referenceTimestampIso: referenceIso,
      });

      expect(resolved.isResolved).toBe(true);
      expect(resolved.remainingQuestions).toHaveLength(0);
      expect(resolved.resolvedIntent?.referenceTimestampIso).toBe(referenceIso);
      expect(resolved.resolvedIntent?.resolvedEntities.productIds).toEqual([
        "8270cdf0-538a-466f-8162-24bc394dab95",
      ]);
      expect(resolved.resolvedIntent?.normalizedPriceAdjustment).toEqual({
        operation: "PERCENTAGE_INCREASE",
        percentage: 10,
      });
    });

    it("rejects targetStock <= threshold for stock targets", () => {
      const stockQ: ClarificationQuestion[] = [
        {
          id: "q_stock",
          field: "normalizedStockTarget",
          kind: "MISSING_PARAMETER",
          message: "Provide threshold and target stock",
        },
      ];
      expect(() =>
        mergeClarificationAnswers({
          partialIntentRaw: {},
          questions: stockQ,
          previousAnswers: [],
          newAnswers: [
            {
              questionId: "q_stock",
              field: "normalizedStockTarget",
              threshold: 20,
              targetStock: 10,
            },
          ],
          referenceTimestampIso: "2026-12-04T09:00:00.000+05:30",
        }),
      ).toThrow(ClarificationError);
    });
  });
});
