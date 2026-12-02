import type { AuthenticatedUser } from "../engines/permissions/permission.types.js";

declare global {
  namespace Express {
    interface Request {
      correlationId: string;
      auth?: AuthenticatedUser;
      authSessionId?: string;
    }
  }
}

export {};
