import type { CookieOptions, Response } from "express";

export const AUTH_COOKIE_NAME = "intentflow_token";
export const CSRF_COOKIE_NAME = "intentflow_csrf";

export class CookieService {
  private readonly secure: boolean;
  private readonly sessionTtlMs: number;

  constructor(options: { secure: boolean; sessionTtlSeconds: number }) {
    this.secure = options.secure;
    this.sessionTtlMs = options.sessionTtlSeconds * 1000;
  }

  private getAuthCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: "lax",
      path: "/",
    };
  }

  private getCsrfCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: "lax",
      path: "/",
    };
  }

  setAuthCookie(res: Response, jwtToken: string): void {
    res.cookie(AUTH_COOKIE_NAME, jwtToken, {
      ...this.getAuthCookieOptions(),
      maxAge: this.sessionTtlMs,
    });
  }

  clearAuthCookie(res: Response): void {
    res.clearCookie(AUTH_COOKIE_NAME, this.getAuthCookieOptions());
  }

  setCsrfCookie(res: Response, nonce: string, maxAgeMs: number): void {
    res.cookie(CSRF_COOKIE_NAME, nonce, {
      ...this.getCsrfCookieOptions(),
      maxAge: maxAgeMs,
    });
  }

  clearCsrfCookie(res: Response): void {
    res.clearCookie(CSRF_COOKIE_NAME, this.getCsrfCookieOptions());
  }
}
