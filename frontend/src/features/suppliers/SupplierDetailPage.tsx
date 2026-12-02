import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import { StatusBadge } from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { deriveStockStatus } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchProducts } from "../products/products.api";
import { fetchSupplierById } from "./suppliers.api";

export function SupplierDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const supplierQuery = useQuery({
    queryKey: businessQueryKeys.supplierDetail(userId, id),
    queryFn: () => fetchSupplierById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  const suppliedProductsQuery = useQuery({
    queryKey: businessQueryKeys.productList(userId, { supplierId: id, limit: 20, page: 1 }),
    queryFn: () => fetchProducts({ supplierId: id, limit: 20, page: 1 }),
    enabled: Boolean(user) && Boolean(id),
  });

  if (supplierQuery.isLoading) {
    return <LoadingSkeleton rows={5} />;
  }

  if (supplierQuery.isError || !supplierQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/suppliers"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Suppliers
        </Link>
        <ErrorState
          title="Unable to load supplier"
          error={supplierQuery.error ?? new Error("Supplier not found.")}
          onRetry={() => void supplierQuery.refetch()}
        />
      </div>
    );
  }

  const supplier = supplierQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/suppliers"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Suppliers
        </Link>
      </div>

      <PageHeader
        title={supplier.name}
        description={`Vendor Code: ${supplier.code}`}
        badge={
          <div className="flex items-center gap-2">
            <Badge variant="default">Lead Time: {supplier.leadTimeDays} days</Badge>
            <StatusBadge status={supplier.isActive ? "ACTIVE" : "INACTIVE"} />
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-3">
        <Card className="md:col-span-1">
          <CardHeader>
            <CardTitle>Vendor Metadata</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="text-xs">
              <div className="text-muted">Primary Contact</div>
              <div className="mt-0.5 font-medium text-foreground">{supplier.contactName}</div>
            </div>
            <div className="flex items-center gap-2 text-muted">
              <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{supplier.contactEmail}</span>
            </div>
            <div className="flex items-center gap-2 text-muted">
              <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="font-mono">{supplier.contactPhone}</span>
            </div>
            <div className="border-t border-border pt-3 text-xs">
              <div className="text-muted">Active Supplied SKUs</div>
              <div className="mt-1 font-mono text-base font-semibold text-foreground">
                {supplier.activeProductCount ??
                  suppliedProductsQuery.data?.pagination.totalItems ??
                  0}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Supplied Products</CardTitle>
          </CardHeader>
          <CardContent>
            {suppliedProductsQuery.isLoading ? (
              <p className="text-xs text-muted">Loading supplier catalog...</p>
            ) : suppliedProductsQuery.isError ? (
              <ErrorState
                error={suppliedProductsQuery.error}
                onRetry={() => void suppliedProductsQuery.refetch()}
              />
            ) : (suppliedProductsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-xs text-muted">No catalog products assigned to this vendor.</p>
            ) : (
              <ul className="divide-y divide-border/70 text-sm">
                {suppliedProductsQuery.data?.items.map((prod) => (
                  <li key={prod.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link
                        to={`/app/products/${prod.id}`}
                        className="font-medium text-foreground hover:text-primary-hover"
                      >
                        {prod.name}
                      </Link>
                      <div className="font-mono text-[11px] text-muted">{prod.sku}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      {prod.availableStock !== null ? (
                        <>
                          <span className="font-mono text-xs text-muted">
                            {prod.availableStock} avail
                          </span>
                          <StatusBadge
                            status={deriveStockStatus(
                              prod.availableStock,
                              prod.availableStock <= 10,
                            )}
                          />
                        </>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
