import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createPrng, paiseToInrString, randomInt } from "./config.js";

export interface SeededProductRef {
  id: string;
  sku: string;
  name: string;
  categorySlug: string;
  supplierCode: string;
  pricePaise: number;
  isPremium: boolean;
  isActive: boolean;
  quantityOnHand: number;
}

const CATEGORIES_DATA = [
  {
    slug: "skincare",
    name: "Skincare",
    description: "Serums, cleansers, moisturizers, and facial treatments",
    isPremium: false,
  },
  {
    slug: "haircare",
    name: "Haircare",
    description: "Shampoos, conditioners, scalp oils, and hair masks",
    isPremium: false,
  },
  {
    slug: "makeup",
    name: "Makeup",
    description: "Foundations, lipsticks, eyeliners, and mineral compacts",
    isPremium: false,
  },
  {
    slug: "fragrance",
    name: "Fragrance",
    description: "Eau de parfum, body mists, and botanical attars",
    isPremium: true,
  },
  {
    slug: "bath-body",
    name: "Bath and Body",
    description: "Body washes, scrubs, lotions, and shea butters",
    isPremium: false,
  },
  {
    slug: "personal-care",
    name: "Personal Care",
    description: "Daily hygiene essentials, deodorants, and hand care",
    isPremium: false,
  },
  {
    slug: "mens-grooming",
    name: "Men's Grooming",
    description: "Beard oils, face washes, and post-shave balms",
    isPremium: false,
  },
  {
    slug: "wellness",
    name: "Wellness",
    description: "Aromatherapy, herbal teas, and nutrition supplements",
    isPremium: false,
  },
  {
    slug: "beauty-accessories",
    name: "Beauty Accessories",
    description: "Brushes, jade rollers, sponges, and travel organizers",
    isPremium: false,
  },
  {
    slug: "gift-sets",
    name: "Gift Sets",
    description: "Curated luxury skincare and fragrance gift hampers",
    isPremium: true,
  },
] as const;

const SUPPLIERS_DATA = [
  { code: "SUP-001", name: "Botanica Labs Pvt Ltd", contactName: "Kavita Rao", leadTimeDays: 3 },
  { code: "SUP-002", name: "Veda Dermaceuticals", contactName: "Siddharth Jain", leadTimeDays: 4 },
  { code: "SUP-003", name: "Sahyadri BioActives", contactName: "Meera Menon", leadTimeDays: 5 },
  {
    code: "SUP-004",
    name: "NaturaPure Formulations",
    contactName: "Vikram Kapoor",
    leadTimeDays: 3,
  },
  { code: "SUP-005", name: "Deccan Essential Oils", contactName: "Ananya Iyer", leadTimeDays: 6 },
  { code: "SUP-006", name: "KayaCraft Wellness Co", contactName: "Raghav Joshi", leadTimeDays: 4 },
  { code: "SUP-007", name: "Aurelia Fragrance House", contactName: "Neha Sinha", leadTimeDays: 7 },
  {
    code: "SUP-008",
    name: "Indus Hair & Scalp Works",
    contactName: "Arjun Malhotra",
    leadTimeDays: 4,
  },
  { code: "SUP-009", name: "Lotus Mineral Pigments", contactName: "Divya Bansal", leadTimeDays: 5 },
  { code: "SUP-010", name: "Malabar Bath & Spa", contactName: "Nikhil Pillai", leadTimeDays: 3 },
  {
    code: "SUP-011",
    name: "UrbanMan Grooming Supply",
    contactName: "Tarun Verma",
    leadTimeDays: 4,
  },
  {
    code: "SUP-012",
    name: "Prana Holistic Extracts",
    contactName: "Pooja Deshmukh",
    leadTimeDays: 6,
  },
  { code: "SUP-013", name: "Artisan Brush & Tools", contactName: "Manish Tiwari", leadTimeDays: 5 },
  {
    code: "SUP-014",
    name: "Saffron Atelier Packaging",
    contactName: "Shruti Kulkarni",
    leadTimeDays: 4,
  },
  {
    code: "SUP-015",
    name: "GlowOrigin Distributors",
    contactName: "Deepak Bhatia",
    leadTimeDays: 2,
  },
] as const;

interface ProductFixtureSpec {
  sku: string;
  name: string;
  description: string;
  categorySlug: string;
  supplierCode: string;
  pricePaise: number;
  isPremium: boolean;
  isActive: boolean;
  quantityOnHand: number;
  reservedQuantity: number;
}

// Explicit deterministic anchor products covering Scenarios 02, 03, 04, and 07
const ANCHOR_PRODUCTS: readonly ProductFixtureSpec[] = [
  // Premium Active Skincare (6 products — Scenario 03 target: +10% price update)
  {
    sku: "SKU-SKN-001",
    name: "Premium Vitamin C Serum",
    description: "20% stabilized L-ascorbic acid brightening facial serum",
    categorySlug: "skincare",
    supplierCode: "SUP-001",
    pricePaise: 149900,
    isPremium: true,
    isActive: true,
    quantityOnHand: 4, // Scenario 02 low-stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-002",
    name: "Hydrating Face Serum",
    description: "Multi-molecular hyaluronic hydration facial serum",
    categorySlug: "skincare",
    supplierCode: "SUP-001",
    pricePaise: 125000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 0, // Scenario 02 zero stock
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-003",
    name: "Night Repair Serum",
    description: "Overnight ceramide and bakuchiol recovery serum",
    categorySlug: "skincare",
    supplierCode: "SUP-002",
    pricePaise: 210000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 7, // Scenario 02 low-stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-004",
    name: "Luxury Retinol Cream",
    description: "Encapsulated retinol anti-aging night cream",
    categorySlug: "skincare",
    supplierCode: "SUP-003",
    pricePaise: 240000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 85,
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-005",
    name: "Peptide Barrier Moisturizer",
    description: "Tri-peptide intensive barrier repair moisturizer",
    categorySlug: "skincare",
    supplierCode: "SUP-003",
    pricePaise: 180000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 64,
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-006",
    name: "Saffron Radiance Elixir",
    description: "Kashmiri saffron and squalane botanical facial oil",
    categorySlug: "skincare",
    supplierCode: "SUP-004",
    pricePaise: 320000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 52,
    reservedQuantity: 0,
  },
  // Inactive Premium Skincare (excluded from active bulk price update!)
  {
    sku: "SKU-SKN-007",
    name: "Gold Collagen Eye Serum",
    description: "Discontinued seasonal peptide eye serum",
    categorySlug: "skincare",
    supplierCode: "SUP-004",
    pricePaise: 160000,
    isPremium: true,
    isActive: false,
    quantityOnHand: 15,
    reservedQuantity: 0,
  },
  // Non-premium Skincare (including ambiguous Vitamin C Serum!)
  {
    sku: "SKU-SKN-008",
    name: "Vitamin C Serum",
    description: "Everyday 10% vitamin C glow serum",
    categorySlug: "skincare",
    supplierCode: "SUP-002",
    pricePaise: 79900,
    isPremium: false,
    isActive: true,
    quantityOnHand: 0, // Scenario 02 zero stock
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-009",
    name: "Gentle Face Cleanser",
    description: "pH-balanced oat and amino acid gel cleanser",
    categorySlug: "skincare",
    supplierCode: "SUP-005",
    pricePaise: 45000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 10, // Exact boundary == 10 (NOT < 10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-SKN-010",
    name: "Daily Mineral Sunscreen SPF 50",
    description: "Broad-spectrum zinc oxide matte sunscreen",
    categorySlug: "skincare",
    supplierCode: "SUP-005",
    pricePaise: 59900,
    isPremium: false,
    isActive: true,
    quantityOnHand: 95,
    reservedQuantity: 2,
  },
  // Scenario 02 low-stock anchors across other categories & suppliers
  {
    sku: "SKU-HAR-001",
    name: "Argan Oil Shampoo",
    description: "Sulfate-free Moroccan argan nourishing shampoo",
    categorySlug: "haircare",
    supplierCode: "SUP-008",
    pricePaise: 65000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 0, // Zero stock
    reservedQuantity: 0,
  },
  {
    sku: "SKU-HAR-002",
    name: "Deep Repair Conditioner",
    description: "Keratin and biotin smoothing hair conditioner",
    categorySlug: "haircare",
    supplierCode: "SUP-008",
    pricePaise: 69900,
    isPremium: false,
    isActive: true,
    quantityOnHand: 5, // Low stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-MKP-001",
    name: "Matte Lipstick",
    description: "Long-wear velvet matte rosewood lipstick",
    categorySlug: "makeup",
    supplierCode: "SUP-009",
    pricePaise: 85000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 2, // Low stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-FRG-001",
    name: "Luxury Eau de Parfum",
    description: "Amber, bergamot, and sandalwood signature fragrance",
    categorySlug: "fragrance",
    supplierCode: "SUP-007",
    pricePaise: 350000,
    isPremium: true,
    isActive: true,
    quantityOnHand: 8, // Low stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-BTH-001",
    name: "Whipped Shea Body Butter",
    description: "Deep-moisture raw shea and cocoa body cream",
    categorySlug: "bath-body",
    supplierCode: "SUP-010",
    pricePaise: 55000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 0, // Zero stock
    reservedQuantity: 0,
  },
  {
    sku: "SKU-MEN-001",
    name: "Cedarwood Beard Serum",
    description: "Cold-pressed jojoba and cedarwood beard conditioning serum",
    categorySlug: "mens-grooming",
    supplierCode: "SUP-011",
    pricePaise: 75000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 6, // Low stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-WLN-001",
    name: "Ashwagandha Night Calming Drops",
    description: "Botanical adaptogen wellness sleep drops",
    categorySlug: "wellness",
    supplierCode: "SUP-012",
    pricePaise: 110000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 9, // Low stock (<10, just below 10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-ACC-001",
    name: "Rose Quartz Facial Roller",
    description: "Dual-ended cooling stone lymphatic facial roller",
    categorySlug: "beauty-accessories",
    supplierCode: "SUP-013",
    pricePaise: 95000,
    isPremium: false,
    isActive: true,
    quantityOnHand: 3, // Low stock (<10)
    reservedQuantity: 0,
  },
  {
    sku: "SKU-GFT-001",
    name: "Royal Glow Spa Gift Set",
    description: "Four-piece luxury skincare and fragrance celebration box",
    categorySlug: "gift-sets",
    supplierCode: "SUP-014",
    pricePaise: 499900,
    isPremium: true,
    isActive: true,
    quantityOnHand: 10, // Exact boundary == 10
    reservedQuantity: 0,
  },
  {
    sku: "SKU-PRS-001",
    name: "Botanical Hand Repair Balm",
    description: "Calendula and ceramide intensive hand cream",
    categorySlug: "personal-care",
    supplierCode: "SUP-015",
    pricePaise: 39900,
    isPremium: false,
    isActive: true,
    quantityOnHand: 10, // Exact boundary == 10
    reservedQuantity: 0,
  },
];

const ADJECTIVES = [
  "Radiant",
  "Botanical",
  "Velvet",
  "Pure",
  "Herbal",
  "Silk",
  "Calming",
  "Revitalizing",
  "Clarifying",
  "Nourishing",
];

const CATEGORY_NOUNS: Record<string, readonly string[]> = {
  skincare: ["Gel Cleanser", "Toning Mist", "Clay Mask", "Sun Fluid", "Night Balm", "Lip Therapy"],
  haircare: [
    "Scalp Tonic",
    "Hair Mask",
    "Curl Cream",
    "Anti-Frizz Mist",
    "Root Booster",
    "Shine Drops",
  ],
  makeup: ["Skin Tint", "Cream Blush", "Kajal Pencil", "Brow Gel", "Setting Spray", "Tinted Gloss"],
  fragrance: [
    "Oud Parfum",
    "Citrus Mist",
    "Floral Attar",
    "Musk Cologne",
    "Vanilla Eau",
    "Jasmine Mist",
  ],
  "bath-body": ["Body Scrub", "Shower Gel", "Bath Salts", "Body Lotion", "Milk Soak", "Foot Cream"],
  "personal-care": [
    "Roll-On Deo",
    "Hand Wash",
    "Micellar Wipes",
    "Lip Scrub",
    "Cuticle Oil",
    "Sanitizing Mist",
  ],
  "mens-grooming": [
    "Charcoal Wash",
    "Shave Cream",
    "Aftershave Gel",
    "Hair Clay",
    "Face Lotion",
    "Beard Wash",
  ],
  wellness: [
    "Chamomile Tea",
    "Sleep Balm",
    "Stress Roll-On",
    "Collagen Mix",
    "Green Elixir",
    "Mint Oil",
  ],
  "beauty-accessories": [
    "Kabuki Brush",
    "Makeup Sponge",
    "Gua Sha Stone",
    "Travel Pouch",
    "Silk Scrunchie",
    "Mirror Compact",
  ],
  "gift-sets": [
    "Glow Hamper",
    "Hair Ritual Box",
    "Bridal Edit",
    "Travel Duo",
    "Spa Trio",
    "Festive Coffret",
  ],
};

export async function seedCatalog(prisma: PrismaClient): Promise<{
  products: SeededProductRef[];
}> {
  const rng = createPrng(20261202 + 101);

  const categoryIds = new Map<string, string>();
  for (const cat of CATEGORIES_DATA) {
    const saved = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: {},
      create: {
        slug: cat.slug,
        name: cat.name,
        description: cat.description,
        isPremium: cat.isPremium,
        isActive: true,
      },
    });
    categoryIds.set(cat.slug, saved.id);
  }

  const supplierIds = new Map<string, string>();
  for (const sup of SUPPLIERS_DATA) {
    const slugDomain = sup.code.toLowerCase();
    const saved = await prisma.supplier.upsert({
      where: { code: sup.code },
      update: {},
      create: {
        code: sup.code,
        name: sup.name,
        contactName: sup.contactName,
        contactEmail: `orders.${slugDomain}@suppliers.example.invalid`,
        contactPhone: `+91-22-5550-${sup.code.slice(-3)}0`,
        leadTimeDays: sup.leadTimeDays,
        isActive: true,
      },
    });
    supplierIds.set(sup.code, saved.id);
  }

  const allSpecs: ProductFixtureSpec[] = [...ANCHOR_PRODUCTS];
  const nonSkincareSlugs = CATEGORIES_DATA.map((c) => c.slug).filter((s) => s !== "skincare");
  const supplierCodes = SUPPLIERS_DATA.map((s) => s.code);

  // Generate remaining 80 products (total = 100). Never mark generated skincare products
  // as premium+active so Scenario 03 has an exact, deterministic 6-product premium skincare set.
  for (let i = 0; i < 80; i += 1) {
    const catSlug = i < 6 ? "skincare" : nonSkincareSlugs[(i - 6) % nonSkincareSlugs.length]!;
    const nouns = CATEGORY_NOUNS[catSlug]!;
    const adj = ADJECTIVES[i % ADJECTIVES.length]!;
    const noun = nouns[Math.floor(i / ADJECTIVES.length) % nouns.length]!;
    const variantNum = String(i + 1).padStart(3, "0");
    const sku = `SKU-GEN-${variantNum}`;
    const name = `${adj} ${noun} ${variantNum}`;
    const supCode = supplierCodes[i % supplierCodes.length]!;

    const isPremium =
      catSlug === "fragrance" || catSlug === "gift-sets" || (catSlug !== "skincare" && i % 5 === 0);
    const isActive = i % 25 !== 24;
    const pricePaise =
      (isPremium ? randomInt(rng, 14, 42) : randomInt(rng, 3, 13)) * 10000 +
      (i % 2 === 0 ? 0 : 9900);

    // Ensure 15 products in 11..49 range and the rest >= 50
    const quantityOnHand = i < 15 ? randomInt(rng, 11, 49) : randomInt(rng, 50, 180);
    const reservedQuantity = quantityOnHand >= 55 && i % 7 === 0 ? randomInt(rng, 1, 3) : 0;

    allSpecs.push({
      sku,
      name,
      description: `${adj} formulation crafted for ${catSlug.replace("-", " ")} care`,
      categorySlug: catSlug,
      supplierCode: supCode,
      pricePaise,
      isPremium,
      isActive,
      quantityOnHand,
      reservedQuantity,
    });
  }

  const seededProducts: SeededProductRef[] = [];
  for (const spec of allSpecs) {
    const categoryId = categoryIds.get(spec.categorySlug);
    const supplierId = supplierIds.get(spec.supplierCode);
    if (!categoryId || !supplierId) {
      throw new Error(`Missing category/supplier for ${spec.sku}`);
    }

    const product = await prisma.product.upsert({
      where: { sku: spec.sku },
      update: {},
      create: {
        sku: spec.sku,
        name: spec.name,
        description: spec.description,
        categoryId,
        defaultSupplierId: supplierId,
        priceInr: paiseToInrString(spec.pricePaise),
        isPremium: spec.isPremium,
        isActive: spec.isActive,
        version: 1,
      },
    });

    await prisma.inventory.upsert({
      where: { productId: product.id },
      update: {},
      create: {
        productId: product.id,
        quantityOnHand: spec.quantityOnHand,
        reservedQuantity: spec.reservedQuantity,
        reorderThreshold: 10,
        targetStockLevel: 50,
        version: 1,
      },
    });

    seededProducts.push({
      id: product.id,
      sku: spec.sku,
      name: spec.name,
      categorySlug: spec.categorySlug,
      supplierCode: spec.supplierCode,
      pricePaise: spec.pricePaise,
      isPremium: spec.isPremium,
      isActive: spec.isActive,
      quantityOnHand: spec.quantityOnHand,
    });
  }

  return { products: seededProducts };
}
