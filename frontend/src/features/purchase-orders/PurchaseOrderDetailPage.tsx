import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Info } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { formatInrString } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchPurchaseOrderById } from "./purchase-orders.api";

export function PurchaseOrderDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const poQuery = useQuery({
    queryKey: businessQueryKeys.purchaseOrderDetail(userId, id),
    queryFn: () => fetchPurchaseOrderById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  if (poQuery.isLoading) {
    return <LoadingSkeleton rows={6} />;
  }

  if (poQuery.isError || !poQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/purchase-orders"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Purchase Orders
        </Link>
        <ErrorState
          title="Unable to load purchase order"
          error={poQuery.error ?? new Error("Purchase order not found.")}
          onRetry={() => void poQuery.refetch()}
        />
      </div>
    );
  }

  const po = poQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/purchase-orders"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Purchase Orders
        </Link>
      </div>

      <PageHeader
        title={`Purchase Order ${po.poNumber}`}
        description={`Supplier: ${po.supplier.name} (${po.supplier.code})`}
        badge={
          <div className="flex items-center gap-2">
            <StatusBadge status={po.status} />
            <Badge variant="default">Lead: {po.supplier.leadTimeDays}d</Badge>
          </div>
        }
      />

      {!po.estimatedCostAvailable ? (
        <Alert variant="info">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
          <div>
            <AlertTitle>Procurement Cost Not Available</AlertTitle>
            <AlertDescription>
              Procurement cost not available. Catalog SKUs store retail prices only; supplier
              wholesale unit costs are omitted rather than estimated or fabricated.
            </AlertDescription>
          </div>
        </Alert>
      ) : null}

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Draft Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Supplier</span>
              <Link
                to={`/app/suppliers/${po.supplier.id}`}
                className="font-medium text-primary-hover hover:underline"
              >
                {po.supplier.name}
              </Link>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Line Items / Total Units</span>
              <span className="font-mono text-foreground">
                {po.totalItems} / {po.totalUnits}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Estimated Total</span>
              <span className="text-xs text-muted">
                {po.estimatedCostAvailable && po.totalEstimatedInr
                  ? formatInrString(po.totalEstimatedInr)
                  : "Procurement cost not available."}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Created (IST)</span>
              <DateTimeDisplay iso={po.createdAt} />
            </div>
            {po.notes ? (
              <div className="border-t border-border pt-2 text-xs">
                <span className="text-muted">Notes: </span>
                <span className="text-foreground">{po.notes}</span>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>Draft Line Items</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted">
                  <tr>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3 text-right">Stock Snapshot</th>
                    <th className="py-2 pr-3 text-right">Target</th>
                    <th className="py-2 pr-3 text-right">Order Qty</th>
                    <th className="py-2 text-right">Unit Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {po.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-mono text-xs text-muted">{item.sku}</td>
                      <td className="py-2.5 pr-3">
                        <Link
                          to={`/app/products/${item.productId}`}
                          className="font-medium text-foreground hover:text-primary-hover"
                        >
                          {item.productName}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-warning">
                        {item.currentStockSnapshot}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-muted">
                        {item.targetStockSnapshot}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-primary-hover">
                        +{item.orderQuantity}
                      </td>
                      <td className="py-2.5 text-right text-xs text-muted">
                        {item.estimatedCostAvailable && item.unitCostInr
                          ? formatInrString(item.unitCostInr)
                          : "N/A"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
