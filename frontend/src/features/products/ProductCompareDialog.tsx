import { useQuery } from "@tanstack/react-query";
import { CurrencyDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { deriveStockStatus, formatInrString } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchProductComparison } from "./products.api";

export interface ProductCompareDialogProps {
  open: boolean;
  onClose: () => void;
  productIds: string[];
}

export function ProductCompareDialog({ open, onClose, productIds }: ProductCompareDialogProps) {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const compareQuery = useQuery({
    queryKey: businessQueryKeys.productCompare(userId, productIds),
    queryFn: () => fetchProductComparison(productIds),
    enabled: open && productIds.length >= 2 && productIds.length <= 10,
  });

  const data = compareQuery.data;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Compare Selected Products"
      description={`Side-by-side server comparison across ${productIds.length} selected SKUs.`}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {productIds.length < 2 ? (
          <p className="text-sm text-muted">Select at least 2 products to compare.</p>
        ) : compareQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : compareQuery.isError ? (
          <ErrorState
            title="Unable to compare products"
            error={compareQuery.error}
            onRetry={() => void compareQuery.refetch()}
          />
        ) : data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-border bg-sidebar/60 p-3">
                <div className="text-[11px] uppercase text-muted">Compared SKUs</div>
                <div className="mt-1 font-mono text-lg font-semibold text-foreground">
                  {data.comparisonSummary.count}
                </div>
              </div>
              <div className="rounded-md border border-border bg-sidebar/60 p-3">
                <div className="text-[11px] uppercase text-muted">Lowest Price</div>
                <div className="mt-1 font-mono text-lg font-semibold text-success">
                  {formatInrString(data.comparisonSummary.lowestPriceInr)}
                </div>
              </div>
              <div className="rounded-md border border-border bg-sidebar/60 p-3">
                <div className="text-[11px] uppercase text-muted">Highest Price</div>
                <div className="mt-1 font-mono text-lg font-semibold text-foreground">
                  {formatInrString(data.comparisonSummary.highestPriceInr)}
                </div>
              </div>
              <div className="rounded-md border border-border bg-sidebar/60 p-3">
                <div className="text-[11px] uppercase text-muted">Price Spread</div>
                <div className="mt-1 font-mono text-lg font-semibold text-primary-hover">
                  {formatInrString(data.comparisonSummary.priceSpreadInr)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span>Categories represented:</span>
              {data.comparisonSummary.categoriesRepresented.map((cat) => (
                <Badge key={cat} variant="default">
                  {cat}
                </Badge>
              ))}
            </div>

            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-sidebar/70 text-xs uppercase text-muted">
                  <tr>
                    <th className="px-3 py-2.5">SKU</th>
                    <th className="px-3 py-2.5">Product</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5">Tier</th>
                    <th className="px-3 py-2.5">Stock</th>
                    <th className="px-3 py-2.5 text-right">Unit Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.products.map((product) => (
                    <tr key={product.id}>
                      <td className="px-3 py-2.5 font-mono text-xs text-muted">{product.sku}</td>
                      <td className="px-3 py-2.5 font-medium text-foreground">{product.name}</td>
                      <td className="px-3 py-2.5 text-xs text-muted">{product.category.name}</td>
                      <td className="px-3 py-2.5">
                        {product.isPremium ? (
                          <Badge variant="accent">Premium</Badge>
                        ) : (
                          <Badge variant="default">Standard</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {product.availableStock !== null ? (
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs">{product.availableStock}</span>
                            <StatusBadge
                              status={deriveStockStatus(
                                product.availableStock,
                                product.availableStock <= 10,
                              )}
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-muted">Restricted</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <CurrencyDisplay value={product.priceInr} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        <div className="flex justify-end border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
