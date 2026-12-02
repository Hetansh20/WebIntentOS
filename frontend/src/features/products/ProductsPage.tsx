import type { ProductDto } from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, GitCompareArrows, IndianRupee } from "lucide-react";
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
import { deriveStockStatus } from "../../lib/format";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { PriceUpdateDialog } from "./PriceUpdateDialog";
import { ProductCompareDialog } from "./ProductCompareDialog";
import { fetchCategories, fetchProducts, type ProductListQueryParams } from "./products.api";

export function ProductsPage() {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canUpdatePrice = hasPermission("products:update_price");

  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);

  const [categorySlug, setCategorySlug] = React.useState("");
  const [isPremium, setIsPremium] = React.useState<"" | "true" | "false">("");
  const [isActive, setIsActive] = React.useState<"" | "true" | "false">("true");
  const [minPrice, setMinPrice] = React.useState("");
  const [maxPrice, setMaxPrice] = React.useState("");
  const [sortBy, setSortBy] = React.useState<ProductListQueryParams["sortBy"]>("name");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(1);

  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [priceModalOpen, setPriceModalOpen] = React.useState(false);

  const queryParams: ProductListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(categorySlug ? { categorySlug } : {}),
    ...(isPremium ? { isPremium } : {}),
    ...(isActive ? { isActive } : {}),
    ...(minPrice && Number(minPrice) >= 0 ? { minPrice: Number(minPrice) } : {}),
    ...(maxPrice && Number(maxPrice) >= 0 ? { maxPrice: Number(maxPrice) } : {}),
  };

  const categoriesQuery = useQuery({
    queryKey: businessQueryKeys.categories(userId),
    queryFn: () => fetchCategories({ limit: 50 }),
    enabled: Boolean(user),
  });

  const productsQuery = useQuery({
    queryKey: businessQueryKeys.productList(userId, queryParams as Record<string, unknown>),
    queryFn: () => fetchProducts(queryParams),
    enabled: Boolean(user),
  });

  const rows = productsQuery.data?.items ?? [];
  const pagination = productsQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<ProductListQueryParams["sortBy"]>;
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
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  };

  const selectedArray = [...selectedIds];
  const canCompare = selectedArray.length >= 2 && selectedArray.length <= 10;

  const columns: Array<DataTableColumn<ProductDto>> = [
    {
      key: "sku",
      header: "SKU",
      sortKey: "sku",
      render: (row) => (
        <Link
          to={`/app/products/${row.id}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.sku}
        </Link>
      ),
    },
    {
      key: "name",
      header: "Product",
      sortKey: "name",
      render: (row) => (
        <div className="min-w-0">
          <Link
            to={`/app/products/${row.id}`}
            className="font-medium text-foreground hover:text-primary-hover"
          >
            {row.name}
          </Link>
          <div className="mt-0.5 text-xs text-muted">{row.category.name}</div>
        </div>
      ),
    },
    {
      key: "tier",
      header: "Tier",
      render: (row) =>
        row.isPremium ? (
          <Badge variant="accent">Premium</Badge>
        ) : (
          <Badge variant="default">Standard</Badge>
        ),
    },
    {
      key: "priceInr",
      header: "Unit Price",
      sortKey: "priceInr",
      align: "right",
      render: (row) => <CurrencyDisplay value={row.priceInr} />,
    },
    {
      key: "stock",
      header: "Stock",
      render: (row) =>
        row.availableStock !== null ? (
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs tabular-nums text-foreground">
              {row.availableStock}
            </span>
            <StatusBadge status={deriveStockStatus(row.availableStock, row.availableStock <= 10)} />
          </div>
        ) : (
          <span className="text-xs text-muted">Restricted</span>
        ),
    },
    {
      key: "updatedAt",
      header: "Updated",
      sortKey: "updatedAt",
      render: (row) => <DateTimeDisplay iso={row.updatedAt} mode="date" />,
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (row) => (
        <Link
          to={`/app/products/${row.id}`}
          aria-label={`View ${row.name}`}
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
        title="Products & Catalog"
        description="Search SKUs, compare pricing across products, and apply audited admin price changes."
        badge={
          pagination ? <Badge variant="default">{pagination.totalItems} SKU(s)</Badge> : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canCompare}
              onClick={() => setCompareOpen(true)}
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              Compare ({selectedArray.length}/10)
            </Button>
            {canUpdatePrice ? (
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => setPriceModalOpen(true)}
              >
                <IndianRupee className="h-3.5 w-3.5" aria-hidden="true" />
                Update Prices
              </Button>
            ) : null}
          </div>
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <SearchInput
              value={searchText}
              onChange={(next) => {
                setSearchText(next);
                setPage(1);
              }}
              placeholder="Search SKU or product name..."
              ariaLabel="Search products"
            />
          </div>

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

          <Select
            aria-label="Filter by tier"
            value={isPremium}
            onChange={(e) => {
              setIsPremium(e.target.value as "" | "true" | "false");
              setPage(1);
            }}
          >
            <option value="">All Tiers</option>
            <option value="true">Premium Only</option>
            <option value="false">Standard Only</option>
          </Select>

          <Select
            aria-label="Filter by active status"
            value={isActive}
            onChange={(e) => {
              setIsActive(e.target.value as "" | "true" | "false");
              setPage(1);
            }}
          >
            <option value="true">Active SKUs</option>
            <option value="false">Inactive SKUs</option>
            <option value="">All Statuses</option>
          </Select>

          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="0"
              placeholder="Min ₹"
              aria-label="Minimum price INR"
              value={minPrice}
              onChange={(e) => {
                setMinPrice(e.target.value);
                setPage(1);
              }}
            />
            <Input
              type="number"
              min="0"
              placeholder="Max ₹"
              aria-label="Maximum price INR"
              value={maxPrice}
              onChange={(e) => {
                setMaxPrice(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </CardContent>
      </Card>

      {selectedArray.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/10 px-4 py-2 text-xs text-foreground">
          <span>
            <span className="font-semibold">{selectedArray.length}</span> product(s) selected.
            {selectedArray.length === 1 ? " Select at least 2 to compare." : ""}
            {selectedArray.length > 10 ? " Maximum 10 SKUs can be compared at once." : ""}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
            Clear selection
          </Button>
        </div>
      ) : null}

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={productsQuery.isLoading}
        error={productsQuery.error}
        onRetry={() => void productsQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        selectable
        selectedIds={selectedIds}
        onToggleRow={toggleRow}
        onTogglePageAll={togglePageAll}
        getRowAriaLabel={(row) => `Select ${row.name} (${row.sku})`}
        emptyTitle="No matching products"
        emptyDescription="No products matched the selected catalog filters."
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={productsQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}

      <ProductCompareDialog
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        productIds={selectedArray.slice(0, 10)}
      />

      {canUpdatePrice ? (
        <PriceUpdateDialog
          open={priceModalOpen}
          onClose={() => setPriceModalOpen(false)}
          selectedProductIds={selectedArray}
          categories={categoriesQuery.data?.items ?? []}
        />
      ) : null}
    </div>
  );
}
