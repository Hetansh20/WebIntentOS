import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, IndianRupee } from "lucide-react";
import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import {
  CurrencyDisplay,
  DateTimeDisplay,
  StatusBadge,
} from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { deriveStockStatus } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { PriceUpdateDialog } from "./PriceUpdateDialog";
import { fetchCategories, fetchProductById } from "./products.api";

export function ProductDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canUpdatePrice = hasPermission("products:update_price");
  const [priceModalOpen, setPriceModalOpen] = React.useState(false);

  const productQuery = useQuery({
    queryKey: businessQueryKeys.productDetail(userId, id),
    queryFn: () => fetchProductById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  const categoriesQuery = useQuery({
    queryKey: businessQueryKeys.categories(userId),
    queryFn: () => fetchCategories({ limit: 50 }),
    enabled: Boolean(user) && canUpdatePrice,
  });

  if (productQuery.isLoading) {
    return <LoadingSkeleton rows={6} />;
  }

  if (productQuery.isError || !productQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/products"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Products
        </Link>
        <ErrorState
          title="Unable to load product details"
          error={productQuery.error ?? new Error("Product not found.")}
          onRetry={() => void productQuery.refetch()}
        />
      </div>
    );
  }

  const product = productQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/products"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Products
        </Link>
      </div>

      <PageHeader
        title={product.name}
        description={product.description ?? "No product description recorded."}
        badge={
          <div className="flex items-center gap-2">
            <Badge variant="default" className="font-mono">
              {product.sku}
            </Badge>
            <StatusBadge status={product.isActive ? "ACTIVE" : "INACTIVE"} />
            {product.isPremium ? <Badge variant="accent">Premium</Badge> : null}
          </div>
        }
        actions={
          canUpdatePrice ? (
            <Button type="button" size="sm" onClick={() => setPriceModalOpen(true)}>
              <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
              Update Price
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Commercial Pricing & Category</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs text-muted">Current Unit Price</dt>
                <dd className="mt-1 text-xl font-semibold">
                  <CurrencyDisplay value={product.priceInr} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Currency</dt>
                <dd className="mt-1 font-mono text-foreground">{product.currency}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Category</dt>
                <dd className="mt-1 text-foreground">{product.category.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Price Version</dt>
                <dd className="mt-1 font-mono text-foreground">v{product.version}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Created (IST)</dt>
                <dd className="mt-1">
                  <DateTimeDisplay iso={product.createdAt} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Last Updated (IST)</dt>
                <dd className="mt-1">
                  <DateTimeDisplay iso={product.updatedAt} />
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Inventory & Default Supplier</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs text-muted">Available Stock</dt>
                <dd className="mt-1 font-mono text-lg font-semibold text-foreground">
                  {product.availableStock !== null ? product.availableStock : "Restricted by Role"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Stock Status</dt>
                <dd className="mt-1">
                  {product.availableStock !== null ? (
                    <StatusBadge
                      status={deriveStockStatus(
                        product.availableStock,
                        product.availableStock <= 10,
                      )}
                    />
                  ) : (
                    <span className="text-xs text-muted">Restricted</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Quantity On Hand / Reserved</dt>
                <dd className="mt-1 font-mono text-xs text-muted">
                  {product.quantityOnHand !== null
                    ? `${product.quantityOnHand} on hand / ${product.reservedQuantity ?? 0} reserved`
                    : "Restricted by Role"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Inventory Ledger</dt>
                <dd className="mt-1 text-xs text-muted">
                  {product.availableStock !== null ? (
                    <Link to="/app/inventory" className="text-primary-hover hover:underline">
                      View thresholds in Inventory
                    </Link>
                  ) : (
                    "Restricted"
                  )}
                </dd>
              </div>
            </dl>

            <div className="border-t border-border pt-3 text-sm">
              <div className="text-xs text-muted">Default Supplier</div>
              {product.supplier ? (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <Link
                    to={`/app/suppliers/${product.supplier.id}`}
                    className="font-medium text-primary-hover hover:underline"
                  >
                    {product.supplier.name} ({product.supplier.code})
                  </Link>
                  <Badge variant="default">Lead: {product.supplier.leadTimeDays}d</Badge>
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted">
                  No supplier details exposed or assigned for this SKU.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {canUpdatePrice ? (
        <PriceUpdateDialog
          open={priceModalOpen}
          onClose={() => setPriceModalOpen(false)}
          selectedProductIds={[product.id]}
          categories={categoriesQuery.data?.items ?? []}
        />
      ) : null}
    </div>
  );
}
