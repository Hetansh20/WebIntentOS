import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../../lib/utils";

const alertVariants = cva("flex items-start gap-3 rounded-md border p-4 text-sm", {
  variants: {
    variant: {
      default: "border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]",
      info: "border-[var(--primary)]/30 bg-[var(--selected)]/60 text-[var(--text-primary)]",
      success: "border-[var(--success)]/35 bg-[var(--success-bg)] text-[var(--text-primary)]",
      warning: "border-[var(--warning)]/35 bg-[var(--warning-bg)] text-[var(--text-primary)]",
      error: "border-[var(--danger)]/35 bg-[var(--danger-bg)] text-[var(--text-primary)]",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {}

export function Alert({ className, variant, ...props }: AlertProps) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

export function AlertTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("font-semibold leading-none", className)} {...props} />;
}

export function AlertDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("mt-1 text-xs text-[var(--text-secondary)]", className)} {...props} />;
}
