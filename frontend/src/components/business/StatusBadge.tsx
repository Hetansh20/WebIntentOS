import { AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";
import { formatInrString, formatIstDate, formatIstDateTime } from "../../lib/format";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";

export function CurrencyDisplay({
  value,
  className,
}: {
  value: string | null | undefined;
  className?: string;
}) {
  return (
    <span className={cn("font-mono tabular-nums text-foreground", className)}>
      {formatInrString(value)}
    </span>
  );
}

export function DateTimeDisplay({
  iso,
  mode = "datetime",
  className,
}: {
  iso: string | null | undefined;
  mode?: "datetime" | "date";
  className?: string;
}) {
  return (
    <span className={cn("font-mono text-xs text-muted tabular-nums", className)}>
      {mode === "date" ? formatIstDate(iso) : formatIstDateTime(iso)}
    </span>
  );
}

const STATUS_STYLE_MAP: Record<
  string,
  {
    variant: "success" | "warning" | "error" | "accent" | "default";
    icon: "ok" | "warn" | "err" | "clock";
  }
> = {
  SUCCEEDED: { variant: "success", icon: "ok" },
  COMPLETED: { variant: "success", icon: "ok" },
  PASSED: { variant: "success", icon: "ok" },
  VERIFIED: { variant: "success", icon: "ok" },
  FULFILLED: { variant: "success", icon: "ok" },
  CONFIRMED: { variant: "accent", icon: "ok" },
  GENERATED: { variant: "success", icon: "ok" },
  IN_STOCK: { variant: "success", icon: "ok" },
  ACTIVE: { variant: "success", icon: "ok" },
  APPROVED_LOCAL: { variant: "accent", icon: "ok" },
  APPROVED: { variant: "success", icon: "ok" },
  DRAFT: { variant: "accent", icon: "clock" },
  PENDING: { variant: "warning", icon: "clock" },
  VERIFYING: { variant: "accent", icon: "clock" },
  AWAITING_APPROVAL: { variant: "warning", icon: "clock" },
  AWAITING_CLARIFICATION: { variant: "warning", icon: "clock" },
  LOW_STOCK: { variant: "warning", icon: "warn" },
  REFUNDED: { variant: "warning", icon: "warn" },
  FAILED: { variant: "error", icon: "err" },
  BLOCKED: { variant: "error", icon: "err" },
  VERIFICATION_FAILED: { variant: "error", icon: "err" },
  REJECTED: { variant: "error", icon: "err" },
  CANCELLED: { variant: "error", icon: "err" },
  OUT_OF_STOCK: { variant: "error", icon: "err" },
  INACTIVE: { variant: "default", icon: "err" },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const cfg = STATUS_STYLE_MAP[status] ?? { variant: "default" as const, icon: "clock" as const };
  const display = label ?? status.replace(/_/g, " ");

  return (
    <Badge variant={cfg.variant} className="whitespace-nowrap">
      {cfg.icon === "ok" ? (
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : cfg.icon === "warn" ? (
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : cfg.icon === "err" ? (
        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{display}</span>
    </Badge>
  );
}
