import { STOCK_STATUS_VALUES, type InventoryItemDto } from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { Boxes, ClipboardPlus, Eye } from "lucide-react";
import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable, SearchInput, type DataTableColumn } from "../../components/business/DataTable";
import { PageHeader } from "../../components/business/PageHeader";
import { PaginationControls } from "../../components/business/PaginationControls";
import { ErrorState } from "../../components/business/StateFeedback";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { deriveStockStatus } from "../../lib/format";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Dialog } from "../../components/ui/dialog";
import { Select } from "../../components/ui/select";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchCategories } from "../products/products.api";
import {
  fetchInventory,
  fetchInventoryByProductId,
  type InventoryListQueryParams,
} from "./inventory.api";
import { ReplenishmentDialog } from "./ReplenishmentDialog";

type StockStatusFilter = (typeof STOCK_STATUS_VALUES)[number];

export function InventoryPage() {
  const [searchParams] = useSearchParams();
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canPreviewReplenishment = hasPermission("inventory:read");

  const initialStockStatus = (searchParams.get("stockStatus") as StockStatusFilter | null) ?? "ALL";

  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);

  const [stockStatus, setStockStatus] = React.useState<StockStatusFilter>(
    STOCK_STATUS_VALUES.includes(initialStockStatus) ? initialStockStatus : "ALL",
  );
  const [categorySlug, setCategorySlug] = React.useState("");
  const [zeroOnly, setZeroOnly] = React.useState(false);
  const [sortBy, setSortBy] =
    React.useState<NonNullable<InventoryListQueryParams["sortBy"]>>("quantityOnHand");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(1);

  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [replenishmentOpen, setReplenishmentOpen] = React.useState(false);
  const [inspectProductId, setInspectProductId] = React.useState<string | null>(null);

  const queryParams: InventoryListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    activeOnly: "true",
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(stockStatus !== "ALL" ? { stockStatus } : {}),
    ...(categorySlug ? { categorySlug } : {}),
    ...(zeroOnly ? { zeroOnly: "true" } : {}),
  };

  const categoriesQuery = useQuery({
    queryKey: businessQueryKeys.categories(userId),
    queryFn: () => fetchCategories({ limit: 50 }),
    enabled: Boolean(user),
  });

  const inventoryQuery = useQuery({
    queryKey: businessQueryKeys.inventoryList(userId, queryParams as Record<string, unknown>),
    queryFn: () => fetchInventory(queryParams),
    enabled: Boolean(user),
  });

  const detailQuery = useQuery({
    queryKey: businessQueryKeys.inventoryDetail(userId, inspectProductId ?? ""),
    queryFn: () => fetchInventoryByProductId(inspectProductId!),
    enabled: Boolean(user) && Boolean(inspectProductId),
  });

  const rows = inventoryQuery.data?.items ?? [];
  const pagination = inventoryQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<InventoryListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("asc");
    }
    setPage(1);
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePageAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of rows) {
        if (checked) next.add(row.productId);
        else next.delete(row.productId);
      }
      return next;
    });
  };

  const columns: Array<DataTableColumn<InventoryItemDto>> = [
    {
      key: "sku",
      header: "SKU",
      sortKey: "sku",
      render: (row) => (
        <Link
          to={`/app/products/${row.productId}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.sku}
        </Link>
      ),
    },
    {
      key: "productName",
      header: "Product",
      sortKey: "productName",
      render: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{row.productName}</div>
          <div className="text-xs text-muted">{row.categoryName}</div>
        </div>
      ),
    },
    {
      key: "availableStock",
      header: "Available",
      sortKey: "quantityOnHand",
      align: "right",
      render: (row) => (
        <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
          {row.availableStock}
        </span>
      ),
    },
    {
      key: "onHandReserved",
      header: "On Hand / Reserved",
      align: "right",
      render: (row) => (
        <span className="font-mono text-xs tabular-nums text-muted">
          {row.quantityOnHand} / {row.reservedQuantity}
        </span>
      ),
    },
    {
      key: "thresholdTarget",
      header: "Reorder / Target",
      align: "right",
      render: (row) => (
        <span className="font-mono text-xs tabular-nums text-muted">
          {row.reorderThreshold} / {row.targetStockLevel}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge status={deriveStockStatus(row.availableStock, row.isLowStock)} />
      ),
    },
    {
      key: "supplier",
      header: "Default Supplier",
      render: (row) =>
        row.supplier ? (
          <Link
            to={`/app/suppliers/${row.supplier.id}`}
            className="text-xs text-primary-hover hover:underline"
          >
            {row.supplier.name} ({row.supplier.leadTimeDays}d)
          </Link>
        ) : (
          <span className="text-xs text-muted">Unassigned</span>
        ),
    },
    {
      key: "inspect",
      header: "",
      align: "right",
      render: (row) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setInspectProductId(row.productId)}
          aria-label={`Inspect inventory for ${row.sku}`}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inventory & Replenishment"
        description="Monitor available stock, low-stock thresholds, and non-mutating replenishment proposals."
        badge={
          <div className="flex items-center gap-1.5">
            <Badge variant="default">
              <Boxes className="mr-1 h-3 w-3" aria-hidden="true" />
              Read-Only Stock Ledger
            </Badge>
            {pagination ? <Badge variant="accent">{pagination.totalItems} SKUs</Badge> : null}
          </div>
        }
        actions={
          canPreviewReplenishment ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setReplenishmentOpen(true)}
            >
              <ClipboardPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Preview Replenishment
            </Button>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <SearchInput
            value={searchText}
            onChange={(next) => {
              setSearchText(next);
              setPage(1);
            }}
            placeholder="Search SKU or product..."
            ariaLabel="Search inventory"
          />

          <Select
            aria-label="Filter by stock status"
            value={stockStatus}
            onChange={(e) => {
              setStockStatus(e.target.value as StockStatusFilter);
              setPage(1);
            }}
          >
            <option value="ALL">All Stock Statuses</option>
            <option value="LOW_STOCK">Low Stock (&lt;= threshold)</option>
            <option value="OUT_OF_STOCK">Out of Stock (0 available)</option>
            <option value="IN_STOCK">Healthy Stock</option>
          </Select>

          <Select
            aria-label="Filter by category"
            value={categorySlug}
            onChange={(e) => {
              setCategorySlug(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Categories</option>
            {(categoriesQuery.data?.items ?? []).map((cat) => (
              <option key={cat.id} value={cat.slug}>
                {cat.name}
              </option>
            ))}
          </Select>

          <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-sidebar px-3 text-xs text-foreground">
            <input
              type="checkbox"
              checked={zeroOnly}
              onChange={(e) => {
                setZeroOnly(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            Zero available stock only
          </label>
        </CardContent>
      </Card>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.productId}
        isLoading={inventoryQuery.isLoading}
        error={inventoryQuery.error}
        onRetry={() => void inventoryQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        selectable
        selectedIds={selectedIds}
        onToggleRow={toggleRow}
        onTogglePageAll={togglePageAll}
        getRowAriaLabel={(row) => `Select inventory for ${row.sku}`}
        emptyTitle="No matching inventory rows"
        emptyDescription="Try clearing filters or inspecting another stock status."
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={inventoryQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}

      <ReplenishmentDialog
        open={replenishmentOpen}
        onClose={() => setReplenishmentOpen(false)}
        defaultCategorySlug={categorySlug}
        selectedProductIds={[...selectedIds]}
      />

      <Dialog
        open={Boolean(inspectProductId)}
        onClose={() => setInspectProductId(null)}
        title="Inventory Record Details"
        description="Live read-only stock snapshot; direct manual stock mutations are disabled in Phase 05."
        maxWidthClass="max-w-lg"
      >
        {detailQuery.isLoading ? (
          <p className="text-xs text-muted">Loading inventory record...</p>
        ) : detailQuery.isError ? (
          <ErrorState error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
        ) : detailQuery.data ? (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-foreground">{detailQuery.data.productName}</div>
                <div className="font-mono text-xs text-muted">{detailQuery.data.sku}</div>
              </div>
              <StatusBadge
                status={deriveStockStatus(
                  detailQuery.data.availableStock,
                  detailQuery.data.isLowStock,
                )}
              />
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-sidebar/50 p-3 text-xs">
              <div>
                <dt className="text-muted">Available Stock</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-foreground">
                  {detailQuery.data.availableStock}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Quantity On Hand</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-foreground">
                  {detailQuery.data.quantityOnHand}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Reserved Quantity</dt>
                <dd className="mt-0.5 font-mono text-foreground">
                  {detailQuery.data.reservedQuantity}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Reorder / Target</dt>
                <dd className="mt-0.5 font-mono text-foreground">
                  {detailQuery.data.reorderThreshold} / {detailQuery.data.targetStockLevel}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Record Version</dt>
                <dd className="mt-0.5 font-mono text-foreground">v{detailQuery.data.version}</dd>
              </div>
              <div>
                <dt className="text-muted">Updated (IST)</dt>
                <dd className="mt-0.5">
                  <DateTimeDisplay iso={detailQuery.data.updatedAt} />
                </dd>
              </div>
            </dl>

            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={() => setInspectProductId(null)}>
                Close
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
