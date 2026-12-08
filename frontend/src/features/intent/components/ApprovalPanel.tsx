import * as React from "react";
import type { WorkflowApprovalDto } from "@intentflow/shared";
import { ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { formatInrString, formatIstDateTime } from "../../../lib/format";

interface PricePreviewItem {
  productId: string;
  sku?: string;
  name?: string;
  productName?: string;
  oldPriceInr?: string;
  beforePriceInr?: string;
  newPriceInr?: string;
  afterPriceInr?: string;
}

interface PoPreviewGroup {
  supplierId: string;
  supplierName?: string;
  items: Array<{
    productId: string;
    sku?: string;
    productName?: string;
    availableStock?: number;
    targetStock?: number;
    orderQuantity: number;
  }>;
}

export function ApprovalPanel({
  approval,
  busy,
  onApprove,
  onReject,
}: {
  approval: WorkflowApprovalDto;
  busy: boolean;
  onApprove: () => void;
  onReject: (reason: string) => void;
}) {
  const [rejectionReason, setRejectionReason] = React.useState("");
  const preview = approval.preview ?? {};
  const isPending = approval.status === "PENDING";

  const priceItems = Array.isArray(preview.items) ? (preview.items as PricePreviewItem[]) : null;
  const poGroups = Array.isArray(preview.groups) ? (preview.groups as PoPreviewGroup[]) : null;

  const operationTitle =
    approval.actionId === "products.update_price"
      ? "Update product pricing"
      : approval.actionId === "purchase_orders.create_draft"
        ? "Create draft purchase orders"
        : approval.actionId;

  const impactSummary =
    approval.actionId === "products.update_price" && priceItems
      ? `${priceItems.length} product(s) will be updated`
      : approval.actionId === "purchase_orders.create_draft" && poGroups
        ? `${poGroups.length} supplier draft(s) · ${poGroups.reduce((acc, g) => acc + g.items.reduce((s, i) => s + i.orderQuantity, 0), 0)} total units`
        : null;

  return (
    <Card data-testid="approval-panel" className="rounded-xl border-[var(--border)]">
      <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--warning)]">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Human approval required
          </div>
          <CardTitle className="text-[18px] leading-snug">{operationTitle}</CardTitle>
          {impactSummary ? (
            <p className="text-xs text-[var(--text-secondary)]">{impactSummary}</p>
          ) : null}
        </div>
        <StatusBadge status={approval.status} />
      </CardHeader>
      <CardContent className="space-y-5 pt-4 text-sm">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-[var(--text-secondary)]">
          <div>
            <span className="text-[var(--text-muted)]">Action: </span>
            <span className="font-mono text-[var(--text-primary)]">{approval.actionId}</span>
          </div>
          <div>
            <span className="text-[var(--text-muted)]">Version: </span>
            <span className="tabular-nums text-[var(--text-primary)]">
              v{approval.decisionVersion}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-muted)]">Expires: </span>
            <span className="tabular-nums text-[var(--text-primary)]">
              {formatIstDateTime(approval.expiresAt)}
            </span>
          </div>
        </div>

        {approval.actionId === "products.update_price" && priceItems ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Proposed Price Changes ({priceItems.length} product(s))
            </div>
            <div className="max-h-56 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-2.5 py-2 font-semibold">Product</th>
                    <th className="px-2.5 py-2 text-right font-semibold">Before</th>
                    <th className="px-2.5 py-2 text-right font-semibold">After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {priceItems.map((item) => (
                    <tr key={item.productId}>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-[var(--text-primary)]">
                          {item.productName ?? item.name ?? item.productId}
                        </div>
                        {item.sku ? (
                          <div className="font-mono text-[11px] text-[var(--text-muted)]">
                            {item.sku}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {formatInrString(item.oldPriceInr ?? item.beforePriceInr ?? "0")}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums font-medium text-[var(--success)]">
                        {formatInrString(item.newPriceInr ?? item.afterPriceInr ?? "0")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {approval.actionId === "purchase_orders.create_draft" && poGroups ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              Proposed Purchase Order Drafts ({poGroups.length} supplier group(s))
            </div>
            <div className="max-h-56 space-y-2 overflow-auto">
              {poGroups.map((group) => (
                <div
                  key={group.supplierId}
                  className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-xs"
                >
                  <div className="font-medium text-[var(--text-primary)]">
                    {group.supplierName ?? group.supplierId} ({group.items.length} item(s))
                  </div>
                  <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
                    {group.items.map((item) => (
                      <li key={item.productId} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {item.productName ?? item.sku ?? item.productId}
                        </span>
                        <span className="font-mono tabular-nums text-[var(--text-primary)]">
                          +{item.orderQuantity} units
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {isPending ? (
          <div className="space-y-3">
            <input
              aria-label="Optional rejection reason"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Optional rejection reason..."
              maxLength={300}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button disabled={busy} onClick={onApprove} className="sm:flex-1">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Approve exact preview
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  onReject(rejectionReason.trim() || "Rejected by authenticated user.")
                }
                className="border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger-bg)] sm:flex-1"
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Reject operation
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-xs text-[var(--text-secondary)]">
            Approval status is{" "}
            <span className="font-semibold text-[var(--text-primary)]">{approval.status}</span>. No
            further mutation can be triggered from this checkpoint.
          </div>
        )}

        <details className="text-xs text-[var(--text-secondary)]">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-2 max-h-40 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
            {JSON.stringify(preview, null, 2)}
          </pre>
        </details>
      </CardContent>
    </Card>
  );
}
