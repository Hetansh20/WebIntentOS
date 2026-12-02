import { KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "../../components/business/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { useAuth } from "../auth/useAuth";

export function AccountPage() {
  const { user, logout } = useAuth();
  const permissions = user?.permissions ?? [];
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account & Session Security"
        description="Inspect your active RBAC profile, granted permissions, and session security controls."
        badge={user?.role ? <Badge variant="accent">{user.role}</Badge> : undefined}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={signingOut}
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {signingOut ? "Signing out..." : "Sign Out"}
          </Button>
        }
      />

      <Alert variant="info">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
        <div>
          <AlertTitle>Cookie-Only Session & CSRF Protection</AlertTitle>
          <AlertDescription>
            Authentication tokens are stored exclusively in server-issued HttpOnly cookies paired
            with memory-only CSRF validation tokens. Nothing is stored in browser storage.
          </AlertDescription>
        </div>
      </Alert>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Identity Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-muted">Full Name</dt>
                <dd className="font-medium text-foreground">{user?.name ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Email</dt>
                <dd className="font-mono text-foreground">{user?.email ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Assigned Role</dt>
                <dd className="mt-1">
                  <Badge variant="accent">{user?.role ?? "UNKNOWN"}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">User ID</dt>
                <dd className="font-mono text-xs text-muted">{user?.id ?? "—"}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Granted Permissions ({permissions.length})</CardTitle>
            <KeyRound className="h-4 w-4 text-muted" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-1.5">
              {permissions.map((perm) => (
                <Badge key={perm} variant="default" className="font-mono text-[11px]">
                  {perm}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
