import { AlertTriangle, Inbox, Lock, RefreshCw } from "lucide-react";
import type * as React from "react";
import { formatApiErrorMessage } from "../../lib/format";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { Skeleton } from "../ui/skeleton";

export function LoadingSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <Skeleton className="h-5 w-48" />
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center px-6 py-12 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-border bg-sidebar text-muted">
          <Inbox className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-foreground">{title}</h3>
        <p className="mt-1 max-w-md text-xs text-muted">{description}</p>
        {action ? <div className="mt-4">{action}</div> : null}
      </CardContent>
    </Card>
  );
}

export function ErrorState({
  title = "Unable to load data",
  error,
  onRetry,
}: {
  title?: string;
  error: unknown;
  onRetry?: () => void;
}) {
  return (
    <Alert variant="error">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
      <div className="flex-1">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{formatApiErrorMessage(error)}</AlertDescription>
        {onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry} className="mt-3">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        ) : null}
      </div>
    </Alert>
  );
}

export function PermissionRestrictedState({
  title = "Restricted Feature",
  description,
  requiredPermission,
}: {
  title?: string;
  description: string;
  requiredPermission?: string;
}) {
  return (
    <Card className="border-border bg-sidebar/60">
      <CardContent className="flex items-start gap-3 p-4">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-muted">
          <Lock className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">{title}</div>
          <p className="mt-0.5 text-xs text-muted">{description}</p>
          {requiredPermission ? (
            <p className="mt-1 font-mono text-[11px] text-primary-hover">
              Required permission: {requiredPermission}
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
