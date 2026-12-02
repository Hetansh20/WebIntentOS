import { z } from "zod";

export const ROLE_CODES = ["ADMIN", "MANAGER", "VIEWER"] as const;
export type RoleCode = (typeof ROLE_CODES)[number];
export const roleCodeSchema = z.enum(ROLE_CODES);

export const PERMISSION_CODES = [
  "products:read",
  "products:update_price",
  "inventory:read",
  "inventory:write",
  "suppliers:read",
  "orders:read",
  "payments:read",
  "purchase_orders:create",
  "sales:read",
  "reports:generate",
  "reports:export",
  "workflows:create",
  "workflows:read_own",
  "workflows:read_all",
  "audit:read_all",
  "users:manage",
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];
export const permissionCodeSchema = z.enum(PERMISSION_CODES);

const PERMISSION_SET = new Set<string>(PERMISSION_CODES);

export function isKnownPermissionCode(code: string): code is PermissionCode {
  return PERMISSION_SET.has(code);
}
