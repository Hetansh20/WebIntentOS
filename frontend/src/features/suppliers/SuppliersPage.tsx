import type { SupplierSummaryDto } from "@intentflow/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import { DataTable, SearchInput, type DataTableColumn } from "../../components/business/DataTable";
import { PageHeader } from "../../components/business/PageHeader";
import { PaginationControls } from "../../components/business/PaginationControls";
import { StatusBadge } from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Card, CardContent } from "../../components/ui/card";
import { Select } from "../../components/ui/select";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchSuppliers, type SupplierListQueryParams } from "./suppliers.api";

export function SuppliersPage() {
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";

  const [searchText, setSearchText] = React.useState("");
  const debouncedSearch = useDebouncedValue(searchText, 300);
  const [isActive, setIsActive] = React.useState<"" | "true" | "false">("true");
  const [sortBy, setSortBy] =
    React.useState<NonNullable<SupplierListQueryParams["sortBy"]>>("name");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(1);

  const queryParams: SupplierListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
    ...(isActive ? { isActive } : {}),
  };

  const suppliersQuery = useQuery({
    queryKey: businessQueryKeys.supplierList(userId, queryParams as Record<string, unknown>),
    queryFn: () => fetchSuppliers(queryParams),
    enabled: Boolean(user),
  });

  const rows = suppliersQuery.data?.items ?? [];
  const pagination = suppliersQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<SupplierListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("asc");
    }
    setPage(1);
  };

  const columns: Array<DataTableColumn<SupplierSummaryDto>> = [
    {
      key: "code",
      header: "Code",
      sortKey: "code",
      render: (row) => (
        <Link
          to={`/app/suppliers/${row.id}`}
          className="font-mono text-xs text-primary-hover hover:underline"
        >
          {row.code}
        </Link>
      ),
    },
    {
      key: "name",
      header: "Supplier Name",
      sortKey: "name",
      render: (row) => (
        <Link
          to={`/app/suppliers/${row.id}`}
          className="font-medium text-foreground hover:text-primary-hover"
        >
          {row.name}
        </Link>
      ),
    },
    {
      key: "leadTimeDays",
      header: "Lead Time",
      sortKey: "leadTimeDays",
      align: "right",
      render: (row) => <span className="font-mono text-xs">{row.leadTimeDays} days</span>,
    },
    {
      key: "counts",
      header: "Active Catalog",
      align: "right",
      render: (row) => (
        <span className="font-mono text-xs">{row.activeProductCount ?? 0} active SKUs</span>
      ),
    },
    {
      key: "contact",
      header: "Contact",
      render: (row) => (
        <div className="text-xs text-muted">
          <div className="font-medium text-foreground">{row.contactName}</div>
          <div>{row.contactEmail}</div>
          <div className="font-mono text-[11px]">{row.contactPhone}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge status={row.isActive ? "ACTIVE" : "INACTIVE"} />,
    },
    {
      key: "action",
      header: "",
      align: "right",
      render: (row) => (
        <Link
          to={`/app/suppliers/${row.id}`}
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
        title="Suppliers"
        description="Vendor lead times, contact profiles, and low-stock SKU coverage."
        badge={
          pagination ? <Badge variant="default">{pagination.totalItems} Vendors</Badge> : undefined
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <SearchInput
              value={searchText}
              onChange={(next) => {
                setSearchText(next);
                setPage(1);
              }}
              placeholder="Search supplier name, code, or email..."
              ariaLabel="Search suppliers"
            />
          </div>
          <Select
            aria-label="Filter supplier status"
            value={isActive}
            onChange={(e) => {
              setIsActive(e.target.value as "" | "true" | "false");
              setPage(1);
            }}
          >
            <option value="true">Active Suppliers</option>
            <option value="false">Inactive Suppliers</option>
            <option value="">All Suppliers</option>
          </Select>
        </CardContent>
      </Card>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={suppliersQuery.isLoading}
        error={suppliersQuery.error}
        onRetry={() => void suppliersQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        emptyTitle="No matching suppliers"
        emptyDescription="Adjust your search query or active status filter."
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={suppliersQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}
