import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import { parseEnv } from "../src/config/env.js";
import { seedCatalog } from "./seed/catalog.seed.js";
import { assertSafeSeedEnvironment, getSeedReferenceDate } from "./seed/config.js";
import { seedRbac } from "./seed/rbac.seed.js";
import { seedSales } from "./seed/sales.seed.js";

async function main(): Promise<void> {
  assertSafeSeedEnvironment();
  const env = parseEnv(process.env);
  const referenceDate = getSeedReferenceDate();

  initDatabasePool(env.DATABASE_URL);
  const prisma = getPrismaClient();

  await seedRbac(prisma);
  const { products } = await seedCatalog(prisma);
  await seedSales(prisma, products);

  const [
    roles,
    permissions,
    users,
    categories,
    suppliers,
    productCount,
    inventoryCount,
    customers,
    orders,
    payments,
  ] = await Promise.all([
    prisma.role.count(),
    prisma.permission.count(),
    prisma.user.count(),
    prisma.category.count(),
    prisma.supplier.count(),
    prisma.product.count(),
    prisma.inventory.count(),
    prisma.customer.count(),
    prisma.order.count(),
    prisma.payment.count(),
  ]);

  console.log(
    JSON.stringify(
      {
        seeded: true,
        referenceDate: referenceDate.toISOString(),
        counts: {
          roles,
          permissions,
          users,
          categories,
          suppliers,
          products: productCount,
          inventory: inventoryCount,
          customers,
          orders,
          payments,
        },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
