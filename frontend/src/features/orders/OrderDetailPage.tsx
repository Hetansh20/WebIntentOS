import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CreditCard } from "lucide-react";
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
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchPayments } from "../payments/payments.api";
import { fetchOrderById } from "./orders.api";

export function OrderDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canReadPayments = hasPermission("payments:read");

  const orderQuery = useQuery({
    queryKey: businessQueryKeys.orderDetail(userId, id),
    queryFn: () => fetchOrderById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  const orderPaymentsQuery = useQuery({
    queryKey: businessQueryKeys.paymentList(userId, { orderId: id, limit: 20, page: 1 }),
    queryFn: () => fetchPayments({ orderId: id, limit: 20, page: 1 }),
    enabled: Boolean(user) && Boolean(id) && canReadPayments,
  });

  if (orderQuery.isLoading) {
    return <LoadingSkeleton rows={6} />;
  }

  if (orderQuery.isError || !orderQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/orders"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Orders
        </Link>
        <ErrorState
          title="Unable to load order"
          error={orderQuery.error ?? new Error("Order not found.")}
          onRetry={() => void orderQuery.refetch()}
        />
      </div>
    );
  }

  const order = orderQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/orders"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Orders
        </Link>
      </div>

      <PageHeader
        title={`Order ${order.orderNumber}`}
        description={`Customer ${order.customer.fullName} (${order.customer.city}) · ${order.itemCount} line item(s)`}
        badge={<StatusBadge status={order.status} />}
      />

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Order Financials</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Subtotal</dt>
                <dd>
                  <CurrencyDisplay value={order.subtotalInr} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Discount</dt>
                <dd>
                  <CurrencyDisplay value={order.discountInr} className="text-muted" />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Tax (GST)</dt>
                <dd>
                  <CurrencyDisplay value={order.taxInr} className="text-muted" />
                </dd>
              </div>
              <div className="flex justify-between border-t border-border pt-2.5 text-base font-semibold">
                <dt>Total ({order.currency})</dt>
                <dd>
                  <CurrencyDisplay value={order.totalInr} />
                </dd>
              </div>
              <div className="pt-2 text-xs text-muted">
                Placed at (IST): <DateTimeDisplay iso={order.placedAt} />
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Customer Summary (Minimized PII)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              <div className="text-xs text-muted">Full Name</div>
              <div className="font-medium text-foreground">{order.customer.fullName}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Customer Code</div>
              <div className="font-mono text-xs text-muted">{order.customer.code}</div>
            </div>
            <div>
              <div className="text-xs text-muted">City / Segment</div>
              <div className="text-foreground">
                {order.customer.city} · <Badge variant="default">{order.customer.segment}</Badge>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Associated Payments</CardTitle>
          </CardHeader>
          <CardContent>
            {!canReadPayments ? (
              <p className="text-xs text-muted">
                Requires payments:read permission to view payment transactions.
              </p>
            ) : orderPaymentsQuery.isLoading ? (
              <p className="text-xs text-muted">Loading payment transactions...</p>
            ) : (orderPaymentsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-xs text-muted">No payments recorded for this order.</p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {orderPaymentsQuery.data?.items.map((pay) => (
                  <li
                    key={pay.id}
                    className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 p-2.5"
                  >
                    <div>
                      <Link
                        to={`/app/payments/${pay.id}`}
                        className="font-mono font-medium text-primary-hover hover:underline"
                      >
                        {pay.paymentRef}
                      </Link>
                      <div className="mt-0.5 text-muted">
                        {pay.method} · <CurrencyDisplay value={pay.amountInr} />
                      </div>
                    </div>
                    <StatusBadge status={pay.status} />
                  </li>
                ))}
              </ul>
            )}
            {canReadPayments ? (
              <Link to={`/app/payments`} className="mt-3 block">
                <Button variant="outline" size="sm" className="w-full">
                  <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                  Inspect All Payments
                </Button>
              </Link>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Historical Line Items</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted">
                <tr>
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3 text-right">Qty</th>
                  <th className="py-2 pr-3 text-right">Unit Price</th>
                  <th className="py-2 pr-3 text-right">Discount</th>
                  <th className="py-2 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {order.items.map((item) => (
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
                    <td className="py-2.5 pr-3 text-right font-mono">{item.quantity}</td>
                    <td className="py-2.5 pr-3 text-right">
                      <CurrencyDisplay value={item.unitPriceInr} />
                    </td>
                    <td className="py-2.5 pr-3 text-right">
                      <CurrencyDisplay value={item.discountInr} className="text-muted" />
                    </td>
                    <td className="py-2.5 text-right font-medium">
                      <CurrencyDisplay value={item.lineTotalInr} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
