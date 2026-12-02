import type { NextFunction, Request, Response } from "express";
import {
  AUTH_ERROR_CODES,
  type AuthUserResponse,
  type CsrfResponse,
  type LogoutResponse,
} from "@intentflow/shared";
import { AppError } from "../../errors/app-error.js";
import type { CookieService } from "../../security/cookie.service.js";
import { loginRequestSchema } from "./auth.schemas.js";
import { toAuthenticatedUserDto, type AuthService } from "./auth.service.js";

function setNoStoreHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
}

export class AuthController {
  private readonly authService: AuthService;
  private readonly cookieService: CookieService;

  constructor(authService: AuthService, cookieService: CookieService) {
    this.authService = authService;
    this.cookieService = cookieService;
  }

  getCsrf = (req: Request, res: Response): void => {
    setNoStoreHeaders(res);
    const challenge = this.authService.issueCsrfChallenge(req.authSessionId ?? req.auth?.sessionId);
    this.cookieService.setCsrfCookie(res, challenge.csrfNonce, challenge.csrfMaxAgeMs);

    const payload: CsrfResponse = {
      ok: true,
      correlationId: req.correlationId,
      data: {
        csrfToken: challenge.csrfToken,
      },
    };
    res.status(200).json(payload);
  };

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    setNoStoreHeaders(res);
    try {
      const parsed = loginRequestSchema.parse(req.body);
      const result = await this.authService.login(parsed.email, parsed.password, {
        correlationId: req.correlationId,
      });

      this.cookieService.setAuthCookie(res, result.accessToken);
      this.cookieService.setCsrfCookie(res, result.csrfNonce, result.csrfMaxAgeMs);

      const payload: AuthUserResponse = {
        ok: true,
        correlationId: req.correlationId,
        data: {
          user: toAuthenticatedUserDto(result.user),
        },
      };
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  };

  me = (req: Request, res: Response, next: NextFunction): void => {
    setNoStoreHeaders(res);
    if (!req.auth) {
      next(new AppError(401, AUTH_ERROR_CODES.UNAUTHENTICATED, "Authentication is required."));
      return;
    }

    const payload: AuthUserResponse = {
      ok: true,
      correlationId: req.correlationId,
      data: {
        user: toAuthenticatedUserDto(req.auth),
      },
    };
    res.status(200).json(payload);
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    setNoStoreHeaders(res);
    try {
      const sessionId = req.authSessionId ?? req.auth?.sessionId;
      const userId = req.auth?.userId;
      await this.authService.logout(sessionId, userId, {
        correlationId: req.correlationId,
      });

      this.cookieService.clearAuthCookie(res);
      this.cookieService.clearCsrfCookie(res);

      const payload: LogoutResponse = {
        ok: true,
        correlationId: req.correlationId,
        data: {
          loggedOut: true,
        },
      };
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  };
}
