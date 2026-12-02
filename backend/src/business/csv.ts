import crypto from "node:crypto";

export interface CsvColumnDef<TRow> {
  header: string;
  kind: "string" | "number" | "decimal";
  value: (row: TRow) => string | number | null | undefined;
}

const FORMULA_TRIGGER_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);

function hasLeadingFormulaTrigger(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (FORMULA_TRIGGER_CHARS.has(ch)) {
      return true;
    }
    const code = value.charCodeAt(i);
    // Continue scanning across leading whitespace/control chars; stop on first printable char
    if (code > 32) {
      return false;
    }
  }
  return false;
}

/**
 * Neutralizes spreadsheet formula injection in untrusted textual cells without altering
 * typed numeric/decimal columns.
 */
export function sanitizeCsvTextCell(rawValue: string): string {
  const noNulls = rawValue.split("\0").join("");
  if (noNulls.length === 0) {
    return "";
  }
  if (hasLeadingFormulaTrigger(noNulls)) {
    return `'${noNulls}`;
  }
  return noNulls;
}

function escapeCsvCell(value: string): string {
  if (value.includes('"') || value.includes(",") || value.includes("\n") || value.includes("\r")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeToCsv<TRow>(
  columns: ReadonlyArray<CsvColumnDef<TRow>>,
  rows: readonly TRow[],
): string {
  const headerLine = columns.map((col) => escapeCsvCell(sanitizeCsvTextCell(col.header))).join(",");
  const bodyLines = rows.map((row) =>
    columns
      .map((col) => {
        const raw = col.value(row);
        if (raw === null || raw === undefined) {
          return "";
        }
        if (col.kind === "number" || col.kind === "decimal") {
          return escapeCsvCell(String(raw));
        }
        return escapeCsvCell(sanitizeCsvTextCell(String(raw)));
      })
      .join(","),
  );

  return [headerLine, ...bodyLines].join("\r\n") + "\r\n";
}

export function sanitizeDownloadFileName(rawName: string): string {
  const cleaned = rawName
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+/, "");
  const limited = cleaned.slice(0, 96);
  if (!limited) {
    return "intentflow-report.csv";
  }
  return limited.toLowerCase().endsWith(".csv") ? limited : `${limited}.csv`;
}

export function computeSha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}
