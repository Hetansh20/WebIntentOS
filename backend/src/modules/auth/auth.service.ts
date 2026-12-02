import { AUTH_ERROR_CODES, type AuthenticatedUserDto } from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { AppError } from "../../errors/app-error.js";
import type { CsrfService } from "../../security/csrf.service.js";
import type { JwtService } from "../../security/jwt.service.js";
import { PasswordService } from "../../security/password.service.js";
import type { SessionService } from "../../security/session.service.js";
import type { AppLogger } from "../../utils/logger.js";
import type { AuthUserRepository } from "./auth.repository.js";
import type { AuthMetadataContext, CsrfChallengeResult, LoginResult } from "./auth.types.js";

export function toAuthenticatedUserDto(actor: AuthenticatedUser): AuthenticatedUserDto {
  return {
    id: actor.userId,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    permissions: [...actor.permissions],
  };
}

export interface AuthServiceDeps {
  userRepo: AuthUserRepository;
  passwordService: PasswordService;
  jwtService: JwtService;
  sessionService: SessionService;
  csrfService: CsrfService;
  logger: AppLogger;
}

/**
 * Coordinates authentication, credential verification, session creation, and revocation.
 */
export class AuthService {
  private readonly userRepo: AuthUserRepository;
  private readonly passwordService: PasswordService;
  private readonly jwtService: JwtService;
  private readonly sessionService: SessionService;
  private readonly csrfService: CsrfService;
  private readonly logger: AppLogger;

  constructor(deps: AuthServiceDeps) {
    this.userRepo = deps.userRepo;
    this.passwordService = deps.passwordService;
    this.jwtService = deps.jwtService;
    this.sessionService = deps.sessionService;
    this.csrfService = deps.csrfService;
    this.logger = deps.logger;
  }

  issueCsrfChallenge(sessionId?: string): CsrfChallengeResult {
    const scopeId = sessionId ?? "preauth";
    const challenge = this.csrfService.issueChallenge(scopeId);
    return {
      csrfToken: challenge.token,
      csrfNonce: challenge.nonce,
      csrfMaxAgeMs: challenge.maxAgeMs,
    };
  }

  async login(
    rawEmail: string,
    password: string,
    context: AuthMetadataContext,
  ): Promise<LoginResult> {
    const email = PasswordService.normalizeEmail(rawEmail);
    const user = await this.userRepo.findUserWithRolePermissionsByEmail(email);

    const passwordValid = await this.passwordService.verify(password, user?.passwordHash ?? null);

    if (!user || !passwordValid || !user.isActive) {
      this.logger.warn(
        {
          event: "auth.login_failure",
          correlationId: context.correlationId,
          reason: !user ? "unknown_account" : !user.isActive ? "inactive_account" : "bad_password",
        },
        "Authentication failed",
      );
      throw new AppError(401, AUTH_ERROR_CODES.INVALID_CREDENTIALS, "Invalid email or password.");
    }

    const session = await this.sessionService.createSession(user.id);
    const accessToken = await this.jwtService.signAccessToken({
      userId: user.id,
      sessionId: session.id,
      sessionVersion: session.sessionVersion,
    });

    const csrfChallenge = this.csrfService.issueChallenge(session.id);

    this.logger.info(
      {
        event: "auth.login_success",
        correlationId: context.correlationId,
        userId: user.id,
        role: user.role,
        sessionId: session.id,
      },
      "User signed in",
    );

    return {
      user: {
        userId: user.id,
        sessionId: session.id,
        name: user.name,
        email: user.email,
        role: user.role,
        permissions: user.permissions,
      },
      accessToken,
      csrfToken: csrfChallenge.token,
      csrfNonce: csrfChallenge.nonce,
      csrfMaxAgeMs: csrfChallenge.maxAgeMs,
    };
  }

  async logout(
    sessionId: string | undefined,
    userId: string | undefined,
    context: AuthMetadataContext,
  ): Promise<void> {
    if (sessionId) {
      await this.sessionService.revokeSession(sessionId, userId);
      this.logger.info(
        {
          event: "auth.logout",
          correlationId: context.correlationId,
          userId,
          sessionId,
        },
        "Session revoked on logout",
      );
    }
  }
}
