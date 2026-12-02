import { Activity, CheckCircle2, KeyRound, Lock, ShieldCheck, UserCheck } from "lucide-react";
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
import { PERMISSION_CODES, type PermissionCode } from "../auth/auth.schemas";
import { PermissionGate } from "../auth/PermissionGate";
import { useAuth } from "../auth/useAuth";

const CAPABILITY_CONTROLS: ReadonlyArray<{
  title: string;
  permission: PermissionCode;
  phaseNote: string;
}> = [
  {
    title: "Catalog Price Governance",
    permission: "products:update_price",
    phaseNote: "ADMIN only • Bulk/single price mutations",
  },
  {
    title: "Inventory Write Access",
    permission: "inventory:write",
    phaseNote: "ADMIN / MANAGER • Stock & threshold edits",
  },
  {
    title: "Payment Failure Inspection",
    permission: "payments:read",
    phaseNote: "ADMIN / MANAGER • Transaction diagnostics",
  },
  {
    title: "Draft Purchase Orders",
    permission: "purchase_orders:create",
    phaseNote: "ADMIN / MANAGER • Local PO creation",
  },
  {
    title: "Global Audit Log Access",
    permission: "audit:read_all",
    phaseNote: "ADMIN only • Organization-wide audit trail",
  },
  {
    title: "User & Role Administration",
    permission: "users:manage",
    phaseNote: "ADMIN only • RBAC administration",
  },
];

export function WorkspaceHomePage() {
  const { user, hasPermission } = useAuth();

  if (!user) {
    return null;
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Authenticated Workspace
            </h1>
            <Badge variant="success">
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Session Verified
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted">
            Signed in as <span className="font-medium text-foreground">{user.name}</span> (
            <span className="font-mono text-xs text-primary-hover">{user.email}</span>) with{" "}
            <span className="font-mono text-xs text-foreground">{user.role}</span> access.
          </p>
        </div>

        <Link to="/app/system">
          <Button variant="outline" size="sm">
            <Activity className="h-4 w-4" aria-hidden="true" />
            Open System Diagnostics
          </Button>
        </Link>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Active Identity & Session Posture</CardTitle>
              <Badge variant="accent">{user.role}</Badge>
            </div>
            <CardDescription>
              Resolved server-side from HttpOnly JWT and active PostgreSQL session state.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-3 border-t border-border pt-3">
              <span className="text-muted">User ID</span>
              <span className="truncate font-mono text-foreground">{user.id}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Role</span>
              <span className="font-mono text-primary-hover">{user.role}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Granted Permissions</span>
              <span className="font-mono text-foreground">
                {user.permissions.length} / {PERMISSION_CODES.length}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted">Mutation Protection</span>
              <span className="font-mono text-success">Signed Double-Submit CSRF + Origin</span>
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>PermissionGate Preview Controls</CardTitle>
              <ShieldCheck className="h-4 w-4 text-primary-hover" aria-hidden="true" />
            </div>
            <CardDescription>
              UI visibility adapts to role permissions; backend middleware remains authoritative.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {CAPABILITY_CONTROLS.map((cap) => (
              <div
                key={cap.permission}
                className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-sidebar px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">{cap.title}</div>
                  <div className="truncate text-[11px] text-muted">{cap.phaseNote}</div>
                </div>
                <PermissionGate
                  permission={cap.permission}
                  fallback={
                    <Badge variant="default" className="shrink-0 text-muted">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Restricted
                    </Badge>
                  }
                >
                  <Badge variant="success" className="shrink-0">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Permitted
                  </Badge>
                </PermissionGate>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary-hover" aria-hidden="true" />
            <CardTitle>PostgreSQL RBAC Permission Matrix</CardTitle>
          </div>
          <CardDescription>
            Live capability breakdown evaluated for your authenticated session.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {PERMISSION_CODES.map((code) => {
              const granted = hasPermission(code);
              return (
                <div
                  key={code}
                  className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs ${
                    granted
                      ? "border-success/30 bg-success/5 text-foreground"
                      : "border-border bg-sidebar/60 text-muted"
                  }`}
                >
                  <span className="truncate font-mono">{code}</span>
                  <span className={granted ? "text-success" : "text-muted/60"}>
                    {granted ? "ALLOW" : "DENY"}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
