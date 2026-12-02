import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from "../../src/generated/prisma/client.js";
import type { SeededProductRef } from "./catalog.seed.js";
import {
  createPrng,
  getSeedReferenceDate,
  istToUtcDate,
  paiseToInrString,
  pickOne,
  randomInt,
} from "./config.js";

const FIRST_NAMES = [
  "Aarav",
  "Ananya",
  "Rohan",
  "Diya",
  "Vihaan",
  "Isha",
  "Aditya",
  "Kavya",
  "Kabir",
  "Meera",
  "Arjun",
  "Sanya",
  "Dev",
  "Niharika",
  "Karan",
  "Riya",
  "Pranav",
  "Tanvi",
  "Nikhil",
  "Pooja",
];
const LAST_NAMES = [
  "Sharma",
  "Patel",
  "Nair",
  "Iyer",
  "Mehta",
  "Kulkarni",
  "Joshi",
  "Verma",
  "Bansal",
  "Rao",
];
const CITIES = [
  "Mumbai",
  "Bengaluru",
  "New Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
  "Ahmedabad",
  "Kolkata",
  "Jaipur",
  "Kochi",
];
const SEGMENTS = ["RETAIL", "VIP", "WHOLESALE"] as const;
const PAYMENT_METHODS: readonly PaymentMethod[] = ["UPI", "CARD", "NETBANKING", "WALLET"];

export const FAILURE_REASONS: ReadonlyArray<{ code: string; reason: string }> = [
  { code: "BANK_DECLINED", reason: "Issuing bank declined transaction" },
  { code: "INSUFFICIENT_FUNDS", reason: "Insufficient account balance" },
  { code: "GATEWAY_TIMEOUT", reason: "Upstream payment gateway timed out" },
  { code: "AUTHENTICATION_FAILED", reason: "3DS / OTP authentication failed" },
  { code: "NETWORK_ERROR", reason: "Transient payment network error" },
];

interface OrderLineSpec {
  product: SeededProductRef;
  quantity: number;
}

async function upsertOrderWithPayment(
  prisma: PrismaClient,
  spec: {
    orderNumber: string;
    paymentRef: string;
    customerId: string;
    orderStatus: OrderStatus;
    placedAt: Date;
    lines: readonly OrderLineSpec[];
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    failureCode: string | null;
    failureReason: string | null;
    transactedAt: Date;
  },
): Promise<void> {
  const existing = await prisma.order.findUnique({
    where: { orderNumber: spec.orderNumber },
    select: { id: true },
  });
  if (existing) {
    return;
  }

  let subtotalPaise = 0;
  const itemRows = spec.lines.map((line) => {
    const lineTotalPaise = line.product.pricePaise * line.quantity;
    subtotalPaise += lineTotalPaise;
    return {
      productId: line.product.id,
      quantity: line.quantity,
      unitPriceInr: paiseToInrString(line.product.pricePaise),
      discountInr: "0.00",
      lineTotalInr: paiseToInrString(lineTotalPaise),
    };
  });

  const totalPaise = subtotalPaise;
  const subtotalStr = paiseToInrString(subtotalPaise);
  const totalStr = paiseToInrString(totalPaise);

  await prisma.order.create({
    data: {
      orderNumber: spec.orderNumber,
      customerId: spec.customerId,
      status: spec.orderStatus,
      subtotalInr: subtotalStr,
      discountInr: "0.00",
      taxInr: "0.00",
      totalInr: totalStr,
      currency: "INR",
      placedAt: spec.placedAt,
      items: {
        create: itemRows,
      },
      payments: {
        create: {
          paymentRef: spec.paymentRef,
          amountInr: totalStr,
          currency: "INR",
          method: spec.paymentMethod,
          status: spec.paymentStatus,
          failureCode: spec.failureCode,
          failureReason: spec.failureReason,
          transactedAt: spec.transactedAt,
        },
      },
    },
  });
}

export async function seedSales(
  prisma: PrismaClient,
  products: readonly SeededProductRef[],
): Promise<void> {
  const rng = createPrng(20261202 + 202);
  const refDate = getSeedReferenceDate();

  // 1. Seed 200 fictional customers
  const customerIds: string[] = [];
  for (let i = 1; i <= 200; i += 1) {
    const code = `CUST-${String(i).padStart(4, "0")}`;
    const first = FIRST_NAMES[(i - 1) % FIRST_NAMES.length]!;
    const last = LAST_NAMES[Math.floor((i - 1) / FIRST_NAMES.length) % LAST_NAMES.length]!;
    const city = CITIES[(i - 1) % CITIES.length]!;
    const segment = SEGMENTS[i % 10 === 0 ? 1 : i % 15 === 0 ? 2 : 0]!;
    const email = `customer.${String(i).padStart(4, "0")}@customers.example.invalid`;

    const saved = await prisma.customer.upsert({
      where: { code },
      update: {},
      create: {
        code,
        fullName: `${first} ${last}`,
        email,
        city,
        segment,
      },
    });
    customerIds.push(saved.id);
  }

  const bySku = new Map(products.map((p) => [p.sku, p]));
  const luxuryParfum = bySku.get("SKU-FRG-001")!; // ₹3,500.00
  const royalGiftSet = bySku.get("SKU-GFT-001")!; // ₹4,999.00
  const saffronElixir = bySku.get("SKU-SKN-006")!; // ₹3,200.00
  const retinolCream = bySku.get("SKU-SKN-004")!; // ₹2,400.00
  const nightSerum = bySku.get("SKU-SKN-003")!; // ₹2,100.00
  const vitCSerum = bySku.get("SKU-SKN-001")!; // ₹1,499.00
  const hydratingSerum = bySku.get("SKU-SKN-002")!; // ₹1,250.00 (4 units = ₹5,000.00 exact!)
  const mineralSunscreen = bySku.get("SKU-SKN-010")!; // ₹599.00
  const cleanser = bySku.get("SKU-SKN-009")!; // ₹450.00

  let seq = 0;
  const nextIds = () => {
    seq += 1;
    const n = String(seq).padStart(4, "0");
    return { orderNumber: `ORD-2026-${n}`, paymentRef: `PAY-2026-${n}` };
  };

  // 2. October 2026 Anchor Orders (180 orders in IST: 2026-10-01 .. 2026-10-31)
  for (let i = 0; i < 180; i += 1) {
    const ids = nextIds();
    const day = (i % 31) + 1;
    const placedAt = istToUtcDate(2026, 10, day, 10 + (i % 10), (i * 7) % 60, 0);
    const customerId = customerIds[i % customerIds.length]!;
    const method = PAYMENT_METHODS[i % PAYMENT_METHODS.length]!;

    // Use moderate quantities in October so November clearly surpasses October revenue
    const prod = i < 40 ? vitCSerum : i < 75 ? nightSerum : products[20 + (i % 60)]!;
    const qty = i < 75 ? 1 : randomInt(rng, 1, 2);

    let orderStatus: OrderStatus = "FULFILLED";
    let paymentStatus: PaymentStatus = "SUCCEEDED";
    let failureCode: string | null = null;
    let failureReason: string | null = null;

    if (i >= 155 && i < 165) {
      orderStatus = "CANCELLED";
      paymentStatus = "FAILED";
      const fail = FAILURE_REASONS[i % FAILURE_REASONS.length]!;
      failureCode = fail.code;
      failureReason = fail.reason;
    } else if (i >= 165 && i < 175) {
      orderStatus = "REFUNDED";
      paymentStatus = "REFUNDED";
    } else if (i >= 175) {
      orderStatus = "PENDING";
      paymentStatus = "PENDING";
    }

    await upsertOrderWithPayment(prisma, {
      ...ids,
      customerId,
      orderStatus,
      placedAt,
      lines: [{ product: prod, quantity: qty }],
      paymentMethod: method,
      paymentStatus,
      failureCode,
      failureReason,
      transactedAt: new Date(placedAt.getTime() + 45_000),
    });
  }

  // 3. November 2026 Anchor Orders (210 orders in IST: 2026-11-01 .. 2026-11-30)
  // Top-5 products in November (by net revenue) clearly weighted:
  // #1 Luxury Eau de Parfum, #2 Royal Glow Spa Gift Set, #3 Saffron Radiance Elixir,
  // #4 Luxury Retinol Cream, #5 Night Repair Serum
  for (let i = 0; i < 210; i += 1) {
    const ids = nextIds();
    const day = (i % 24) + 1; // Nov 1..24 so these are cleanly outside the Dec 2 last-7-days window
    const placedAt = istToUtcDate(2026, 11, day, 11 + (i % 9), (i * 11) % 60, 0);
    const customerId = customerIds[(i + 50) % customerIds.length]!;
    const method = PAYMENT_METHODS[i % PAYMENT_METHODS.length]!;

    let lines: OrderLineSpec[];
    if (i < 25) {
      lines = [{ product: luxuryParfum, quantity: 3 }];
    } else if (i < 48) {
      lines = [{ product: royalGiftSet, quantity: 2 }];
    } else if (i < 70) {
      lines = [{ product: saffronElixir, quantity: 2 }];
    } else if (i < 95) {
      lines = [{ product: retinolCream, quantity: 2 }];
    } else if (i < 118) {
      lines = [{ product: nightSerum, quantity: 2 }];
    } else {
      lines = [{ product: products[20 + (i % 70)]!, quantity: randomInt(rng, 1, 2) }];
    }

    let orderStatus: OrderStatus = i % 3 === 0 ? "CONFIRMED" : "FULFILLED";
    let paymentStatus: PaymentStatus = "SUCCEEDED";
    let failureCode: string | null = null;
    let failureReason: string | null = null;

    if (i >= 185 && i < 195) {
      orderStatus = "CANCELLED";
      paymentStatus = "FAILED";
      const fail = FAILURE_REASONS[i % FAILURE_REASONS.length]!;
      failureCode = fail.code;
      failureReason = fail.reason;
      // Ensure several outside-7-day FAILED payments are > ₹5,000 (Scenario 01 date boundary)
      if (i < 190) {
        lines = [{ product: luxuryParfum, quantity: 2 }]; // ₹7,000.00
      }
    } else if (i >= 195 && i < 205) {
      orderStatus = "REFUNDED";
      paymentStatus = "REFUNDED";
    } else if (i >= 205) {
      orderStatus = "PENDING";
      paymentStatus = "PENDING";
    }

    await upsertOrderWithPayment(prisma, {
      ...ids,
      customerId,
      orderStatus,
      placedAt,
      lines,
      paymentMethod: method,
      paymentStatus,
      failureCode,
      failureReason,
      transactedAt: new Date(placedAt.getTime() + 60_000),
    });
  }

  // 4. Last 7 Days Window (110 orders relative to refDate, e.g., Nov 26 .. Dec 2 IST)
  // Includes exact Scenario 01 boundary fixtures:
  // - 8 FAILED > ₹5,000 inside last 7 days
  // - 2 FAILED == ₹5,000.00 exact boundary inside last 7 days (excluded by > 5000)
  // - 6 FAILED < ₹5,000 inside last 7 days (excluded by > 5000)
  // - 25 SUCCEEDED > ₹5,000 inside last 7 days (excluded by status = FAILED)
  // - 69 mixed SUCCEEDED / PENDING orders
  const recentFailedAbove5000: ReadonlyArray<{
    daysAgo: number;
    lines: OrderLineSpec[];
    failIdx: number;
    methodIdx: number;
  }> = [
    { daysAgo: 1, lines: [{ product: luxuryParfum, quantity: 2 }], failIdx: 0, methodIdx: 1 }, // ₹7,000.00
    { daysAgo: 2, lines: [{ product: royalGiftSet, quantity: 2 }], failIdx: 1, methodIdx: 0 }, // ₹9,998.00
    { daysAgo: 2, lines: [{ product: saffronElixir, quantity: 2 }], failIdx: 2, methodIdx: 2 }, // ₹6,400.00
    { daysAgo: 3, lines: [{ product: retinolCream, quantity: 3 }], failIdx: 3, methodIdx: 1 }, // ₹7,200.00
    { daysAgo: 4, lines: [{ product: nightSerum, quantity: 3 }], failIdx: 4, methodIdx: 0 }, // ₹6,300.00
    { daysAgo: 5, lines: [{ product: luxuryParfum, quantity: 4 }], failIdx: 0, methodIdx: 2 }, // ₹14,000.00
    { daysAgo: 6, lines: [{ product: royalGiftSet, quantity: 3 }], failIdx: 1, methodIdx: 1 }, // ₹14,997.00
    {
      daysAgo: 6,
      lines: [
        { product: saffronElixir, quantity: 2 },
        { product: vitCSerum, quantity: 1 },
      ],
      failIdx: 2,
      methodIdx: 3,
    }, // ₹7,899.00
  ];

  for (let i = 0; i < 110; i += 1) {
    const ids = nextIds();
    const customerId = customerIds[(i + 120) % customerIds.length]!;
    let daysAgo = (i % 6) + 1;
    let orderStatus: OrderStatus = "FULFILLED";
    let paymentStatus: PaymentStatus = "SUCCEEDED";
    let failureCode: string | null = null;
    let failureReason: string | null = null;
    let method: PaymentMethod = PAYMENT_METHODS[i % PAYMENT_METHODS.length]!;
    let lines: OrderLineSpec[];

    if (i < 8) {
      const f = recentFailedAbove5000[i]!;
      daysAgo = f.daysAgo;
      lines = f.lines;
      orderStatus = "CANCELLED";
      paymentStatus = "FAILED";
      const reason = FAILURE_REASONS[f.failIdx]!;
      failureCode = reason.code;
      failureReason = reason.reason;
      method = PAYMENT_METHODS[f.methodIdx]!;
    } else if (i < 10) {
      // Exact ₹5,000.00 boundary (4 * ₹1,250.00 = ₹5,000.00)
      daysAgo = i === 8 ? 2 : 5;
      lines = [{ product: hydratingSerum, quantity: 4 }];
      orderStatus = "CANCELLED";
      paymentStatus = "FAILED";
      const reason = FAILURE_REASONS[i % FAILURE_REASONS.length]!;
      failureCode = reason.code;
      failureReason = reason.reason;
    } else if (i < 16) {
      // Failed below ₹5,000
      daysAgo = (i % 6) + 1;
      lines = [{ product: i % 2 === 0 ? vitCSerum : mineralSunscreen, quantity: 2 }];
      orderStatus = "CANCELLED";
      paymentStatus = "FAILED";
      const reason = FAILURE_REASONS[i % FAILURE_REASONS.length]!;
      failureCode = reason.code;
      failureReason = reason.reason;
    } else if (i < 41) {
      // 25 SUCCEEDED payments above ₹5,000 in last 7 days
      lines = [{ product: i % 2 === 0 ? luxuryParfum : saffronElixir, quantity: 2 }];
    } else if (i >= 100) {
      // 10 recent PENDING orders
      orderStatus = "PENDING";
      paymentStatus = "PENDING";
      lines = [{ product: cleanser, quantity: 2 }];
    } else {
      lines = [{ product: pickOne(rng, products), quantity: randomInt(rng, 1, 2) }];
    }

    const placedAt = new Date(
      refDate.getTime() - daysAgo * 24 * 60 * 60 * 1000 + (i % 5) * 3_600_000,
    );

    await upsertOrderWithPayment(prisma, {
      ...ids,
      customerId,
      orderStatus,
      placedAt,
      lines,
      paymentMethod: method,
      paymentStatus,
      failureCode,
      failureReason,
      transactedAt: new Date(placedAt.getTime() + 30_000),
    });
  }
}
