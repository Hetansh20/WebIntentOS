import * as React from "react";
import { useAuth } from "../../auth/useAuth";
import { ForbiddenPage } from "../../auth/ForbiddenPage";
import { Card, CardContent } from "../../../components/ui/card";
import { fetchAuditEvents } from "../audit.api";
import type { AuditEventDto } from "@intentflow/shared";

export function AuditLogsPage() {
  const { hasPermission } = useAuth();
  const [items, setItems] = React.useState<AuditEventDto[]>([]);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!hasPermission("audit:read_all")) return;
    void fetchAuditEvents({ page: 1, limit: 100 })
      .then((result) => setItems(result.items))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Unable to load audit logs."),
      );
  }, [hasPermission]);

  if (!hasPermission("audit:read_all")) return <ForbiddenPage />;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">Audit Logs</h1>
        <p className="mt-1 text-sm text-slate-400">
          Append-only application events visible to current administrators.
        </p>
      </div>
      {error ? (
        <div role="alert" className="text-sm text-red-400">
          {error}
        </div>
      ) : null}
      {items.length === 0 && !error ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-slate-500">
            No audit events are available.
          </CardContent>
        </Card>
      ) : null}
      <div className="space-y-2">
        {items.map((event) => (
          <Card key={event.id}>
            <CardContent className="py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-200">{event.eventType}</span>
                <span className="text-xs text-slate-500">{event.createdAt}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {event.outcome} · {event.correlationId}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
