import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiClientError } from "../../services/api-client";
import { fetchBackendHealth, fetchDatabaseReadiness } from "./system.api";

function formatTimestamp(ms: number): string {
  if (!ms) return "Never";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(ms));
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    return error.correlationId
      ? `${error.message} (Correlation ID: ${error.correlationId})`
      : error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "An unexpected connection error occurred.";
}

export function SystemStatusPage({ embedded = false }: { embedded?: boolean } = {}) {
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
    retry: false,
  });

  const readinessQuery = useQuery({
    queryKey: ["system", "ready"],
    queryFn: fetchDatabaseReadiness,
    retry: false,
  });

  const isRefreshing = healthQuery.isFetching || readinessQuery.isFetching;
  const lastCheckedMs = Math.max(
    healthQuery.dataUpdatedAt,
    readinessQuery.dataUpdatedAt,
    healthQuery.errorUpdatedAt,
    readinessQuery.errorUpdatedAt,
  );

  const handleRefresh = () => {
    void healthQuery.refetch();
    void readinessQuery.refetch();
  };

  const backendOnline = healthQuery.isSuccess && healthQuery.data.data.status === "ok";
  const dbConnected =
    readinessQuery.isSuccess &&
    readinessQuery.data.ok &&
    readinessQuery.data.data?.checks.database === "connected";
  const dbExplicitlyUnavailable =
    readinessQuery.isSuccess &&
    !readinessQuery.data.ok &&
    readinessQuery.data.data?.checks.database === "unavailable";

  const content = (
    <div className={embedded ? "space-y-6" : "mx-auto max-w-5xl space-y-6 px-6 py-8"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">System Diagnostics</h2>
          <p className="text-sm text-muted">
            Live connectivity verification across the React SPA, Express API, and PostgreSQL
            persistence layer.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-mono text-xs text-muted">
            Last checked (IST): {formatTimestamp(lastCheckedMs)}
          </p>
          {embedded ? (
            <Button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              aria-busy={isRefreshing}
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {isRefreshing ? "Checking Status..." : "Refresh Status"}
            </Button>
          ) : null}
        </div>
      </div>

      {healthQuery.isError && (
        <Alert variant="error">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <div>
            <AlertTitle>Backend API Unreachable</AlertTitle>
            <AlertDescription>
              {getErrorMessage(healthQuery.error)} Ensure the Express backend is running on port
              4000.
            </AlertDescription>
          </div>
        </Alert>
      )}

      {!healthQuery.isError && dbExplicitlyUnavailable && (
        <Alert variant="warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <div>
            <AlertTitle>PostgreSQL Database Unavailable</AlertTitle>
            <AlertDescription>
              The backend API process is healthy, but the PostgreSQL readiness probe failed (HTTP
              503). Start PostgreSQL and click Refresh Status.
            </AlertDescription>
          </div>
        </Alert>
      )}

      <section aria-label="Service status cards" className="grid gap-4 md:grid-cols-3">
        {/* Card 1: Frontend */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Activity className="h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
                <span>Frontend App</span>
              </CardTitle>
              <Badge variant="success" className="shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Operational
              </Badge>
            </div>
            <CardDescription>React + Vite + TypeScript + Tailwind + shadcn/ui</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted">
            <div className="flex justify-between border-t border-border pt-3">
              <span>Runtime</span>
              <span className="font-mono text-foreground">Browser SPA</span>
            </div>
            <div className="flex justify-between">
              <span>API Proxy</span>
              <span className="font-mono text-foreground">/api, /health, /ready</span>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Backend API */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Server className="h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
                <span>Backend API</span>
              </CardTitle>
              {healthQuery.isLoading ? (
                <Badge variant="default" className="shrink-0">
                  Checking...
                </Badge>
              ) : backendOnline ? (
                <Badge variant="success" className="shrink-0">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Healthy
                </Badge>
              ) : (
                <Badge variant="error" className="shrink-0">
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Unavailable
                </Badge>
              )}
            </div>
            <CardDescription>Express 5 + Zod + Pino + Helmet (/health)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted">
            {healthQuery.isLoading ? (
              <div className="space-y-2 border-t border-border pt-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : backendOnline ? (
              <>
                <div className="flex justify-between border-t border-border pt-3">
                  <span>Service</span>
                  <span className="font-mono text-foreground">{healthQuery.data.data.service}</span>
                </div>
                <div className="flex justify-between">
                  <span>Version</span>
                  <span className="font-mono text-foreground">
                    v{healthQuery.data.data.version}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="shrink-0">Correlation ID</span>
                  <span className="truncate font-mono text-foreground">
                    {healthQuery.data.correlationId}
                  </span>
                </div>
              </>
            ) : (
              <p className="border-t border-border pt-3 text-error">
                {getErrorMessage(healthQuery.error)}
              </p>
            )}
          </CardContent>
        </Card>

        {/* Card 3: PostgreSQL Readiness */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Database className="h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
                <span>PostgreSQL</span>
              </CardTitle>
              {readinessQuery.isLoading ? (
                <Badge variant="default" className="shrink-0">
                  Checking...
                </Badge>
              ) : dbConnected ? (
                <Badge variant="success" className="shrink-0">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Connected
                </Badge>
              ) : dbExplicitlyUnavailable ? (
                <Badge variant="warning" className="shrink-0">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  Unavailable
                </Badge>
              ) : (
                <Badge variant="error" className="shrink-0">
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Unreachable
                </Badge>
              )}
            </div>
            <CardDescription>PostgreSQL 16 + Prisma Tooling (/ready)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted">
            {readinessQuery.isLoading ? (
              <div className="space-y-2 border-t border-border pt-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : readinessQuery.isSuccess ? (
              <>
                <div className="flex justify-between border-t border-border pt-3">
                  <span>Readiness</span>
                  <span className="font-mono text-foreground">
                    {readinessQuery.data.data?.status ?? "unknown"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Database Check</span>
                  <span className="font-mono text-foreground">
                    {readinessQuery.data.data?.checks.database ?? "unknown"}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="shrink-0">Correlation ID</span>
                  <span className="truncate font-mono text-foreground">
                    {readinessQuery.data.correlationId}
                  </span>
                </div>
              </>
            ) : (
              <p className="border-t border-border pt-3 text-error">
                {getErrorMessage(readinessQuery.error)}
              </p>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-sidebar">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/40 bg-primary/15 text-primary-hover">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-semibold tracking-tight text-foreground">IntentFlow</h1>
                <Badge variant="accent">Phase 01 Foundation</Badge>
              </div>
              <p className="text-xs text-muted">From human intent to verified action.</p>
            </div>
          </div>

          <Button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            aria-busy={isRefreshing}
          >
            <RefreshCw
              className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {isRefreshing ? "Checking Status..." : "Refresh Status"}
          </Button>
        </div>
      </header>

      <main>{content}</main>
    </div>
  );
}
