import { PURCHASE_ORDER_STATUS_VALUES, type PurchaseOrderDto } from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ClipboardPlus } from "lucide-react";
import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable, type DataTableColumn } from "../../components/business/DataTable";
import { PageHeader } from "../../components/business/PageHeader";
import { PaginationControls } from "../../components/business/PaginationControls";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Select } from "../../components/ui/select";
import { formatInrString } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { PurchaseOrderCreateDialog } from "./PurchaseOrderCreateDialog";
import { fetchPurchaseOrders, type PurchaseOrderListQueryParams } from "./purchase-orders.api";

type PoStatus = (typeof PURCHASE_ORDER_STATUS_VALUES)[number];

export function PurchaseOrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canCreatePo = hasPermission("purchase_orders:create");

  const [status, setStatus] = React.useState<"" | PoStatus>("");
  const [sortBy, setSortBy] =
    React.useState<NonNullable<PurchaseOrderListQueryParams["sortBy"]>>("createdAt");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);

  const shouldAutoOpen = searchParams.get("createDraft") === "1";
  const initialThreshold = Number(searchParams.get("threshold") ?? "10") || 10;
  const initialTargetStock = Number(searchParams.get("targetStock") ?? "50") || 50;
  const initialCategorySlug = searchParams.get("categorySlug") ?? "";

  const [createOpen, setCreateOpen] = React.useState(false);
  const effectiveCreateOpen = createOpen || shouldAutoOpen;

  const queryParams: PurchaseOrderListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(status ? { status } : {}),
  };

  const posQuery = useQuery({
    queryKey: businessQueryKeys.purchaseOrderList(userId, queryParams as Record<string, unknown>),
    queryFn: () => fetchPurchaseOrders(queryParams),
    enabled: Boolean(user),
  });

  const rows = posQuery.data?.items ?? [];
  const pagination = posQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<PurchaseOrderListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("desc");
    }
    setPage(1);
  };

  const handleCloseModal = () => {
    setCreateOpen(false);
    if (searchParams.has("createDraft")) {
      const next = new URLSearchParams(searchParams);
      next.delete("createDraft");
      next.delete("threshold");
      next.delete("targetStock");
      next.delete("categorySlug");
      setSearchParams(next, { replace: true });
    }
  };

  const columns: Array<DataTableColumn<PurchaseOrderDto>> = [
    {
      key: "poNumber",
      header: "PO #",
      sortKey: "poNumber",
      render: (row) => (
        <Link
          to={`/app/purchase-orders/${row.id}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.poNumber}
        </Link>
      ),
    },
    {
      key: "supplier",
      header: "Supplier",
      render: (row) => (
        <div>
          <Link
            to={`/app/suppliers/${row.supplier.id}`}
            className="font-medium text-foreground hover:text-primary-hover"
          >
            {row.supplier.name}
          </Link>
          <div className="font-mono text-[11px] text-muted">
            {row.supplier.code} · {row.supplier.leadTimeDays}d lead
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
      key: "units",
      header: "Lines / Units",
      align: "right",
      render: (row) => (
        <span className="font-mono text-xs text-foreground">
          {row.totalItems} SKUs / {row.totalUnits} units
        </span>
      ),
    },
    {
      key: "estimate",
      header: "Estimated Total",
      align: "right",
      render: (row) =>
        row.estimatedCostAvailable && row.totalEstimatedInr ? (
          <span className="font-mono text-xs text-foreground">
            {formatInrString(row.totalEstimatedInr)}
          </span>
        ) : (
          <span className="text-xs text-muted">Procurement cost not available.</span>
        ),
    },
    {
      key: "createdAt",
      header: "Created (IST)",
      sortKey: "createdAt",
      render: (row) => <DateTimeDisplay iso={row.createdAt} />,
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (row) => (
        <Link
          to={`/app/purchase-orders/${row.id}`}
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
        title="Purchase Orders"
        description="Supplier-grouped draft purchase orders created from previewed replenishment thresholds."
        badge={
          pagination ? <Badge variant="default">{pagination.totalItems} Drafts</Badge> : undefined
        }
        actions={
          canCreatePo ? (
            <Button type="button" variant="default" size="sm" onClick={() => setCreateOpen(true)}>
              <ClipboardPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Create Draft POs
            </Button>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <div className="w-60">
            <Select
              aria-label="Filter PO status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as "" | PoStatus);
                setPage(1);
              }}
            >
              <option value="">All PO Statuses</option>
              {PURCHASE_ORDER_STATUS_VALUES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-xs text-muted">
            Managers see drafts they created; Admins see all workspace purchase order drafts.
          </p>
        </CardContent>
      </Card>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={posQuery.isLoading}
        error={posQuery.error}
        onRetry={() => void posQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        emptyTitle="No draft purchase orders yet"
        emptyDescription="Preview low-stock replenishment to generate supplier-grouped draft purchase orders."
        emptyAction={
          canCreatePo ? (
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              Create Draft POs
            </Button>
          ) : undefined
        }
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={posQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}

      {canCreatePo ? (
        <PurchaseOrderCreateDialog
          open={effectiveCreateOpen}
          onClose={handleCloseModal}
          initialThreshold={initialThreshold}
          initialTargetStock={initialTargetStock}
          initialCategorySlug={initialCategorySlug}
        />
      ) : null}
    </div>
  );
}
