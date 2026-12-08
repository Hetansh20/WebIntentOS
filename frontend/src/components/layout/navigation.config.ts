import {
  Activity,
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  Bot,
  Gauge,
  History,
  Package,
  ShoppingCart,
  ScrollText,
  Truck,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import type { PermissionCode } from "@intentflow/shared";

export interface AppNavItem {
  id: string;
  to: string;
  label: string;
  shortDesc: string;
  group: "Workspace" | "Catalogue" | "Operations" | "Analytics" | "System";
  icon: LucideIcon;
  requiredPermissions: readonly PermissionCode[];
  keywords: readonly string[];
}

export const APP_NAV_ITEMS: readonly AppNavItem[] = [
  {
    id: "intent",
    to: "/app/intent",
    label: "AI Workspace",
    shortDesc: "Natural-language objectives, workflow execution, approvals and verification",
    group: "Workspace",
    icon: Bot,
    requiredPermissions: ["workflows:create"],
    keywords: ["intent", "objective", "plan", "workflow", "graph", "ai"],
  },
  {
    id: "overview",
    to: "/app/overview",
    label: "Overview",
    shortDesc: "Operational metrics, sales performance, and items needing attention",
    group: "Workspace",
    icon: LayoutDashboard,
    requiredPermissions: ["products:read"],
    keywords: ["dashboard", "home", "kpi", "overview"],
  },
  {
    id: "workflows",
    to: "/app/workflows",
    label: "Activity",
    shortDesc: "Workflow execution history, approvals, and verification records",
    group: "Workspace",
    icon: History,
    requiredPermissions: ["workflows:read_own"],
    keywords: ["history", "workflow", "timeline", "verification", "activity"],
  },
  {
    id: "benchmarks",
    to: "/app/benchmarks",
    label: "Benchmark Lab",
    shortDesc: "Measured Manual-UI vs IntentFlow latency and interaction benchmarks",
    group: "System",
    icon: Gauge,
    requiredPermissions: ["workflows:read_own"],
    keywords: ["benchmark", "performance", "speedup", "metrics", "comparison"],
  },
  {
    id: "audit",
    to: "/app/audit",
    label: "Audit Logs",
    shortDesc: "Administrator-only append-only lifecycle audit trail",
    group: "System",
    icon: ScrollText,
    requiredPermissions: ["audit:read_all"],
    keywords: ["audit", "events", "security", "timeline"],
  },
  {
    id: "products",
    to: "/app/products",
    label: "Products & Pricing",
    shortDesc: "Catalogue search, comparison, and confirmed price updates",
    group: "Catalogue",
    icon: Package,
    requiredPermissions: ["products:read"],
    keywords: ["catalog", "sku", "compare", "price", "categories"],
  },
  {
    id: "inventory",
    to: "/app/inventory",
    label: "Inventory",
    shortDesc: "Available stock levels, low-stock alerts, and replenishment",
    group: "Catalogue",
    icon: Boxes,
    requiredPermissions: ["inventory:read"],
    keywords: ["stock", "reorder", "replenishment", "low stock", "warehouse"],
  },
  {
    id: "suppliers",
    to: "/app/suppliers",
    label: "Suppliers",
    shortDesc: "Supplier directory, lead times, and active product counts",
    group: "Catalogue",
    icon: Truck,
    requiredPermissions: ["suppliers:read"],
    keywords: ["vendors", "supply chain", "lead time"],
  },
  {
    id: "orders",
    to: "/app/orders",
    label: "Orders",
    shortDesc: "Customer order history and historical line-item pricing",
    group: "Operations",
    icon: ShoppingCart,
    requiredPermissions: ["orders:read"],
    keywords: ["orders", "fulfillment", "line items"],
  },
  {
    id: "payments",
    to: "/app/payments",
    label: "Payments",
    shortDesc: "Transactions and failed-payment investigation tools",
    group: "Operations",
    icon: CreditCard,
    requiredPermissions: ["payments:read"],
    keywords: ["transactions", "failed payments", "upi", "card", "investigation"],
  },
  {
    id: "purchase-orders",
    to: "/app/purchase-orders",
    label: "Purchase Orders",
    shortDesc: "Supplier-grouped draft PO previews and confirmations",
    group: "Operations",
    icon: ClipboardList,
    requiredPermissions: ["purchase_orders:create", "suppliers:read"],
    keywords: ["po", "drafts", "procurement", "restock"],
  },
  {
    id: "sales",
    to: "/app/sales",
    label: "Sales Analytics",
    shortDesc: "Revenue trends, top products, and period comparisons",
    group: "Analytics",
    icon: BarChart3,
    requiredPermissions: ["sales:read"],
    keywords: ["revenue", "trends", "comparison", "october", "november", "analytics"],
  },
  {
    id: "reports",
    to: "/app/reports",
    label: "Reports & Exports",
    shortDesc: "Generate and download sanitized CSV operational reports",
    group: "Analytics",
    icon: FileSpreadsheet,
    requiredPermissions: ["reports:generate"],
    keywords: ["csv", "export", "downloads", "reports"],
  },
  {
    id: "system",
    to: "/app/system",
    label: "System Diagnostics",
    shortDesc: "Live backend API health and PostgreSQL readiness checks",
    group: "System",
    icon: Activity,
    requiredPermissions: ["products:read"],
    keywords: ["health", "ready", "database", "status", "diagnostics"],
  },
  {
    id: "account",
    to: "/app/account",
    label: "Account & Session",
    shortDesc: "Authenticated profile, active permissions, and session controls",
    group: "System",
    icon: UserCog,
    requiredPermissions: [],
    keywords: ["profile", "role", "permissions", "session", "logout"],
  },
];

export const NAV_GROUPS: ReadonlyArray<AppNavItem["group"]> = [
  "Workspace",
  "Catalogue",
  "Operations",
  "Analytics",
  "System",
];

export const SEGMENT_LABELS: Record<string, string> = {
  app: "Workspace",
  intent: "AI Workspace",
  workflows: "Activity",
  audit: "Audit Logs",
  overview: "Overview",
  products: "Products & Pricing",
  inventory: "Inventory",
  suppliers: "Suppliers",
  orders: "Orders",
  payments: "Payments",
  "purchase-orders": "Purchase Orders",
  sales: "Sales Analytics",
  reports: "Reports & Exports",
  system: "System Diagnostics",
  account: "Account & Session",
};

export const ROUTE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getPageTitleForPath(pathname: string): string {
  const exact = APP_NAV_ITEMS.find((item) => item.to === pathname);
  if (exact) {
    return `${exact.label} — IntentFlow`;
  }
  const parts = pathname.split("/").filter(Boolean);
  const section = parts[1];
  if (section && SEGMENT_LABELS[section]) {
    if (parts[2] && ROUTE_UUID_RE.test(parts[2])) {
      return `${SEGMENT_LABELS[section]} Details — IntentFlow`;
    }
    return `${SEGMENT_LABELS[section]} — IntentFlow`;
  }
  return "IntentFlow — Enterprise Operations";
}
