import { ArrowDown, ArrowUp, ArrowUpDown, Search, X } from "lucide-react";
import type * as React from "react";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateFeedback";

export interface DataTableColumn<TRow> {
  key: string;
  header: string;
  sortKey?: string;
  align?: "left" | "right";
  className?: string;
  render: (row: TRow) => React.ReactNode;
}

export interface DataTableProps<TRow> {
  rows: readonly TRow[];
  columns: ReadonlyArray<DataTableColumn<TRow>>;
  getRowKey: (row: TRow) => string;
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  onSortChange?: (sortKey: string) => void;
  selectable?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleRow?: (rowId: string) => void;
  onTogglePageAll?: (checked: boolean) => void;
  getRowAriaLabel?: (row: TRow) => string;
}

export function DataTable<TRow>({
  rows,
  columns,
  getRowKey,
  isLoading = false,
  error,
  onRetry,
  emptyTitle = "No records found",
  emptyDescription = "Adjust your search or filters to see matching records.",
  emptyAction,
  sortBy,
  sortOrder,
  onSortChange,
  selectable = false,
  selectedIds,
  onToggleRow,
  onTogglePageAll,
  getRowAriaLabel,
}: DataTableProps<TRow>) {
  if (isLoading) {
    return <LoadingSkeleton rows={6} />;
  }
  if (error) {
    return <ErrorState error={error} onRetry={onRetry} />;
  }
  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }

  const allOnPageSelected =
    selectable &&
    rows.length > 0 &&
    Boolean(selectedIds) &&
    rows.every((r) => selectedIds!.has(getRowKey(r)));

  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {selectable ? (
            <TableHead className="w-10">
              <input
                type="checkbox"
                aria-label="Select all rows on current page"
                checked={allOnPageSelected}
                onChange={(e) => onTogglePageAll?.(e.target.checked)}
                className="h-4 w-4 rounded border-border bg-sidebar accent-primary cursor-pointer"
              />
            </TableHead>
          ) : null}
          {columns.map((col) => {
            const isSorted = Boolean(col.sortKey && sortBy === col.sortKey);
            return (
              <TableHead
                key={col.key}
                className={cn(col.align === "right" && "text-right", col.className)}
              >
                {col.sortKey && onSortChange ? (
                  <button
                    type="button"
                    onClick={() => onSortChange(col.sortKey!)}
                    className={cn(
                      "inline-flex items-center gap-1 font-semibold uppercase tracking-wider hover:text-foreground cursor-pointer",
                      isSorted ? "text-primary-hover" : "text-muted",
                    )}
                  >
                    <span>{col.header}</span>
                    {isSorted ? (
                      sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                    )}
                  </button>
                ) : (
                  col.header
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const rowId = getRowKey(row);
          const checked = Boolean(selectedIds?.has(rowId));
          return (
            <TableRow key={rowId} className={checked ? "bg-primary/10" : undefined}>
              {selectable ? (
                <TableCell className="w-10">
                  <input
                    type="checkbox"
                    aria-label={getRowAriaLabel ? getRowAriaLabel(row) : `Select row ${rowId}`}
                    checked={checked}
                    onChange={() => onToggleRow?.(rowId)}
                    className="h-4 w-4 rounded border-border bg-sidebar accent-primary cursor-pointer"
                  />
                </TableCell>
              ) : null}
              {columns.map((col) => (
                <TableCell
                  key={col.key}
                  className={cn(col.align === "right" && "text-right", col.className)}
                >
                  {col.render(row)}
                </TableCell>
              ))}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = "Search...",
  ariaLabel = "Search",
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="pl-8 pr-8"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
