import {
  PRICE_OPERATION_TYPES,
  type CategoryDto,
  type PriceConfirmResultDto,
  type PricePreviewRequest,
  type PricePreviewResultDto,
} from "@intentflow/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import * as React from "react";
import { CurrencyDisplay, DateTimeDisplay } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { useToast } from "../../components/ui/toast-context";
import { formatApiErrorMessage, formatInrString } from "../../lib/format";
import { ApiClientError } from "../../services/api-client";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { confirmPriceUpdate, previewPriceUpdate } from "./products.api";

export interface PriceUpdateDialogProps {
  open: boolean;
  onClose: () => void;
  selectedProductIds: string[];
  categories: CategoryDto[];
}

type OperationType = (typeof PRICE_OPERATION_TYPES)[number];

const OPERATION_LABELS: Record<OperationType, string> = {
  PERCENTAGE_INCREASE: "Percentage Increase (%)",
  PERCENTAGE_DECREASE: "Percentage Decrease (%)",
  EXPLICIT_PRICE: "Set Explicit Unit Price (INR)",
};

function PriceUpdateDialogBody({
  onClose,
  selectedProductIds,
  categories,
}: Omit<PriceUpdateDialogProps, "open">) {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [scopeMode, setScopeMode] = React.useState<"selected" | "category">(
    selectedProductIds.length > 0 ? "selected" : "category",
  );
  const [categorySlug, setCategorySlug] = React.useState<string>(
    categories[0]?.slug ?? "electronics",
  );
  const [tierFilter, setTierFilter] = React.useState<"" | "true" | "false">("");
  const [operation, setOperation] = React.useState<OperationType>("PERCENTAGE_INCREASE");
  const [percentage, setPercentage] = React.useState<string>("10");
  const [targetPriceInr, setTargetPriceInr] = React.useState<string>("999.00");

  const [previewData, setPreviewData] = React.useState<PricePreviewResultDto | null>(null);
  const [confirmResult, setConfirmResult] = React.useState<PriceConfirmResultDto | null>(null);
  const [idempotencyKey, setIdempotencyKey] = React.useState<string>("");
  const [confirmError, setConfirmError] = React.useState<unknown>(null);

  const previewMutation = useMutation({
    mutationFn: (payload: PricePreviewRequest) => previewPriceUpdate(payload),
    onSuccess: (data) => {
      setPreviewData(data);
      setConfirmResult(null);
      setConfirmError(null);
      setIdempotencyKey(crypto.randomUUID());
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (params: { confirmationId: string; idempotencyKey: string }) =>
      confirmPriceUpdate(params),
    onSuccess: async (result) => {
      setConfirmResult(result);
      setConfirmError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.products(userId) }),
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.dashboard(userId) }),
      ]);
      pushToast({
        variant: "success",
        title: "Catalog Prices Updated",
        message: `${result.updatedCount} SKU(s) updated cleanly.`,
      });
    },
    onError: (err) => {
      setConfirmError(err);
    },
  });

  const handleGeneratePreview = (e: React.FormEvent) => {
    e.preventDefault();
    const selection: PricePreviewRequest["selection"] =
      scopeMode === "selected" && selectedProductIds.length > 0
        ? { productIds: selectedProductIds, activeOnly: true }
        : {
            categorySlug,
            activeOnly: true,
            ...(tierFilter === "true" ? { isPremium: true } : {}),
            ...(tierFilter === "false" ? { isPremium: false } : {}),
          };

    const payload: PricePreviewRequest =
      operation === "EXPLICIT_PRICE"
        ? {
            selection,
            operation,
            targetPriceInr: Number(targetPriceInr || 0).toFixed(2),
          }
        : {
            selection,
            operation,
            percentage: Number(percentage),
          };

    previewMutation.mutate(payload);
  };

  const handleConfirm = () => {
    if (!previewData?.confirmationId) return;
    const activeKey = idempotencyKey || crypto.randomUUID();
    if (!idempotencyKey) {
      setIdempotencyKey(activeKey);
    }
    confirmMutation.mutate({
      confirmationId: previewData.confirmationId,
      idempotencyKey: activeKey,
    });
  };

  const isConflictOrExpired =
    confirmError instanceof ApiClientError &&
    (confirmError.statusCode === 409 || confirmError.statusCode === 410);

  return (
    <div className="space-y-5">
      {!previewData && !confirmResult ? (
        <form onSubmit={handleGeneratePreview} className="space-y-4">
          <Alert variant="warning">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <AlertTitle>Admin Approval Gate Enforced</AlertTitle>
              <AlertDescription>
                No catalog prices are modified during preview. You will review every affected SKU
                before confirming with an explicit idempotency key.
              </AlertDescription>
            </div>
          </Alert>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="price-scope" className="block text-xs font-medium text-muted">
                Target Product Scope
              </label>
              <Select
                id="price-scope"
                value={scopeMode}
                onChange={(e) => setScopeMode(e.target.value as "selected" | "category")}
              >
                {selectedProductIds.length > 0 ? (
                  <option value="selected">
                    Selected Table Rows ({selectedProductIds.length} SKUs)
                  </option>
                ) : null}
                <option value="category">By Product Category</option>
              </Select>
            </div>

            {scopeMode === "category" ? (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="price-category" className="block text-xs font-medium text-muted">
                    Category
                  </label>
                  <Select
                    id="price-category"
                    value={categorySlug}
                    onChange={(e) => setCategorySlug(e.target.value)}
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.slug}>
                        {cat.name} ({cat.productCount ?? 0} products)
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="price-tier" className="block text-xs font-medium text-muted">
                    Tier Filter (Optional)
                  </label>
                  <Select
                    id="price-tier"
                    value={tierFilter}
                    onChange={(e) => setTierFilter(e.target.value as "" | "true" | "false")}
                  >
                    <option value="">All Tiers in Category</option>
                    <option value="true">Premium SKUs only</option>
                    <option value="false">Standard SKUs only</option>
                  </Select>
                </div>
              </>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="price-operation" className="block text-xs font-medium text-muted">
                Price Operation
              </label>
              <Select
                id="price-operation"
                value={operation}
                onChange={(e) => setOperation(e.target.value as OperationType)}
              >
                {PRICE_OPERATION_TYPES.map((op) => (
                  <option key={op} value={op}>
                    {OPERATION_LABELS[op]}
                  </option>
                ))}
              </Select>
            </div>

            {operation === "EXPLICIT_PRICE" ? (
              <div className="space-y-1.5">
                <label htmlFor="price-fixed-val" className="block text-xs font-medium text-muted">
                  Target Unit Price (INR)
                </label>
                <Input
                  id="price-fixed-val"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={targetPriceInr}
                  onChange={(e) => setTargetPriceInr(e.target.value)}
                  placeholder="999.00"
                  required
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="price-pct-val" className="block text-xs font-medium text-muted">
                  Percentage Change (%)
                </label>
                <Input
                  id="price-pct-val"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="95"
                  value={percentage}
                  onChange={(e) => setPercentage(e.target.value)}
                  required
                />
              </div>
            )}
          </div>

          {previewMutation.isError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div>
                <AlertTitle>Preview Validation Failed</AlertTitle>
                <AlertDescription>{formatApiErrorMessage(previewMutation.error)}</AlertDescription>
              </div>
            </Alert>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={previewMutation.isPending}>
              {previewMutation.isPending
                ? "Generating Preview..."
                : "Generate Before/After Preview"}
            </Button>
          </div>
        </form>
      ) : null}

      {previewData && !confirmResult ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-sidebar/60 px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">
                {previewData.affectedCount} SKU(s) queued ({previewData.roundingRule})
                {previewData.excludedCount > 0 ? ` · ${previewData.excludedCount} excluded` : ""}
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

          {previewData.changes.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted">
              No active SKUs require a price change under the selected parameters.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-md border border-border">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 border-b border-border bg-sidebar text-xs uppercase text-muted">
                  <tr>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2 text-right">Current Price</th>
                    <th className="px-3 py-2 text-right">Proposed Price</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {previewData.changes.map((chg) => (
                    <tr key={chg.productId}>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{chg.sku}</td>
                      <td className="px-3 py-2 font-medium text-foreground">{chg.name}</td>
                      <td className="px-3 py-2 text-right">
                        <CurrencyDisplay value={chg.oldPriceInr} className="text-muted" />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <CurrencyDisplay value={chg.newPriceInr} className="text-primary-hover" />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-foreground">
                        {formatInrString(chg.deltaInr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {confirmError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div className="flex-1">
                <AlertTitle>
                  {isConflictOrExpired
                    ? "Confirmation Expired or Record Changed"
                    : "Price Confirmation Failed"}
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

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPreviewData(null);
                setConfirmError(null);
              }}
            >
              Edit Selection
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
                  previewData.changes.length === 0 ||
                  isConflictOrExpired
                }
                onClick={handleConfirm}
              >
                {confirmMutation.isPending ? "Applying Update..." : "Confirm & Apply Price Update"}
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
              <AlertTitle>Price Update Confirmed & Verified</AlertTitle>
              <AlertDescription>
                Updated {confirmResult.updatedCount} SKU(s). Verification passed:{" "}
                {confirmResult.verification.verified ? "Yes" : "Pending"} (
                {confirmResult.verification.details ??
                  `${confirmResult.verification.checkedCount} record(s) verified`}
                ).
              </AlertDescription>
            </div>
          </Alert>

          <div className="max-h-64 overflow-y-auto rounded-md border border-border">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-sidebar text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2 text-right">Previous Price</th>
                  <th className="px-3 py-2 text-right">Verified New Price</th>
                  <th className="px-3 py-2 text-right">Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {confirmResult.updatedProducts.map((item) => (
                  <tr key={item.productId}>
                    <td className="px-3 py-2 font-mono text-xs text-muted">{item.sku}</td>
                    <td className="px-3 py-2 text-right">
                      <CurrencyDisplay value={item.oldPriceInr} className="text-muted" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <CurrencyDisplay value={item.newPriceInr} className="text-success" />
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs text-muted">
                      v{item.previousVersion} → v{item.newVersion}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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

export function PriceUpdateDialog({
  open,
  onClose,
  selectedProductIds,
  categories,
}: PriceUpdateDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Two-Step Price Update"
      description="Preview exact before/after INR prices before confirming the audited PostgreSQL update."
      maxWidthClass="max-w-4xl"
    >
      {open ? (
        <PriceUpdateDialogBody
          onClose={onClose}
          selectedProductIds={selectedProductIds}
          categories={categories}
        />
      ) : null}
    </Dialog>
  );
}
