import crypto from "node:crypto";

export interface CsrfChallenge {
  nonce: string;
  token: string;
  maxAgeMs: number;
}

export class CsrfService {
  private readonly secret: string;
  private readonly defaultTtlMs: number;

  constructor(secret: string, defaultTtlMs = 2 * 60 * 60 * 1000) {
    if (secret.length < 32) {
      throw new Error("CSRF secret must be at least 32 characters.");
    }
    this.secret = secret;
    this.defaultTtlMs = defaultTtlMs;
  }

  private signPayload(payload: string): string {
    return crypto.createHmac("sha256", this.secret).update(payload).digest("hex");
  }

  private static timingSafeEqualString(a: string, b: string): boolean {
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    if (bufA.length !== bufB.length || bufA.length === 0) {
      return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
  }

  issueChallenge(scopeId: string, ttlMs: number = this.defaultTtlMs): CsrfChallenge {
    const nonce = crypto.randomBytes(32).toString("hex");
    const expiresAtMs = Date.now() + ttlMs;
    const payload = `v1.${nonce}.${scopeId}.${expiresAtMs}`;
    const signature = this.signPayload(payload);
    return {
      nonce,
      token: `${payload}.${signature}`,
      maxAgeMs: ttlMs,
    };
  }

  verifyToken(params: {
    cookieNonce: string | undefined;
    headerToken: string | undefined;
    expectedScopeId: string;
  }): { valid: boolean; reason?: string } {
    const { cookieNonce, headerToken, expectedScopeId } = params;

    if (!cookieNonce || !headerToken) {
      return { valid: false, reason: "Missing CSRF cookie or header" };
    }

    const parts = headerToken.split(".");
    if (parts.length !== 5) {
      return { valid: false, reason: "Malformed CSRF token" };
    }

    const [version, tokenNonce, scopeId, expiresAtStr, providedSig] = parts as [
      string,
      string,
      string,
      string,
      string,
    ];

    if (version !== "v1" || !tokenNonce || !scopeId || !expiresAtStr || !providedSig) {
      return { valid: false, reason: "Invalid CSRF token structure" };
    }

    const expiresAtMs = Number(expiresAtStr);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
      return { valid: false, reason: "CSRF token expired" };
    }

    if (!CsrfService.timingSafeEqualString(scopeId, expectedScopeId)) {
      return { valid: false, reason: "CSRF token scope mismatch" };
    }

    if (!CsrfService.timingSafeEqualString(cookieNonce, tokenNonce)) {
      return { valid: false, reason: "CSRF cookie mismatch" };
    }

    const payload = `${version}.${tokenNonce}.${scopeId}.${expiresAtStr}`;
    const expectedSig = this.signPayload(payload);
    if (!CsrfService.timingSafeEqualString(providedSig, expectedSig)) {
      return { valid: false, reason: "CSRF signature invalid" };
    }

    return { valid: true };
  }
}
