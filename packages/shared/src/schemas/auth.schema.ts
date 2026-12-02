import { z } from "zod";
import { permissionCodeSchema, roleCodeSchema } from "../permissions/permissions.js";
import { createApiSuccessSchema } from "./system.schema.js";

export const AUTH_ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  ACCOUNT_INACTIVE: "ACCOUNT_INACTIVE",
  SESSION_REVOKED: "SESSION_REVOKED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  CSRF_INVALID: "CSRF_INVALID",
  ORIGIN_FORBIDDEN: "ORIGIN_FORBIDDEN",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
} as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

export const loginRequestSchema = z
  .object({
    email: z
      .string()
      .trim()
      .min(1, "Email is required")
      .email("Enter a valid email address")
      .max(254, "Email is too long"),
    password: z
      .string()
      .min(1, "Password is required")
      .max(72, "Password must not exceed 72 bytes"),
  })
  .strict();

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authenticatedUserSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    email: z.string().email(),
    role: roleCodeSchema,
    permissions: z.array(permissionCodeSchema),
  })
  .strict();

export type AuthenticatedUserDto = z.infer<typeof authenticatedUserSchema>;

export const authUserDataSchema = z
  .object({
    user: authenticatedUserSchema,
  })
  .strict();

export const authUserResponseSchema = createApiSuccessSchema(authUserDataSchema);
export type AuthUserResponse = z.infer<typeof authUserResponseSchema>;

export const csrfDataSchema = z
  .object({
    csrfToken: z.string().min(1),
  })
  .strict();

export const csrfResponseSchema = createApiSuccessSchema(csrfDataSchema);
export type CsrfResponse = z.infer<typeof csrfResponseSchema>;

export const logoutDataSchema = z
  .object({
    loggedOut: z.literal(true),
  })
  .strict();

export const logoutResponseSchema = createApiSuccessSchema(logoutDataSchema);
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;
