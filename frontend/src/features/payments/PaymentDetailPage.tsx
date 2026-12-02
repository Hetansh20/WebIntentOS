import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import {
  CurrencyDisplay,
  DateTimeDisplay,
  StatusBadge,
} from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchPaymentById } from "./payments.api";

export function PaymentDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const paymentQuery = useQuery({
    queryKey: businessQueryKeys.paymentDetail(userId, id),
    queryFn: () => fetchPaymentById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  if (paymentQuery.isLoading) {
    return <LoadingSkeleton rows={5} />;
  }

  if (paymentQuery.isError || !paymentQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/payments"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Payments
        </Link>
        <ErrorState
          title="Unable to load payment details"
          error={paymentQuery.error ?? new Error("Payment not found.")}
          onRetry={() => void paymentQuery.refetch()}
        />
      </div>
    );
  }

  const payment = paymentQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/payments"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Payments
        </Link>
      </div>

      <PageHeader
        title={`Payment ${payment.paymentRef}`}
        description={`Linked to Order ${payment.orderNumber}`}
        badge={
          <div className="flex items-center gap-2">
            <Badge variant="default">{payment.method}</Badge>
            <StatusBadge status={payment.status} />
          </div>
        }
      />

      {payment.status === "FAILED" ? (
        <Alert variant="error">
          <div>
            <AlertTitle>Failure Diagnostic: {payment.failureCode ?? "UNKNOWN"}</AlertTitle>
            <AlertDescription>
              {payment.failureReason ?? "Gateway declined or timed out this transaction attempt."}
            </AlertDescription>
          </div>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Transaction Metadata</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">Amount ({payment.currency})</dt>
              <dd className="mt-1 text-xl font-semibold">
                <CurrencyDisplay value={payment.amountInr} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Order Number</dt>
              <dd className="mt-1 font-mono">
                <Link
                  to={`/app/orders/${payment.orderId}`}
                  className="text-primary-hover hover:underline"
                >
                  {payment.orderNumber}
                </Link>{" "}
                <StatusBadge status={payment.orderStatus} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Transacted (IST)</dt>
              <dd className="mt-1">
                <DateTimeDisplay iso={payment.transactedAt} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Gateway Method</dt>
              <dd className="mt-1 font-medium text-foreground">{payment.method}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Failure Code</dt>
              <dd className="mt-1 font-mono text-error">{payment.failureCode ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Failure Reason</dt>
              <dd className="mt-1 text-muted">{payment.failureReason ?? "N/A"}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
