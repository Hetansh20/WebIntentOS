import { describe, expect, it } from "vitest";
import { validatePaymentCsvRows } from "../src/modules/benchmarks/benchmark-payment-csv.js";

const expectedRows = [
  { paymentRef: "PAY-1", amountInr: "7000.00", failureCode: "BANK_DECLINED" },
  { paymentRef: "PAY-2", amountInr: "14000.00", failureCode: "BANK_DECLINED" },
];

function csv(rows: string[]): string {
  return [
    "Payment Reference,Order Number,Order Status,Amount INR,Currency,Method,Status,Failure Code,Failure Reason,Transacted At (UTC)",
    ...rows,
  ].join("\r\n");
}

describe("validatePaymentCsvRows", () => {
  it("accepts a row-complete payment CSV that matches the database", () => {
    const text = csv([
      "PAY-1,ORD-1,CANCELLED,7000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
      "PAY-2,ORD-2,CANCELLED,14000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
    ]);

    expect(validatePaymentCsvRows(text, expectedRows)).toEqual([
      { paymentRef: "PAY-1", amountPaise: 700_000, failureCode: "BANK_DECLINED" },
      { paymentRef: "PAY-2", amountPaise: 1_400_000, failureCode: "BANK_DECLINED" },
    ]);
  });

  it("matches each CSV amount and failure code to its database payment identity", () => {
    const text = csv([
      "PAY-1,ORD-1,CANCELLED,14000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
      "PAY-2,ORD-2,CANCELLED,7000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
    ]);

    expect(() => validatePaymentCsvRows(text, expectedRows)).toThrow(/PAY-1/);
  });

  it("rejects a CSV whose header order differs from the report contract", () => {
    const text = csv([
      "PAY-1,ORD-1,CANCELLED,7000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
      "PAY-2,ORD-2,CANCELLED,14000.00,INR,CARD,FAILED,BANK_DECLINED,Declined,2026-12-01T00:00:00.000Z",
    ]).replace("Payment Reference,Order Number", "Order Number,Payment Reference");

    expect(() => validatePaymentCsvRows(text, expectedRows)).toThrow(/header/);
  });
});
