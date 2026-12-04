export interface BoundedRetryConfig {
  maxAttempts: number;
  initialBackoffMs: number;
  maxBackoffMs: number;
}

export const DEFAULT_SAFE_RETRY_CONFIG: BoundedRetryConfig = {
  maxAttempts: 3,
  initialBackoffMs: 250,
  maxBackoffMs: 2000,
};

export function resolveEffectiveMaxAttempts(actionMaxAttempts: number): number {
  if (!Number.isFinite(actionMaxAttempts) || actionMaxAttempts < 1) {
    return 1;
  }
  return Math.min(Math.trunc(actionMaxAttempts), DEFAULT_SAFE_RETRY_CONFIG.maxAttempts);
}

export function computeBoundedBackoffMs(params: {
  attemptNumber: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  jitterMs?: number;
}): number {
  const initial = Math.max(
    50,
    params.initialBackoffMs ?? DEFAULT_SAFE_RETRY_CONFIG.initialBackoffMs,
  );
  const max = Math.max(initial, params.maxBackoffMs ?? DEFAULT_SAFE_RETRY_CONFIG.maxBackoffMs);
  const exp = initial * 2 ** Math.max(0, params.attemptNumber - 1);
  const jitter = Math.max(0, Math.min(params.jitterMs ?? 0, 100));
  return Math.min(max, exp + jitter);
}

export function hasRemainingRetryBudget(params: {
  currentAttemptsUsed: number;
  maxAttempts: number;
  nowMs: number;
  backoffMs: number;
  deadlineMs?: number | null;
}): { allowed: boolean; reason?: string } {
  if (params.currentAttemptsUsed >= params.maxAttempts) {
    return {
      allowed: false,
      reason: `Retry budget exhausted (${params.currentAttemptsUsed}/${params.maxAttempts} attempts used).`,
    };
  }
  if (
    params.deadlineMs !== undefined &&
    params.deadlineMs !== null &&
    params.nowMs + params.backoffMs >= params.deadlineMs
  ) {
    return {
      allowed: false,
      reason: "Next retry window exceeds overall workflow deadline.",
    };
  }
  return { allowed: true };
}
