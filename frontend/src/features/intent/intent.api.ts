import {
  createApiSuccessSchema,
  interpretIntentDataSchema,
  planWorkflowResponseDataSchema,
  workflowExecutionResultSchema,
  workflowApprovalDtoSchema,
  approvalDecisionResponseSchema,
  workflowRecoveryResponseDtoSchema,
  workflowVerificationRunDtoSchema,
  type InterpretIntentData,
  type PlanWorkflowResponseData,
  type WorkflowExecutionResult,
  type WorkflowApprovalDto,
  type ApprovalDecisionResponse,
  type WorkflowRecoveryResponseDto,
  type WorkflowVerificationRunDto,
} from "@intentflow/shared";
import { z } from "zod";
import { API_BASE_URL, mutateJsonAndValidate, requestAndValidate } from "../../services/api-client";

const intentResponseSchema = createApiSuccessSchema(interpretIntentDataSchema);
const planResponseSchema = createApiSuccessSchema(planWorkflowResponseDataSchema);
const executionResponseSchema = createApiSuccessSchema(workflowExecutionResultSchema);
const approvalListSchema = createApiSuccessSchema(z.array(workflowApprovalDtoSchema));
const approvalDecisionSchema = createApiSuccessSchema(approvalDecisionResponseSchema);
const recoveryResponse = createApiSuccessSchema(workflowRecoveryResponseDtoSchema);
const verificationResponse = createApiSuccessSchema(workflowVerificationRunDtoSchema);

export async function submitIntent(objective: string): Promise<InterpretIntentData> {
  const response = await mutateJsonAndValidate(`${API_BASE_URL}/intents`, intentResponseSchema, {
    method: "POST",
    body: { objective },
  });
  return response.data.data;
}

export async function planWorkflow(workflowId: string): Promise<PlanWorkflowResponseData> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/plan`,
    planResponseSchema,
    { method: "POST", body: {} },
  );
  return response.data.data;
}

export async function executeWorkflow(workflowId: string): Promise<WorkflowExecutionResult> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/execute`,
    executionResponseSchema,
    { method: "POST", body: {} },
  );
  return response.data.data;
}

export async function fetchApprovals(workflowId: string): Promise<WorkflowApprovalDto[]> {
  const response = await requestAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/approvals`,
    approvalListSchema,
  );
  return response.data.data;
}

export async function approveWorkflow(
  workflowId: string,
  approval: WorkflowApprovalDto,
): Promise<ApprovalDecisionResponse> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/approve`,
    approvalDecisionSchema,
    {
      method: "POST",
      body: {
        approvalId: approval.id,
        expectedDecisionVersion: approval.decisionVersion,
        expectedPayloadHash: approval.payloadHash,
        expectedSnapshotHash: approval.snapshotHash,
        continueExecution: true,
      },
    },
  );
  return response.data.data;
}

export async function rejectWorkflow(
  workflowId: string,
  approval: WorkflowApprovalDto,
): Promise<ApprovalDecisionResponse> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/reject`,
    approvalDecisionSchema,
    {
      method: "POST",
      body: {
        approvalId: approval.id,
        expectedDecisionVersion: approval.decisionVersion,
        reason: "Rejected by the authenticated user.",
      },
    },
  );
  return response.data.data;
}

export async function recoverWorkflow(workflowId: string): Promise<WorkflowRecoveryResponseDto> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/recover`,
    recoveryResponse,
    { method: "POST", body: {} },
  );
  return response.data.data;
}

export async function verifyWorkflow(workflowId: string): Promise<WorkflowVerificationRunDto> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/verify`,
    verificationResponse,
    { method: "POST", body: {} },
  );
  return response.data.data;
}

export async function fetchClarifications(
  workflowId: string,
): Promise<Array<Record<string, unknown>>> {
  const response = await requestAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/clarifications`,
    createApiSuccessSchema(z.array(z.record(z.string(), z.unknown()))),
  );
  return response.data.data;
}

export async function submitClarification(
  workflowId: string,
  answers: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await mutateJsonAndValidate(
    `${API_BASE_URL}/workflows/${workflowId}/clarify`,
    createApiSuccessSchema(z.record(z.string(), z.unknown())),
    { method: "POST", body: { answers } },
  );
  return response.data.data;
}
