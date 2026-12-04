import { isKnownPermissionCode, type PermissionCode, type RoleCode } from "@intentflow/shared";
import type { Prisma, RoleName } from "../../generated/prisma/client.js";
import type { SessionStore } from "../../security/session.service.js";
import type {
  AuthSessionRecord,
  AuthSessionWithUserRecord,
  UserCredentialRecord,
  UserWithPermissionsRecord,
} from "./auth.types.js";

function mapRoleName(roleName: RoleName): RoleCode {
  return roleName as RoleCode;
}

function extractPermissionCodes(
  rolePermissions: ReadonlyArray<{ permission: { code: string } }>,
): PermissionCode[] {
  const result: PermissionCode[] = [];
  for (const rp of rolePermissions) {
    if (isKnownPermissionCode(rp.permission.code)) {
      result.push(rp.permission.code);
    }
  }
  return result.sort();
}

export interface AuthUserRepository {
  findUserWithRolePermissionsByEmail(normalizedEmail: string): Promise<UserCredentialRecord | null>;
  findUserWithRolePermissionsById(userId: string): Promise<UserWithPermissionsRecord | null>;
}

/**
 * Prisma-backed repository for authentication credentials, RBAC permissions, and sessions.
 */
export class AuthRepository implements AuthUserRepository, SessionStore {
  private readonly prisma: Prisma.TransactionClient;

  constructor(prisma: Prisma.TransactionClient) {
    this.prisma = prisma;
  }

  async findUserWithRolePermissionsByEmail(
    normalizedEmail: string,
  ): Promise<UserCredentialRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      passwordHash: user.passwordHash,
      role: mapRoleName(user.role.name),
      permissions: extractPermissionCodes(user.role.rolePermissions),
    };
  }

  async findUserWithRolePermissionsById(userId: string): Promise<UserWithPermissionsRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      role: mapRoleName(user.role.name),
      permissions: extractPermissionCodes(user.role.rolePermissions),
    };
  }

  async createAuthSession(input: { userId: string; expiresAt: Date }): Promise<AuthSessionRecord> {
    return this.prisma.authSession.create({
      data: {
        userId: input.userId,
        sessionVersion: 1,
        expiresAt: input.expiresAt,
        lastSeenAt: new Date(),
      },
    });
  }

  async findAuthSessionWithUserById(sessionId: string): Promise<AuthSessionWithUserRecord | null> {
    const session = await this.prisma.authSession.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!session) {
      return null;
    }

    return {
      id: session.id,
      userId: session.userId,
      sessionVersion: session.sessionVersion,
      expiresAt: session.expiresAt,
      revokedAt: session.revokedAt,
      lastSeenAt: session.lastSeenAt,
      createdAt: session.createdAt,
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        isActive: session.user.isActive,
        role: mapRoleName(session.user.role.name),
        permissions: extractPermissionCodes(session.user.role.rolePermissions),
      },
    };
  }

  async revokeAuthSession(sessionId: string, revokedAt: Date): Promise<boolean> {
    const updated = await this.prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt },
    });
    return updated.count > 0;
  }

  async revokeAllUserAuthSessions(userId: string, revokedAt: Date): Promise<number> {
    const updated = await this.prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
    return updated.count;
  }

  async touchAuthSessionLastSeen(sessionId: string, seenAt: Date): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { lastSeenAt: seenAt },
    });
  }
}
