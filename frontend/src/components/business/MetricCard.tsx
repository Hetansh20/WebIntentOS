import { Lock } from "lucide-react";
import type * as React from "react";
import { cn } from "../../lib/utils";
import { Card, CardContent } from "../ui/card";
import { Skeleton } from "../ui/skeleton";

export interface MetricCardProps {
  label: string;
  value: string | number | null | undefined;
  hint?: string;
  icon?: React.ReactNode;
  restricted?: boolean;
  isLoading?: boolean;
  monoValue?: boolean;
  accent?: "default" | "success" | "warning" | "error";
}

export function MetricCard({
  label,
  value,
  hint,
  icon,
  restricted = false,
  isLoading = false,
  monoValue = true,
  accent = "default",
}: MetricCardProps) {
  return (
    <Card className="min-w-0">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <span className="text-xs font-medium text-muted">{label}</span>
          {restricted ? (
            <Lock className="h-4 w-4 shrink-0 text-muted/70" aria-hidden="true" />
          ) : (
            icon
          )}
        </div>

        {isLoading ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-32" />
          </div>
        ) : restricted || value === null || value === undefined ? (
          <div className="mt-2.5">
            <div className="text-sm font-medium text-muted">Restricted by Role</div>
            <p className="mt-0.5 text-[11px] text-muted/75">
              {hint ?? "Requires elevated permission"}
            </p>
          </div>
        ) : (
          <div className="mt-2">
            <div
              className={cn(
                "truncate text-2xl font-semibold tracking-tight tabular-nums",
                monoValue && "font-mono",
                accent === "success" && "text-success",
                accent === "warning" && "text-warning",
                accent === "error" && "text-error",
                accent === "default" && "text-foreground",
              )}
            >
              {value}
            </div>
            {hint ? <p className="mt-1 truncate text-xs text-muted">{hint}</p> : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
