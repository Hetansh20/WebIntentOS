import type { PrismaClient, RoleName } from "../../src/generated/prisma/client.js";

interface PermissionSeed {
  code: string;
  description: string;
}

export const PERMISSIONS_SEED: readonly PermissionSeed[] = [
  { code: "products:read", description: "View products and categories" },
  { code: "products:update_price", description: "Update product prices (bulk or individual)" },
  { code: "inventory:read", description: "View inventory quantities and reorder thresholds" },
  { code: "inventory:write", description: "Modify inventory quantities and thresholds" },
  { code: "suppliers:read", description: "View supplier directory and lead times" },
  { code: "orders:read", description: "View customer orders and line items" },
  { code: "payments:read", description: "View payment transactions and failure details" },
  { code: "purchase_orders:create", description: "Create local draft purchase orders" },
  { code: "sales:read", description: "View aggregate sales analytics and product rankings" },
  { code: "reports:generate", description: "Generate reports over permitted business modules" },
  { code: "reports:export", description: "Download owned and permitted CSV reports" },
  { code: "workflows:create", description: "Submit intents, clarify, approve/reject, cancel" },
  { code: "workflows:read_own", description: "View own workflow executions and events" },
  { code: "workflows:read_all", description: "View all users' workflow executions" },
  { code: "audit:read_all", description: "View global audit log entries" },
  { code: "users:manage", description: "Manage user accounts and role assignments" },
];

export const ROLE_DEFINITIONS: ReadonlyArray<{
  name: RoleName;
  description: string;
  permissions: readonly string[];
}> = [
  {
    name: "ADMIN",
    description:
      "Full administrative access across business modules, pricing, workflows, and audits",
    permissions: PERMISSIONS_SEED.map((p) => p.code),
  },
  {
    name: "MANAGER",
    description:
      "Operations manager with inventory, order, payment, purchase order, and own-workflow access",
    permissions: [
      "products:read",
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
    ],
  },
  {
    name: "VIEWER",
    description: "Read-only analyst restricted from price mutations, POs, and payment details",
    permissions: [
      "products:read",
      "inventory:read",
      "orders:read",
      "sales:read",
      "reports:generate",
      "reports:export",
      "workflows:create",
      "workflows:read_own",
    ],
  },
];

export const SYNTHETIC_USERS: ReadonlyArray<{
  name: string;
  email: string;
  roleName: RoleName;
}> = [
  {
    name: "Aarav Mehta (Demo Admin)",
    email: "admin@intentflow.demo",
    roleName: "ADMIN",
  },
  {
    name: "Priya Nair (Demo Manager)",
    email: "manager@intentflow.demo",
    roleName: "MANAGER",
  },
  {
    name: "Rohan Kulkarni (Demo Viewer)",
    email: "viewer@intentflow.demo",
    roleName: "VIEWER",
  },
];

export async function seedRbac(prisma: PrismaClient): Promise<{
  roleIds: Record<RoleName, string>;
}> {
  const permissionIds = new Map<string, string>();
  for (const perm of PERMISSIONS_SEED) {
    const saved = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { description: perm.description },
      create: { code: perm.code, description: perm.description },
    });
    permissionIds.set(perm.code, saved.id);
  }

  const roleIds = {} as Record<RoleName, string>;
  for (const roleDef of ROLE_DEFINITIONS) {
    const savedRole = await prisma.role.upsert({
      where: { name: roleDef.name },
      update: { description: roleDef.description },
      create: { name: roleDef.name, description: roleDef.description },
    });
    roleIds[roleDef.name] = savedRole.id;

    for (const code of roleDef.permissions) {
      const permId = permissionIds.get(code);
      if (!permId) {
        throw new Error(`Missing permission ID for code: ${code}`);
      }
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: savedRole.id,
            permissionId: permId,
          },
        },
        update: {},
        create: {
          roleId: savedRole.id,
          permissionId: permId,
        },
      });
    }
  }

  for (const u of SYNTHETIC_USERS) {
    // Keep passwordHash null in Phase 02 so accounts are non-authenticatable until Phase 03
    await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: {
        name: u.name,
        email: u.email,
        passwordHash: null,
        roleId: roleIds[u.roleName],
        isActive: true,
      },
    });
  }

  return { roleIds };
}
