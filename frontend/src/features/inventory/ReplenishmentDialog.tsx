import type { ReplenishmentPreviewRequest } from "@intentflow/shared";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, ClipboardList, Info } from "lucide-react";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { formatApiErrorMessage } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { previewReplenishment } from "./inventory.api";

export interface ReplenishmentDialogProps {
  open: boolean;
  onClose: () => void;
  defaultCategorySlug?: string;
  selectedProductIds?: string[];
}

function ReplenishmentDialogBody({
  onClose,
  defaultCategorySlug = "",
  selectedProductIds = [],
}: Omit<ReplenishmentDialogProps, "open">) {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canCreatePo = hasPermission("purchase_orders:create");

  const [threshold, setThreshold] = React.useState("10");
  const [targetStock, setTargetStock] = React.useState("50");
  const [categorySlug, setCategorySlug] = React.useState(defaultCategorySlug);

  const previewMutation = useMutation({
    mutationFn: (payload: ReplenishmentPreviewRequest) => previewReplenishment(payload),
  });

  React.useEffect(() => {
    previewMutation.mutate({
      threshold: 10,
      targetStock: 50,
      activeOnly: true,
      ...(defaultCategorySlug ? { categorySlug: defaultCategorySlug } : {}),
      ...(selectedProductIds.length > 0 ? { productIds: selectedProductIds } : {}),
    });
    // Run once when modal body mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    previewMutation.mutate({
      threshold: Math.max(0, Number(threshold) || 0),
      targetStock: Math.max(1, Number(targetStock) || 50),
      activeOnly: true,
      ...(categorySlug.trim() ? { categorySlug: categorySlug.trim() } : {}),
      ...(selectedProductIds.length > 0 ? { productIds: selectedProductIds } : {}),
    });
  };

  const result = previewMutation.data;

  const handleHandoffToPo = () => {
    const params = new URLSearchParams({
      createDraft: "1",
      threshold: String(result?.threshold ?? (Number(threshold) || 10)),
      targetStock: String(result?.targetStock ?? (Number(targetStock) || 50)),
    });
    if (categorySlug.trim()) {
      params.set("categorySlug", categorySlug.trim());
    }
    onClose();
    navigate(`/app/purchase-orders?${params.toString()}`);
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="grid gap-3 rounded-md border border-border bg-sidebar/50 p-3 sm:grid-cols-4"
      >
        <div className="space-y-1">
          <label htmlFor="rep-threshold" className="block text-[11px] font-medium text-muted">
            Low-Stock Threshold
          </label>
          <Input
            id="rep-threshold"
            type="number"
            min="0"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="rep-target" className="block text-[11px] font-medium text-muted">
            Target Stock Level
          </label>
          <Input
            id="rep-target"
            type="number"
            min="1"
            value={targetStock}
            onChange={(e) => setTargetStock(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="rep-cat" className="block text-[11px] font-medium text-muted">
            Category Slug (Optional)
          </label>
          <Input
            id="rep-cat"
            type="text"
            placeholder="e.g. electronics"
            value={categorySlug}
            onChange={(e) => setCategorySlug(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full" disabled={previewMutation.isPending}>
            {previewMutation.isPending ? "Calculating..." : "Recalculate Plan"}
          </Button>
        </div>
      </form>

      {previewMutation.isError ? (
        <Alert variant="error">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <div>
            <AlertTitle>Unable to compute replenishment preview</AlertTitle>
            <AlertDescription>{formatApiErrorMessage(previewMutation.error)}</AlertDescription>
          </div>
        </Alert>
      ) : null}

      {result ? (
        <div className="space-y-4">
          <Alert variant="info">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
            <div>
              <AlertTitle>Procurement Cost Not Available</AlertTitle>
              <AlertDescription>
                Procurement cost not available. {result.costUnavailableReason}
              </AlertDescription>
            </div>
          </Alert>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-border bg-sidebar/50 p-3">
              <div className="text-[11px] uppercase text-muted">Matching Low-Stock SKUs</div>
              <div className="mt-1 font-mono text-lg font-semibold text-foreground">
                {result.matchingProductCount}
              </div>
            </div>
            <div className="rounded-md border border-border bg-sidebar/50 p-3">
              <div className="text-[11px] uppercase text-muted">Total Reorder Units</div>
              <div className="mt-1 font-mono text-lg font-semibold text-primary-hover">
                {result.totalReorderUnits}
              </div>
            </div>
            <div className="rounded-md border border-border bg-sidebar/50 p-3">
              <div className="text-[11px] uppercase text-muted">Supplier Groups</div>
              <div className="mt-1 font-mono text-lg font-semibold text-foreground">
                {result.supplierGroupCount}
              </div>
            </div>
          </div>

          {result.supplierGroups.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted">
              No active supplier-assigned items fall at or below threshold {result.threshold}.
            </p>
          ) : (
            <div className="space-y-3">
              {result.supplierGroups.map((group) => (
                <div
                  key={group.supplierId}
                  className="overflow-hidden rounded-md border border-border"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar/70 px-3 py-2 text-xs">
                    <div className="font-semibold text-foreground">
                      {group.supplierName}{" "}
                      <span className="font-mono text-muted">({group.supplierCode})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="default">Lead: {group.leadTimeDays}d</Badge>
                      <Badge variant="accent">{group.totalReorderUnits} units</Badge>
                      <span className="text-muted">Procurement cost not available.</span>
                    </div>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-[11px] uppercase text-muted">
                      <tr>
                        <th className="px-3 py-2">SKU</th>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2 text-right">Available</th>
                        <th className="px-3 py-2 text-right">Target</th>
                        <th className="px-3 py-2 text-right">Reorder Qty</th>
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

          {result.excludedProducts.length > 0 ? (
            <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
              <div className="font-semibold text-warning">
                Excluded Products ({result.excludedProducts.length})
              </div>
              <ul className="mt-1 space-y-1 text-muted">
                {result.excludedProducts.map((ex) => (
                  <li key={ex.productId}>
                    <span className="font-mono text-foreground">{ex.sku}</span> — {ex.productName}:{" "}
                    {ex.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
        {canCreatePo && result && result.supplierGroups.length > 0 ? (
          <Button type="button" onClick={handleHandoffToPo}>
            <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
            Create Draft POs from Plan
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ReplenishmentDialog({
  open,
  onClose,
  defaultCategorySlug,
  selectedProductIds,
}: ReplenishmentDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Replenishment Plan Preview"
      description="Non-mutating supplier-grouped reorder calculation based on available stock."
      maxWidthClass="max-w-4xl"
    >
      {open ? (
        <ReplenishmentDialogBody
          onClose={onClose}
          defaultCategorySlug={defaultCategorySlug}
          selectedProductIds={selectedProductIds}
        />
      ) : null}
    </Dialog>
  );
}
