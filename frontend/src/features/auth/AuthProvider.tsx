import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { clearCachedCsrfToken, resetSessionRequestEpoch } from "../../services/api-client";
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

  const clearBusinessCaches = React.useCallback(async () => {
    resetSessionRequestEpoch();
    await queryClient.cancelQueries({
      predicate: (query) => query.queryKey[0] !== "auth",
    });
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== "auth",
    });
    queryClient.getMutationCache().clear();
  }, [queryClient]);

  const prevIdentityRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const nextIdentity = user ? `${user.id}:${user.role}:${user.email}` : null;
    if (prevIdentityRef.current !== null && prevIdentityRef.current !== nextIdentity) {
      void clearBusinessCaches();
    }
    prevIdentityRef.current = nextIdentity;
  }, [user, clearBusinessCaches]);

  const login = React.useCallback(
    async (input: LoginRequest): Promise<AuthenticatedUserDto> => {
      await clearBusinessCaches();
      const authenticatedUser = await loginWithCredentials(input);
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, authenticatedUser);
      return authenticatedUser;
    },
    [queryClient, clearBusinessCaches],
  );

  const logout = React.useCallback(async (): Promise<void> => {
    try {
      await logoutSession();
    } finally {
      clearCachedCsrfToken();
      await clearBusinessCaches();
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, null);
    }
  }, [queryClient, clearBusinessCaches]);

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
