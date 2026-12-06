export const BENCHMARK_FIXTURE_IDENTITY = "intentflow-canonical-v1";
export const BENCHMARK_REFERENCE_CLOCK_ISO = "2026-12-02T12:00:00.000Z";

export const EXPECTED_FAILED_PAYMENT_ROWS = [
  { paymentRef: "PAY-2026-0391", amountPaise: 700_000, failureCode: "BANK_DECLINED" },
  { paymentRef: "PAY-2026-0392", amountPaise: 999_800, failureCode: "INSUFFICIENT_FUNDS" },
  { paymentRef: "PAY-2026-0393", amountPaise: 640_000, failureCode: "GATEWAY_TIMEOUT" },
  { paymentRef: "PAY-2026-0394", amountPaise: 720_000, failureCode: "AUTHENTICATION_FAILED" },
  { paymentRef: "PAY-2026-0395", amountPaise: 630_000, failureCode: "NETWORK_ERROR" },
  { paymentRef: "PAY-2026-0396", amountPaise: 1_400_000, failureCode: "BANK_DECLINED" },
  { paymentRef: "PAY-2026-0397", amountPaise: 1_499_700, failureCode: "INSUFFICIENT_FUNDS" },
  { paymentRef: "PAY-2026-0398", amountPaise: 789_900, failureCode: "GATEWAY_TIMEOUT" },
] as const;

export const EXPECTED_FAILED_PAYMENT_REFS = EXPECTED_FAILED_PAYMENT_ROWS.map(
  (row) => row.paymentRef,
);
export const EXPECTED_FAILED_PAYMENT_TOTAL_PAISE = EXPECTED_FAILED_PAYMENT_ROWS.reduce(
  (total, row) => total + row.amountPaise,
  0,
);
export const EXPECTED_FAILED_PAYMENT_BREAKDOWN = [
  { failureCode: "AUTHENTICATION_FAILED", count: 1, totalAmountPaise: 720_000 },
  { failureCode: "BANK_DECLINED", count: 2, totalAmountPaise: 2_100_000 },
  { failureCode: "GATEWAY_TIMEOUT", count: 2, totalAmountPaise: 1_429_900 },
  { failureCode: "INSUFFICIENT_FUNDS", count: 2, totalAmountPaise: 2_499_500 },
  { failureCode: "NETWORK_ERROR", count: 1, totalAmountPaise: 630_000 },
] as const;
