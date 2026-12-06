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

  return (
    <Card data-testid="approval-panel">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldAlert className="h-4 w-4 text-amber-400" />
          Human Approval Required
        </CardTitle>
        <StatusBadge status={approval.status} />
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="grid gap-2 rounded-md border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
          <div>
            <span className="text-slate-500">Operation: </span>
            <span className="font-mono text-slate-100">{approval.actionId}</span>
          </div>
          <div>
            <span className="text-slate-500">Approval version: </span>v{approval.decisionVersion}
          </div>
          <div>
            <span className="text-slate-500">Expires at: </span>
            {formatIstDateTime(approval.expiresAt)}
          </div>
        </div>

        {approval.actionId === "products.update_price" && priceItems ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-300">
              Proposed Price Changes ({priceItems.length} product(s))
            </div>
            <div className="max-h-56 overflow-auto rounded-md border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2.5 py-2">Product</th>
                    <th className="px-2.5 py-2">Before</th>
                    <th className="px-2.5 py-2">After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 bg-slate-950">
                  {priceItems.map((item) => (
                    <tr key={item.productId}>
                      <td className="px-2.5 py-2">
                        <div className="font-medium text-slate-200">
                          {item.productName ?? item.name ?? item.productId}
                        </div>
                        {item.sku ? (
                          <div className="text-[11px] text-slate-500">{item.sku}</div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-slate-400">
                        {formatInrString(item.oldPriceInr ?? item.beforePriceInr ?? "0")}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-emerald-300">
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
            <div className="text-xs font-medium text-slate-300">
              Proposed Purchase Order Drafts ({poGroups.length} supplier group(s))
            </div>
            <div className="max-h-56 space-y-2 overflow-auto">
              {poGroups.map((group) => (
                <div
                  key={group.supplierId}
                  className="rounded-md border border-slate-800 bg-slate-950 p-2.5 text-xs"
                >
                  <div className="font-medium text-slate-200">
                    {group.supplierName ?? group.supplierId} ({group.items.length} item(s))
                  </div>
                  <ul className="mt-1 space-y-1 text-slate-400">
                    {group.items.map((item) => (
                      <li key={item.productId} className="flex items-center justify-between">
                        <span>{item.productName ?? item.sku ?? item.productId}</span>
                        <span className="font-mono text-slate-200">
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
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={onApprove} className="flex-1">
                <ShieldCheck className="h-4 w-4" />
                Approve exact preview
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  onReject(rejectionReason.trim() || "Rejected by authenticated user.")
                }
                className="flex-1 border-red-500/40 text-red-300 hover:bg-red-500/10"
              >
                <XCircle className="h-4 w-4" />
                Reject operation
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-slate-800 bg-slate-900/60 p-2.5 text-xs text-slate-300">
            Approval status is <span className="font-semibold">{approval.status}</span>. No further
            mutation can be triggered from this checkpoint.
          </div>
        )}

        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-2 max-h-40 overflow-auto rounded bg-slate-950 p-2 text-[11px] text-slate-300">
            {JSON.stringify(preview, null, 2)}
          </pre>
        </details>
      </CardContent>
    </Card>
  );
}
