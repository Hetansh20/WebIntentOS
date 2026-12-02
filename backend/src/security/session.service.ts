import type {
  AuthSessionRecord,
  AuthSessionWithUserRecord,
  UserWithPermissionsRecord,
} from "../modules/auth/auth.types.js";

export interface SessionStore {
  createAuthSession(input: { userId: string; expiresAt: Date }): Promise<AuthSessionRecord>;
  findAuthSessionWithUserById(sessionId: string): Promise<AuthSessionWithUserRecord | null>;
  revokeAuthSession(sessionId: string, revokedAt: Date): Promise<boolean>;
  revokeAllUserAuthSessions(userId: string, revokedAt: Date): Promise<number>;
  touchAuthSessionLastSeen(sessionId: string, seenAt: Date): Promise<void>;
}

export interface ValidatedSession {
  session: AuthSessionRecord;
  user: UserWithPermissionsRecord;
}

export type SessionValidationResult =
  | { valid: true; session: AuthSessionRecord; user: UserWithPermissionsRecord }
  | {
      valid: false;
      reason:
        "NOT_FOUND" | "USER_MISMATCH" | "VERSION_MISMATCH" | "REVOKED" | "EXPIRED" | "INACTIVE";
    };

const LAST_SEEN_TOUCH_INTERVAL_MS = 60_000;

/**
 * Manages persisted authentication sessions with explicit revocation and expiry checks.
 */
export class SessionService {
  private readonly store: SessionStore;
  private readonly sessionTtlSeconds: number;

  constructor(store: SessionStore, sessionTtlSeconds: number) {
    this.store = store;
    this.sessionTtlSeconds = sessionTtlSeconds;
  }

  async createSession(userId: string): Promise<AuthSessionRecord> {
    const expiresAt = new Date(Date.now() + this.sessionTtlSeconds * 1000);
    return this.store.createAuthSession({ userId, expiresAt });
  }

  async validateSessionDetailed(
    sessionId: string,
    expectedUserId: string,
    expectedSessionVersion: number,
  ): Promise<SessionValidationResult> {
    const record = await this.store.findAuthSessionWithUserById(sessionId);
    if (!record) {
      return { valid: false, reason: "NOT_FOUND" };
    }

    const now = new Date();
    if (record.userId !== expectedUserId) {
      return { valid: false, reason: "USER_MISMATCH" };
    }
    if (record.sessionVersion !== expectedSessionVersion) {
      return { valid: false, reason: "VERSION_MISMATCH" };
    }
    if (record.revokedAt !== null) {
      return { valid: false, reason: "REVOKED" };
    }
    if (record.expiresAt.getTime() <= now.getTime()) {
      return { valid: false, reason: "EXPIRED" };
    }
    if (!record.user.isActive) {
      return { valid: false, reason: "INACTIVE" };
    }

    const shouldTouch =
      !record.lastSeenAt ||
      now.getTime() - record.lastSeenAt.getTime() >= LAST_SEEN_TOUCH_INTERVAL_MS;
    if (shouldTouch) {
      await this.store.touchAuthSessionLastSeen(record.id, now).catch(() => undefined);
    }

    return {
      valid: true,
      session: {
        id: record.id,
        userId: record.userId,
        sessionVersion: record.sessionVersion,
        expiresAt: record.expiresAt,
        revokedAt: record.revokedAt,
        lastSeenAt: shouldTouch ? now : record.lastSeenAt,
        createdAt: record.createdAt,
      },
      user: record.user,
    };
  }

  async validateSession(
    sessionId: string,
    expectedUserId: string,
    expectedSessionVersion: number,
  ): Promise<ValidatedSession | null> {
    const result = await this.validateSessionDetailed(
      sessionId,
      expectedUserId,
      expectedSessionVersion,
    );
    if (!result.valid) {
      return null;
    }
    return { session: result.session, user: result.user };
  }

  async revokeSession(sessionId: string, expectedUserId?: string): Promise<boolean> {
    if (expectedUserId) {
      const existing = await this.store.findAuthSessionWithUserById(sessionId);
      if (!existing || existing.userId !== expectedUserId) {
        return false;
      }
    }
    return this.store.revokeAuthSession(sessionId, new Date());
  }

  async revokeAllUserSessions(userId: string): Promise<number> {
    return this.store.revokeAllUserAuthSessions(userId, new Date());
  }
}
