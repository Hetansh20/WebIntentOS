import "dotenv/config";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { seedCatalog } from "./seed/catalog.seed.js";
import { seedRbac } from "./seed/rbac.seed.js";
import { seedSales } from "./seed/sales.seed.js";

async function main() {
  const target = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });
  initDatabasePool(target.url);
  try {
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma);
    const [userCount, productCount] = await Promise.all([
      prisma.user.count({
        where: {
          email: {
            in: ["admin@intentflow.demo", "manager@intentflow.demo", "viewer@intentflow.demo"],
          },
        },
      }),
      prisma.product.count(),
    ]);
    if (userCount === 3 && productCount > 0) {
      return;
    }
    await prisma.auditLog.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
    await prisma.workflow.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.inventory.deleteMany();
    await prisma.product.deleteMany();
    await prisma.supplier.deleteMany();
    await prisma.category.deleteMany();
    await prisma.operationConfirmation.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.rolePermission.deleteMany();
    await prisma.permission.deleteMany();
    await prisma.role.deleteMany();
    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error("Failed to ensure test database seed:", err);
  process.exitCode = 1;
});
