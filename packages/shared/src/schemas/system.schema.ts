import { z } from "zod";

export const apiErrorDetailSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const apiErrorResponseSchema = z
  .object({
    ok: z.literal(false),
    correlationId: z.string().min(1),
    error: apiErrorDetailSchema,
  })
  .strict();

export function createApiSuccessSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z
    .object({
      ok: z.literal(true),
      correlationId: z.string().min(1),
      data: dataSchema,
    })
    .strict();
}

export const healthDataSchema = z
  .object({
    service: z.string().min(1),
    status: z.literal("ok"),
    version: z.string().min(1),
    timestamp: z.iso.datetime(),
  })
  .strict();

export type HealthData = z.infer<typeof healthDataSchema>;

export const healthResponseSchema = createApiSuccessSchema(healthDataSchema);
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readinessChecksSchema = z
  .object({
    database: z.enum(["connected", "unavailable"]),
  })
  .strict();

export const readinessReadyDataSchema = z
  .object({
    status: z.literal("ready"),
    checks: z
      .object({
        database: z.literal("connected"),
      })
      .strict(),
  })
  .strict();

export const readinessNotReadyDataSchema = z
  .object({
    status: z.literal("not_ready"),
    checks: z
      .object({
        database: z.literal("unavailable"),
      })
      .strict(),
  })
  .strict();

export const readinessReadyResponseSchema = createApiSuccessSchema(readinessReadyDataSchema);

export const readinessUnavailableResponseSchema = z
  .object({
    ok: z.literal(false),
    correlationId: z.string().min(1),
    data: readinessNotReadyDataSchema,
    error: apiErrorDetailSchema,
  })
  .strict();

export const readinessResponseSchema = z.union([
  readinessReadyResponseSchema,
  readinessUnavailableResponseSchema,
]);

export type ReadinessData =
  z.infer<typeof readinessReadyDataSchema> | z.infer<typeof readinessNotReadyDataSchema>;
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
