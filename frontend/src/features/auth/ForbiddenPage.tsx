import { ShieldAlert, ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import type { PermissionCode } from "./auth.schemas";
import { useAuth } from "./useAuth";

export interface ForbiddenPageProps {
  requiredPermissions?: readonly PermissionCode[];
}

export function ForbiddenPage({ requiredPermissions }: ForbiddenPageProps) {
  const { user } = useAuth();

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-xl items-center justify-center px-4 py-10">
      <Card className="w-full border-error/40">
        <CardHeader className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-md border border-error/40 bg-error/15 text-error">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <Badge variant="error">HTTP 403 • Forbidden</Badge>
              <CardTitle className="mt-1.5 text-lg">Access Denied</CardTitle>
            </div>
          </div>
          <CardDescription>
            Your current role does not grant permission to access this resource or operation.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {user ? (
            <div className="rounded-md border border-border bg-sidebar p-3 text-xs text-muted">
              <div>
                Signed in as <span className="font-medium text-foreground">{user.email}</span> (
                <span className="font-mono text-primary-hover">{user.role}</span>)
              </div>
              {requiredPermissions && requiredPermissions.length > 0 ? (
                <div className="mt-2">
                  Required permission(s):{" "}
                  <span className="font-mono text-foreground">
                    {requiredPermissions.join(", ")}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Link to="/app">
              <Button variant="default" size="sm">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Return to Workspace
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
