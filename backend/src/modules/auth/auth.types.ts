import type { PermissionCode, RoleCode } from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";

export interface AuthSessionRecord {
  id: string;
  userId: string;
  sessionVersion: number;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
  createdAt: Date;
}

export interface UserWithPermissionsRecord {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  role: RoleCode;
  permissions: PermissionCode[];
}

export interface UserCredentialRecord extends UserWithPermissionsRecord {
  passwordHash: string | null;
}

export interface AuthSessionWithUserRecord extends AuthSessionRecord {
  user: UserWithPermissionsRecord;
}

export interface LoginResult {
  user: AuthenticatedUser;
  accessToken: string;
  csrfToken: string;
  csrfNonce: string;
  csrfMaxAgeMs: number;
}

export interface CsrfChallengeResult {
  csrfToken: string;
  csrfNonce: string;
  csrfMaxAgeMs: number;
}

export interface AuthMetadataContext {
  correlationId: string;
  ip?: string;
  userAgent?: string;
}
