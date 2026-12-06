import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-primary)]",
        success: "border-[var(--success)]/30 bg-[var(--success-bg)] text-[var(--success)]",
        warning: "border-[var(--warning)]/30 bg-[var(--warning-bg)] text-[var(--warning)]",
        error: "border-[var(--danger)]/30 bg-[var(--danger-bg)] text-[var(--danger)]",
        accent: "border-[var(--primary)]/30 bg-[var(--selected)] text-[var(--primary)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
