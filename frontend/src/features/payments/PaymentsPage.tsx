import { PAYMENT_METHOD_VALUES, PAYMENT_STATUS_VALUES, type PaymentDto } from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import { DataTable, SearchInput, type DataTableColumn } from "../../components/business/DataTable";
import { PageHeader } from "../../components/business/PageHeader";
import { PaginationControls } from "../../components/business/PaginationControls";
import {
  CurrencyDisplay,
  DateTimeDisplay,
  StatusBadge,
} from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Card, CardContent } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { PaymentFailureAnalysisPanel } from "./PaymentFailureAnalysisPanel";
import { fetchPayments, type PaymentListQueryParams } from "./payments.api";

type PaymentStatus = (typeof PAYMENT_STATUS_VALUES)[number];
type PaymentMethod = (typeof PAYMENT_METHOD_VALUES)[number];

export function PaymentsPage() {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);

  const [status, setStatus] = React.useState<"" | PaymentStatus>("");
  const [method, setMethod] = React.useState<"" | PaymentMethod>("");
  const [failureCode, setFailureCode] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [sortBy, setSortBy] =
    React.useState<NonNullable<PaymentListQueryParams["sortBy"]>>("transactedAt");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);

  const queryParams: PaymentListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(status ? { status } : {}),
    ...(method ? { method } : {}),
    ...(failureCode.trim() ? { failureCode: failureCode.trim() } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
  };

  const paymentsQuery = useQuery({
    queryKey: businessQueryKeys.paymentList(userId, queryParams as Record<string, unknown>),
    queryFn: ({ signal }) => fetchPayments(queryParams, { signal }),
    enabled: Boolean(user),
  });

  const rows = paymentsQuery.data?.items ?? [];
  const pagination = paymentsQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<PaymentListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("desc");
    }
    setPage(1);
  };

  const columns: Array<DataTableColumn<PaymentDto>> = [
    {
      key: "paymentRef",
      header: "Payment Ref",
      sortKey: "paymentRef",
      render: (row) => (
        <Link
          to={`/app/payments/${row.id}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.paymentRef}
        </Link>
      ),
    },
    {
      key: "orderNumber",
      header: "Order #",
      render: (row) => (
        <Link
          to={`/app/orders/${row.orderId}`}
          className="font-mono text-xs text-foreground hover:underline"
        >
          {row.orderNumber}
        </Link>
      ),
    },
    {
      key: "method",
      header: "Method",
      render: (row) => <Badge variant="default">{row.method}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      sortKey: "status",
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: "failureCode",
      header: "Failure Code",
      render: (row) =>
        row.failureCode ? (
          <span className="font-mono text-xs text-error">{row.failureCode}</span>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
    {
      key: "transactedAt",
      header: "Transacted (IST)",
      sortKey: "transactedAt",
      render: (row) => <DateTimeDisplay iso={row.transactedAt} />,
    },
    {
      key: "amountInr",
      header: "Amount",
      sortKey: "amountInr",
      align: "right",
      render: (row) => <CurrencyDisplay value={row.amountInr} />,
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (row) => (
        <Link
          to={`/app/payments/${row.id}`}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary-hover hover:underline"
        >
          Inspect
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments & Failure Investigation"
        description="Search transaction attempts, filter gateway failures, and export investigation CSVs."
        badge={
          pagination ? (
            <Badge variant="default">{pagination.totalItems} Transactions</Badge>
          ) : undefined
        }
      />

      <PaymentFailureAnalysisPanel />

      <div className="space-y-4">
        <h2 className="text-base font-semibold text-foreground">All Payment Transactions</h2>

        <Card>
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <SearchInput
                value={searchText}
                onChange={(next) => {
                  setSearchText(next);
                  setPage(1);
                }}
                placeholder="Search payment ref or order #..."
                ariaLabel="Search payments"
              />
            </div>

            <Select
              aria-label="Filter payment status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as "" | PaymentStatus);
                setPage(1);
              }}
            >
              <option value="">All Statuses</option>
              {PAYMENT_STATUS_VALUES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter payment method"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as "" | PaymentMethod);
                setPage(1);
              }}
            >
              <option value="">All Methods</option>
              {PAYMENT_METHOD_VALUES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>

            <Input
              type="text"
              placeholder="Failure code"
              aria-label="Filter failure code"
              value={failureCode}
              onChange={(e) => {
                setFailureCode(e.target.value);
                setPage(1);
              }}
            />

            <div className="flex items-center gap-2">
              <Input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
              />
              <Input
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </CardContent>
        </Card>

        <DataTable
          rows={rows}
          columns={columns}
          getRowKey={(row) => row.id}
          isLoading={paymentsQuery.isLoading}
          error={paymentsQuery.error}
          onRetry={() => void paymentsQuery.refetch()}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSortChange={toggleSort}
          emptyTitle="No matching payments"
          emptyDescription="Adjust transaction filters to view records."
        />

        {pagination ? (
          <PaginationControls
            pagination={pagination}
            isFetching={paymentsQuery.isFetching}
            onPageChange={setPage}
          />
        ) : null}
      </div>
    </div>
  );
}
