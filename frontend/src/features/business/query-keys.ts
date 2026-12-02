export const businessQueryKeys = {
  all: (userId: string) => ["business", userId] as const,

  dashboard: (userId: string) => ["business", userId, "dashboard"] as const,
  dashboardSummary: (userId: string) => ["business", userId, "dashboard", "summary"] as const,

  categories: (userId: string, params?: Record<string, unknown>) =>
    ["business", userId, "categories", params ?? {}] as const,

  products: (userId: string) => ["business", userId, "products"] as const,
  productList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "products", "list", params] as const,
  productDetail: (userId: string, id: string) =>
    ["business", userId, "products", "detail", id] as const,
  productCompare: (userId: string, ids: string[]) =>
    ["business", userId, "products", "compare", ids] as const,

  inventory: (userId: string) => ["business", userId, "inventory"] as const,
  inventoryList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "inventory", "list", params] as const,
  inventoryLowStock: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "inventory", "low-stock", params] as const,
  inventoryDetail: (userId: string, productId: string) =>
    ["business", userId, "inventory", "detail", productId] as const,

  suppliers: (userId: string) => ["business", userId, "suppliers"] as const,
  supplierList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "suppliers", "list", params] as const,
  supplierDetail: (userId: string, id: string) =>
    ["business", userId, "suppliers", "detail", id] as const,

  orders: (userId: string) => ["business", userId, "orders"] as const,
  orderList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "orders", "list", params] as const,
  orderDetail: (userId: string, id: string) =>
    ["business", userId, "orders", "detail", id] as const,

  payments: (userId: string) => ["business", userId, "payments"] as const,
  paymentList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "payments", "list", params] as const,
  paymentDetail: (userId: string, id: string) =>
    ["business", userId, "payments", "detail", id] as const,

  sales: (userId: string) => ["business", userId, "sales"] as const,
  salesSummary: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "sales", "summary", params] as const,
  salesTrends: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "sales", "trends", params] as const,
  salesTopProducts: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "sales", "top-products", params] as const,

  purchaseOrders: (userId: string) => ["business", userId, "purchase-orders"] as const,
  purchaseOrderList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "purchase-orders", "list", params] as const,
  purchaseOrderDetail: (userId: string, id: string) =>
    ["business", userId, "purchase-orders", "detail", id] as const,

  reports: (userId: string) => ["business", userId, "reports"] as const,
  reportList: (userId: string, params: Record<string, unknown>) =>
    ["business", userId, "reports", "list", params] as const,
  reportDetail: (userId: string, id: string) =>
    ["business", userId, "reports", "detail", id] as const,
} as const;
