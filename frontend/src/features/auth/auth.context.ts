import * as React from "react";
import type { AuthenticatedUserDto, LoginRequest, PermissionCode } from "./auth.schemas";

export const AUTH_ME_QUERY_KEY = ["auth", "me"] as const;

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error";

export interface AuthContextValue {
  user: AuthenticatedUserDto | null;
  status: AuthStatus;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: Error | null;
  login: (input: LoginRequest) => Promise<AuthenticatedUserDto>;
  logout: () => Promise<void>;
  retryAuthCheck: () => Promise<void>;
  hasPermission: (permission: PermissionCode) => boolean;
  hasAllPermissions: (permissions: readonly PermissionCode[]) => boolean;
  hasAnyPermission: (permissions: readonly PermissionCode[]) => boolean;
}

export const AuthContext = React.createContext<AuthContextValue | null>(null);
