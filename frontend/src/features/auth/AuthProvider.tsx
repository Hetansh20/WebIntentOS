import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { clearCachedCsrfToken } from "../../services/api-client";
import { fetchCurrentUser, loginWithCredentials, logoutSession } from "./auth.api";
import {
  AUTH_ME_QUERY_KEY,
  AuthContext,
  type AuthContextValue,
  type AuthStatus,
} from "./auth.context";
import type { AuthenticatedUserDto, LoginRequest, PermissionCode } from "./auth.schemas";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  const authQuery = useQuery({
    queryKey: AUTH_ME_QUERY_KEY,
    queryFn: fetchCurrentUser,
    retry: false,
    staleTime: 30_000,
  });

  const user = authQuery.data ?? null;

  const status: AuthStatus = authQuery.isPending
    ? "loading"
    : authQuery.isError
      ? "error"
      : user
        ? "authenticated"
        : "unauthenticated";

  const login = React.useCallback(
    async (input: LoginRequest): Promise<AuthenticatedUserDto> => {
      const authenticatedUser = await loginWithCredentials(input);
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, authenticatedUser);
      return authenticatedUser;
    },
    [queryClient],
  );

  const logout = React.useCallback(async (): Promise<void> => {
    try {
      await logoutSession();
    } finally {
      clearCachedCsrfToken();
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, null);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "auth",
      });
    }
  }, [queryClient]);

  const retryAuthCheck = React.useCallback(async (): Promise<void> => {
    await authQuery.refetch();
  }, [authQuery]);

  const permissionSet = React.useMemo(
    () => new Set<PermissionCode>(user?.permissions ?? []),
    [user?.permissions],
  );

  const hasPermission = React.useCallback(
    (permission: PermissionCode) => permissionSet.has(permission),
    [permissionSet],
  );

  const hasAllPermissions = React.useCallback(
    (permissions: readonly PermissionCode[]) =>
      permissions.length > 0 && permissions.every((perm) => permissionSet.has(perm)),
    [permissionSet],
  );

  const hasAnyPermission = React.useCallback(
    (permissions: readonly PermissionCode[]) =>
      permissions.length > 0 && permissions.some((perm) => permissionSet.has(perm)),
    [permissionSet],
  );

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      isLoading: status === "loading",
      isAuthenticated: status === "authenticated",
      error: authQuery.error instanceof Error ? authQuery.error : null,
      login,
      logout,
      retryAuthCheck,
      hasPermission,
      hasAllPermissions,
      hasAnyPermission,
    }),
    [
      user,
      status,
      authQuery.error,
      login,
      logout,
      retryAuthCheck,
      hasPermission,
      hasAllPermissions,
      hasAnyPermission,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
