import { ORDER_STATUS_VALUES, type OrderSummaryDto } from "@intentflow/shared";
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
import { fetchOrders, type OrderListQueryParams } from "./orders.api";

type OrderStatusFilter = (typeof ORDER_STATUS_VALUES)[number];

export function OrdersPage() {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);

  const [status, setStatus] = React.useState<"" | OrderStatusFilter>("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [minTotal, setMinTotal] = React.useState("");
  const [sortBy, setSortBy] =
    React.useState<NonNullable<OrderListQueryParams["sortBy"]>>("placedAt");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);

  const queryParams: OrderListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(status ? { status } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    ...(minTotal && Number(minTotal) >= 0 ? { minTotal: Number(minTotal) } : {}),
  };

  const ordersQuery = useQuery({
    queryKey: businessQueryKeys.orderList(userId, queryParams as Record<string, unknown>),
    queryFn: () => fetchOrders(queryParams),
    enabled: Boolean(user),
  });

  const rows = ordersQuery.data?.items ?? [];
  const pagination = ordersQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<OrderListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("desc");
    }
    setPage(1);
  };

  const columns: Array<DataTableColumn<OrderSummaryDto>> = [
    {
      key: "orderNumber",
      header: "Order #",
      sortKey: "orderNumber",
      render: (row) => (
        <Link
          to={`/app/orders/${row.id}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.orderNumber}
        </Link>
      ),
    },
    {
      key: "customer",
      header: "Customer",
      render: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{row.customer.fullName}</div>
          <div className="text-xs text-muted">
            {row.customer.city} · {row.customer.segment}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortKey: "status",
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: "itemCount",
      header: "Items",
      align: "right",
      render: (row) => <span className="font-mono text-xs text-muted">{row.itemCount}</span>,
    },
    {
      key: "placedAt",
      header: "Placed (IST)",
      sortKey: "placedAt",
      render: (row) => <DateTimeDisplay iso={row.placedAt} />,
    },
    {
      key: "totalInr",
      header: "Total",
      sortKey: "totalInr",
      align: "right",
      render: (row) => <CurrencyDisplay value={row.totalInr} />,
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (row) => (
        <Link
          to={`/app/orders/${row.id}`}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary-hover hover:underline"
        >
          Details
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Orders"
        description="Inspect customer orders, status breakdowns, and historical line totals."
        badge={
          pagination ? <Badge variant="default">{pagination.totalItems} Orders</Badge> : undefined
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <SearchInput
              value={searchText}
              onChange={(next) => {
                setSearchText(next);
                setPage(1);
              }}
              placeholder="Search order #, customer name, or city..."
              ariaLabel="Search orders"
            />
          </div>
          <Select
            aria-label="Filter order status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as "" | OrderStatusFilter);
              setPage(1);
            }}
          >
            <option value="">All Statuses</option>
            {ORDER_STATUS_VALUES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="Placed from date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
            <Input
              type="date"
              aria-label="Placed to date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Input
            type="number"
            min="0"
            placeholder="Min Total ₹"
            aria-label="Minimum order total INR"
            value={minTotal}
            onChange={(e) => {
              setMinTotal(e.target.value);
              setPage(1);
            }}
          />
        </CardContent>
      </Card>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={ordersQuery.isLoading}
        error={ordersQuery.error}
        onRetry={() => void ordersQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        emptyTitle="No matching orders"
        emptyDescription="Adjust the search text, status, date window, or minimum total."
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={ordersQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}
