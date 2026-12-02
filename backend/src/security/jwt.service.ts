import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { AppError } from "../errors/app-error.js";

const uuidSchema = z.string().uuid();

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
  sessionVersion: number;
}

export interface JwtServiceConfig {
  secret: string;
  issuer: string;
  audience: string;
  expiresInSeconds: number;
}

export class JwtService {
  private readonly secretKey: Uint8Array;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly expiresInSeconds: number;

  constructor(config: JwtServiceConfig) {
    if (config.secret.length < 32) {
      throw new Error("JWT secret must be at least 32 characters.");
    }
    this.secretKey = new TextEncoder().encode(config.secret);
    this.issuer = config.issuer;
    this.audience = config.audience;
    this.expiresInSeconds = config.expiresInSeconds;
  }

  async signAccessToken(claims: AccessTokenClaims): Promise<string> {
    return new SignJWT({
      sid: claims.sessionId,
      sv: claims.sessionVersion,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(claims.userId)
      .setJti(claims.sessionId)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.expiresInSeconds}s`)
      .sign(this.secretKey);
  }

  async verifyAccessToken(
    token: string,
    options: { allowExpiredForLogout?: boolean } = {},
  ): Promise<AccessTokenClaims> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.secretKey, {
        algorithms: ["HS256"],
        issuer: this.issuer,
        audience: this.audience,
        ...(options.allowExpiredForLogout ? { currentDate: new Date(0) } : {}),
      });

      if (protectedHeader.alg !== "HS256") {
        throw new Error("Unexpected JWT algorithm");
      }

      const sub = payload.sub;
      const jti = payload.jti;
      const sid = payload.sid;
      const sv = payload.sv;

      if (
        typeof sub !== "string" ||
        typeof jti !== "string" ||
        typeof sid !== "string" ||
        sid !== jti ||
        typeof sv !== "number" ||
        !Number.isInteger(sv) ||
        sv < 1 ||
        !uuidSchema.safeParse(sub).success ||
        !uuidSchema.safeParse(sid).success
      ) {
        throw new Error("Invalid required JWT claims");
      }

      return {
        userId: sub,
        sessionId: sid,
        sessionVersion: sv,
      };
    } catch {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication token is invalid or expired.");
    }
  }
}
