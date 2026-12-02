import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import type { PermissionCode } from "./auth.schemas";
import { ForbiddenPage } from "./ForbiddenPage";
import { sanitizeRedirectTarget } from "./redirect.utils";
import { useAuth } from "./useAuth";

export interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredPermission?: PermissionCode;
  requiredPermissions?: readonly PermissionCode[];
}

export function ProtectedRoute({
  children,
  requiredPermission,
  requiredPermissions,
}: ProtectedRouteProps) {
  const location = useLocation();
  const { status, isAuthenticated, error, retryAuthCheck, hasPermission, hasAllPermissions } =
    useAuth();

  if (status === "loading") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-foreground"
      >
        <div className="w-full max-w-md space-y-4 rounded-lg border border-border bg-surface p-6">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-primary-hover" aria-hidden="true" />
            <span className="text-sm font-medium">Verifying IntentFlow session...</span>
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
        <div className="w-full max-w-lg space-y-4">
          <Alert variant="error">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <AlertTitle>Session Verification Failed</AlertTitle>
              <AlertDescription>
                {error?.message ?? "Unable to reach the authentication service."}
              </AlertDescription>
            </div>
          </Alert>
          <Button variant="outline" onClick={() => void retryAuthCheck()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry Connection
          </Button>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const requestedPath = sanitizeRedirectTarget(`${location.pathname}${location.search}`);
    const loginPath = `/login?next=${encodeURIComponent(requestedPath)}`;
    return <Navigate to={loginPath} replace />;
  }

  const requiredList: PermissionCode[] = [];
  if (requiredPermission) requiredList.push(requiredPermission);
  if (requiredPermissions) requiredList.push(...requiredPermissions);

  if (requiredList.length > 0) {
    const allowed =
      requiredList.length === 1 && requiredList[0]
        ? hasPermission(requiredList[0])
        : hasAllPermissions(requiredList);
    if (!allowed) {
      return <ForbiddenPage requiredPermissions={requiredList} />;
    }
  }

  return <>{children}</>;
}
