import type * as React from "react";
import { Badge } from "../ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Skeleton } from "../ui/skeleton";

export interface ChartContainerProps {
  title: string;
  description?: string;
  periodLabel?: string;
  isLoading?: boolean;
  isEmpty?: boolean;
  emptyMessage?: string;
  heightClass?: string;
  children: React.ReactNode;
}

export function ChartContainer({
  title,
  description,
  periodLabel,
  isLoading = false,
  isEmpty = false,
  emptyMessage = "No matching data points for the selected period.",
  heightClass = "h-64",
  children,
}: ChartContainerProps) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          {periodLabel ? <Badge variant="default">{periodLabel}</Badge> : null}
        </div>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="pt-2">
        {isLoading ? (
          <Skeleton className={`${heightClass} w-full`} />
        ) : isEmpty ? (
          <div
            className={`${heightClass} flex items-center justify-center rounded-md border border-dashed border-border bg-sidebar/40 px-4 text-center text-xs text-muted`}
          >
            {emptyMessage}
          </div>
        ) : (
          <div className={`${heightClass} w-full min-w-0`}>{children}</div>
        )}
      </CardContent>
    </Card>
  );
}
