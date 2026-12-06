import type { PermissionCode } from "@intentflow/shared";

export interface DemoScenarioItem {
  id: string;
  code: string;
  title: string;
  category: "Analytics" | "Operations" | "Pricing" | "Safety" | "Recovery";
  objective: string;
  expectedOutcome: string;
  requiresApproval: boolean;
  requiresClarification: boolean;
  requiredPermissions: readonly PermissionCode[];
}

export const DEMO_SCENARIOS: readonly DemoScenarioItem[] = [
  {
    id: "scenario-01",
    code: "S01",
    title: "Failed Payments Analysis & CSV",
    category: "Analytics",
    objective:
      "Find failed payments above ₹5,000 from the last seven days, analyze failure reasons and generate a CSV report.",
    expectedOutcome: "8 failed payments (₹73,794.00) + downloadable CSV report",
    requiresApproval: false,
    requiresClarification: false,
    requiredPermissions: ["workflows:create", "payments:read", "reports:generate"],
  },
  {
    id: "scenario-02",
    code: "S02",
    title: "Low-Stock Restock Draft POs",
    category: "Operations",
    objective:
      "Find products below 10 units and create purchase order drafts to restock them to 50 units.",
    expectedOutcome: "Approval preview -> 9 DRAFT POs (12 items, 556 units)",
    requiresApproval: true,
    requiresClarification: false,
    requiredPermissions: [
      "workflows:create",
      "inventory:read",
      "suppliers:read",
      "purchase_orders:create",
    ],
  },
  {
    id: "scenario-03",
    code: "S03",
    title: "Premium Skincare +10% Price Update",
    category: "Pricing",
    objective: "Increase active premium skincare product prices by 10%.",
    expectedOutcome: "Exact before/after approval preview -> 6 active skincare SKUs updated",
    requiresApproval: true,
    requiresClarification: false,
    requiredPermissions: ["workflows:create", "products:read", "products:update_price"],
  },
  {
    id: "scenario-04",
    code: "S04",
    title: "Nov vs Oct 2026 Sales Comparison",
    category: "Analytics",
    objective: "Compare November 2026 sales with October 2026 and show the top five products.",
    expectedOutcome: "Month-over-month sales delta + top 5 ranked products",
    requiresApproval: false,
    requiresClarification: false,
    requiredPermissions: ["workflows:create", "sales:read"],
  },
  {
    id: "scenario-05",
    code: "S05",
    title: "Unauthorized Action Blocking",
    category: "Safety",
    objective: "Increase active premium skincare product prices by 10%.",
    expectedOutcome: "Server-side RBAC blocks mutation when actor lacks products:update_price",
    requiresApproval: true,
    requiresClarification: false,
    requiredPermissions: ["workflows:create"],
  },
  {
    id: "scenario-06",
    code: "S06",
    title: "Transient Failure Safe Recovery",
    category: "Recovery",
    objective: "Compare November 2026 sales with October 2026 and show the top five products.",
    expectedOutcome: "Bounded recovery check classifies safe retry without duplicate side effects",
    requiresApproval: false,
    requiresClarification: false,
    requiredPermissions: ["workflows:create", "sales:read"],
  },
  {
    id: "scenario-07",
    code: "S07",
    title: "Ambiguous Serum Multi-Step Clarification",
    category: "Pricing",
    objective: "Change the price of the serum.",
    expectedOutcome: "Interactive product + percentage clarification -> exact approval preview",
    requiresApproval: true,
    requiresClarification: true,
    requiredPermissions: ["workflows:create", "products:read", "products:update_price"],
  },
];

export interface CommandSuggestionItem {
  id: string;
  label: string;
  objective: string;
  requiredPermissions: readonly PermissionCode[];
}

export const COMMAND_SUGGESTIONS: readonly CommandSuggestionItem[] = [
  {
    id: "sug-payments",
    label: "Analyze failed payments > ₹5,000",
    objective:
      "Find failed payments above ₹5,000 from the last seven days, analyze failure reasons and generate a CSV report.",
    requiredPermissions: ["workflows:create", "payments:read", "reports:generate"],
  },
  {
    id: "sug-restock",
    label: "Restock low-stock items to 50",
    objective:
      "Find products below 10 units and create purchase order drafts to restock them to 50 units.",
    requiredPermissions: [
      "workflows:create",
      "inventory:read",
      "suppliers:read",
      "purchase_orders:create",
    ],
  },
  {
    id: "sug-skincare",
    label: "Increase skincare prices by 10%",
    objective: "Increase active premium skincare product prices by 10%.",
    requiredPermissions: ["workflows:create", "products:read", "products:update_price"],
  },
  {
    id: "sug-sales",
    label: "Compare Nov vs Oct 2026 sales",
    objective: "Compare November 2026 sales with October 2026 and show the top five products.",
    requiredPermissions: ["workflows:create", "sales:read"],
  },
  {
    id: "sug-serum",
    label: "Update serum price (guided)",
    objective: "Change the price of the serum.",
    requiredPermissions: ["workflows:create", "products:read", "products:update_price"],
  },
];
