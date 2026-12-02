import type {
  PurchaseOrderConfirmResultDto,
  PurchaseOrderPreviewRequest,
} from "@intentflow/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, RefreshCw, ShieldAlert } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { useToast } from "../../components/ui/toast-context";
import { formatApiErrorMessage } from "../../lib/format";
import { ApiClientError } from "../../services/api-client";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import {
  confirmPurchaseOrderDrafts,
  previewPurchaseOrderDrafts,
  type PurchaseOrderPreviewData,
} from "./purchase-orders.api";

export interface PurchaseOrderCreateDialogProps {
  open: boolean;
  onClose: () => void;
  initialThreshold?: number;
  initialTargetStock?: number;
  initialCategorySlug?: string;
}

function PurchaseOrderCreateDialogBody({
  onClose,
  initialThreshold = 10,
  initialTargetStock = 50,
  initialCategorySlug = "",
}: Omit<PurchaseOrderCreateDialogProps, "open">) {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [threshold, setThreshold] = React.useState(String(initialThreshold));
  const [targetStock, setTargetStock] = React.useState(String(initialTargetStock));
  const [categorySlug, setCategorySlug] = React.useState(initialCategorySlug);
  const [notes, setNotes] = React.useState("");

  const [previewData, setPreviewData] = React.useState<PurchaseOrderPreviewData | null>(null);
  const [confirmResult, setConfirmResult] = React.useState<PurchaseOrderConfirmResultDto | null>(
    null,
  );
  const [idempotencyKey, setIdempotencyKey] = React.useState("");
  const [confirmError, setConfirmError] = React.useState<unknown>(null);

  const previewMutation = useMutation({
    mutationFn: (payload: PurchaseOrderPreviewRequest) => previewPurchaseOrderDrafts(payload),
    onSuccess: (data) => {
      setPreviewData(data);
      setConfirmResult(null);
      setConfirmError(null);
      setIdempotencyKey(crypto.randomUUID());
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (params: { confirmationId: string; notes?: string; idempotencyKey: string }) =>
      confirmPurchaseOrderDrafts(params),
    onSuccess: async (result) => {
      setConfirmResult(result);
      setConfirmError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.purchaseOrders(userId) }),
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.dashboard(userId) }),
      ]);
      pushToast({
        variant: "success",
        title: "Draft Purchase Orders Created",
        message: `${result.createdCount} supplier draft PO(s) created cleanly.`,
      });
    },
    onError: (err) => {
      setConfirmError(err);
    },
  });

  const handleGeneratePreview = (e: React.FormEvent) => {
    e.preventDefault();
    previewMutation.mutate({
      threshold: Math.max(0, Number(threshold) || 0),
      targetStock: Math.max(1, Number(targetStock) || 50),
      activeOnly: true,
      ...(categorySlug.trim() ? { categorySlug: categorySlug.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  const handleConfirm = () => {
    if (!previewData?.confirmationId) return;
    const activeKey = idempotencyKey || crypto.randomUUID();
    if (!idempotencyKey) {
      setIdempotencyKey(activeKey);
    }
    confirmMutation.mutate({
      confirmationId: previewData.confirmationId,
      notes: notes.trim() || undefined,
      idempotencyKey: activeKey,
    });
  };

  const isConflictOrExpired =
    confirmError instanceof ApiClientError &&
    (confirmError.statusCode === 409 || confirmError.statusCode === 410);

  return (
    <div className="space-y-4">
      {!previewData && !confirmResult ? (
        <form onSubmit={handleGeneratePreview} className="space-y-4">
          <Alert variant="warning">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <AlertTitle>Preview Before Creating Draft POs</AlertTitle>
              <AlertDescription>
                No Purchase Order rows are inserted until you explicitly inspect the
                supplier-grouped reorder breakdown and confirm.
              </AlertDescription>
            </div>
          </Alert>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="po-threshold" className="block text-xs font-medium text-muted">
                Low-Stock Threshold (&lt;= units)
              </label>
              <Input
                id="po-threshold"
                type="number"
                min="0"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="po-target" className="block text-xs font-medium text-muted">
                Target Stock Level
              </label>
              <Input
                id="po-target"
                type="number"
                min="1"
                value={targetStock}
                onChange={(e) => setTargetStock(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="po-category" className="block text-xs font-medium text-muted">
                Category Slug Filter (Optional)
              </label>
              <Input
                id="po-category"
                type="text"
                placeholder="e.g. electronics"
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="po-notes" className="block text-xs font-medium text-muted">
                Draft Notes (Optional)
              </label>
              <Input
                id="po-notes"
                type="text"
                placeholder="e.g. Monthly replenishment cycle"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {previewMutation.isError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div>
                <AlertTitle>Preview Failed</AlertTitle>
                <AlertDescription>{formatApiErrorMessage(previewMutation.error)}</AlertDescription>
              </div>
            </Alert>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={previewMutation.isPending}>
              {previewMutation.isPending ? "Calculating Groups..." : "Generate Supplier Preview"}
            </Button>
          </div>
        </form>
      ) : null}

      {previewData && !confirmResult ? (
        <div className="space-y-4">
          <Alert variant="info">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
            <div>
              <AlertTitle>Procurement Cost Not Available</AlertTitle>
              <AlertDescription>
                Procurement cost not available. {previewData.costUnavailableReason}
              </AlertDescription>
            </div>
          </Alert>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-sidebar/60 px-4 py-3 text-xs">
            <div>
              <div className="font-semibold text-foreground">
                {previewData.proposedDraftCount} Draft PO(s) · {previewData.totalReorderUnits}{" "}
                reorder units
              </div>
              {previewData.confirmationId ? (
                <div className="text-muted">
                  Confirmation ID:{" "}
                  <span className="font-mono text-foreground">{previewData.confirmationId}</span>
                </div>
              ) : null}
            </div>
            {previewData.expiresAt ? (
              <div className="text-right">
                <Badge variant="warning">Expires</Badge>
                <div className="mt-1">
                  <DateTimeDisplay iso={previewData.expiresAt} />
                </div>
              </div>
            ) : null}
          </div>

          {previewData.supplierGroups.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted">
              No eligible supplier groups need replenishment at these thresholds.
            </p>
          ) : (
            <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
              {previewData.supplierGroups.map((group) => (
                <div
                  key={group.supplierId}
                  className="overflow-hidden rounded-md border border-border"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar/70 px-3 py-2 text-xs">
                    <span className="font-semibold text-foreground">
                      {group.supplierName} ({group.supplierCode})
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge variant="default">Lead: {group.leadTimeDays}d</Badge>
                      <Badge variant="accent">{group.totalReorderUnits} units</Badge>
                    </div>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[11px] uppercase text-muted">
                      <tr>
                        <th className="px-3 py-2">SKU</th>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2 text-right">Avail</th>
                        <th className="px-3 py-2 text-right">Target</th>
                        <th className="px-3 py-2 text-right">Order Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {group.items.map((item) => (
                        <tr key={item.productId}>
                          <td className="px-3 py-2 font-mono text-muted">{item.sku}</td>
                          <td className="px-3 py-2 text-foreground">{item.productName}</td>
                          <td className="px-3 py-2 text-right font-mono text-warning">
                            {item.availableStock}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-muted">
                            {item.targetStock}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-primary-hover">
                            +{item.reorderQuantity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          {confirmError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div className="flex-1">
                <AlertTitle>
                  {isConflictOrExpired
                    ? "Preview Expired or Inventory Snapshot Changed"
                    : "Purchase Order Creation Failed"}
                </AlertTitle>
                <AlertDescription>{formatApiErrorMessage(confirmError)}</AlertDescription>
                {isConflictOrExpired ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      setPreviewData(null);
                      setConfirmError(null);
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Regenerate Preview
                  </Button>
                ) : null}
              </div>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPreviewData(null);
                setConfirmError(null);
              }}
            >
              Adjust Parameters
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  confirmMutation.isPending ||
                  !previewData.confirmationId ||
                  previewData.supplierGroups.length === 0 ||
                  isConflictOrExpired
                }
                onClick={handleConfirm}
              >
                {confirmMutation.isPending
                  ? "Creating Drafts..."
                  : `Confirm & Create ${previewData.proposedDraftCount} Draft PO(s)`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmResult ? (
        <div className="space-y-4">
          <Alert variant="success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <div>
              <AlertTitle>Draft Purchase Orders Created & Verified</AlertTitle>
              <AlertDescription>
                Created {confirmResult.createdCount} supplier draft(s). Verification passed:{" "}
                {confirmResult.verification.verified ? "Yes" : "Pending"} (
                {confirmResult.verification.details ??
                  `${confirmResult.verification.checkedCount} record(s) verified`}
                ).
              </AlertDescription>
            </div>
          </Alert>

          <div className="space-y-2">
            {confirmResult.purchaseOrders.map((po) => (
              <div
                key={po.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-sidebar/50 px-3 py-2 text-sm"
              >
                <div>
                  <Link
                    to={`/app/purchase-orders/${po.id}`}
                    onClick={onClose}
                    className="font-mono font-semibold text-primary-hover hover:underline"
                  >
                    {po.poNumber}
                  </Link>
                  <div className="text-xs text-muted">
                    {po.supplier.name} · {po.totalItems} SKU(s) · {po.totalUnits} units
                  </div>
                </div>
                <StatusBadge status={po.status} />
              </div>
            ))}
          </div>

          <div className="flex justify-end border-t border-border pt-3">
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PurchaseOrderCreateDialog({
  open,
  onClose,
  initialThreshold,
  initialTargetStock,
  initialCategorySlug,
}: PurchaseOrderCreateDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Create Draft Purchase Orders"
      description="Supplier-grouped draft generation from low-stock thresholds. Stock quantities remain unchanged."
      maxWidthClass="max-w-4xl"
    >
      {open ? (
        <PurchaseOrderCreateDialogBody
          onClose={onClose}
          initialThreshold={initialThreshold}
          initialTargetStock={initialTargetStock}
          initialCategorySlug={initialCategorySlug}
        />
      ) : null}
    </Dialog>
  );
}
