import { parseCsvRecords } from "../../business/csv.js";
import { decimalToPaise } from "../../business/money.js";

const FAILED_PAYMENT_CSV_HEADERS = [
  "Payment Reference",
  "Order Number",
  "Order Status",
  "Amount INR",
  "Currency",
  "Method",
  "Status",
  "Failure Code",
  "Failure Reason",
  "Transacted At (UTC)",
];

export type ExpectedPaymentCsvRow = {
  paymentRef: string;
  amountInr: string;
  failureCode: string | null;
};

export type PaymentCsvEvidenceRow = {
  paymentRef: string;
  amountPaise: number;
  failureCode: string;
};

export function validatePaymentCsvRows(
  csvText: string,
  expectedRows: readonly ExpectedPaymentCsvRow[],
): PaymentCsvEvidenceRow[] {
  const records = parseCsvRecords(csvText);
  const header = records[0] ?? [];
  if (
    header.length !== FAILED_PAYMENT_CSV_HEADERS.length ||
    header.some((column, index) => column !== FAILED_PAYMENT_CSV_HEADERS[index])
  ) {
    throw new Error("Downloaded failed-payments CSV header does not match the report contract.");
  }
  if (records.length - 1 !== expectedRows.length) {
    throw new Error("Downloaded failed-payments CSV row count does not match the database oracle.");
  }

  const expectedByRef = new Map(expectedRows.map((row) => [row.paymentRef, row]));
  if (expectedByRef.size !== expectedRows.length) {
    throw new Error("Database payment oracle contains duplicate payment references.");
  }
  const seenRefs = new Set<string>();
  const evidence: PaymentCsvEvidenceRow[] = [];

  for (const record of records.slice(1)) {
    if (record.length !== FAILED_PAYMENT_CSV_HEADERS.length) {
      throw new Error("Downloaded failed-payments CSV contains an invalid payment row.");
    }
    const paymentRef = record[0];
    const amount = record[3];
    const currency = record[4];
    const status = record[6];
    const failureCode = record[7];
    const expected = paymentRef ? expectedByRef.get(paymentRef) : undefined;
    if (
      !paymentRef ||
      !amount ||
      currency !== "INR" ||
      status !== "FAILED" ||
      failureCode === undefined ||
      !expected ||
      seenRefs.has(paymentRef)
    ) {
      throw new Error("Downloaded failed-payments CSV contains an unexpected or incomplete row.");
    }

    const amountPaise = decimalToPaise(amount);
    if (
      amountPaise !== decimalToPaise(expected.amountInr) ||
      failureCode !== (expected.failureCode ?? "")
    ) {
      throw new Error(
        `Downloaded failed-payments CSV row does not match the database oracle for '${paymentRef}'.`,
      );
    }
    seenRefs.add(paymentRef);
    evidence.push({ paymentRef, amountPaise, failureCode });
  }

  if (seenRefs.size !== expectedByRef.size) {
    throw new Error("Downloaded failed-payments CSV is missing database payment rows.");
  }
  return evidence.sort((a, b) => a.paymentRef.localeCompare(b.paymentRef));
}
