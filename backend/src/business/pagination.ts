import type { PaginationMeta } from "@intentflow/shared";

export function computePaginationOffset(
  page: number,
  limit: number,
): { skip: number; take: number } {
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(100, Math.max(1, limit));
  return {
    skip: (safePage - 1) * safeLimit,
    take: safeLimit,
  };
}

export function buildPaginationMeta(
  page: number,
  limit: number,
  totalItems: number,
): PaginationMeta {
  const safeLimit = Math.min(100, Math.max(1, limit));
  return {
    page: Math.max(1, page),
    limit: safeLimit,
    totalItems,
    totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / safeLimit),
  };
}
