const DENIED_KEYS = new Set([
  "password",
  "passwordHash",
  "jwt",
  "token",
  "csrf",
  "apiKey",
  "geminiApiKey",
  "databaseUrl",
  "cookie",
  "authorization",
  "transactionHandle",
  "privilegedCapability",
]);

function isDeniedKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return (
    DENIED_KEYS.has(key) ||
    normalized.includes("password") ||
    normalized.includes("secret") ||
    normalized.includes("csrf") ||
    normalized.includes("apikey") ||
    normalized === "jwt"
  );
}

export function redactAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (Array.isArray(value))
    return value.slice(0, 100).map((item) => redactAuditValue(item, depth + 1));
  if (value && typeof value === "object") {
    const redacted: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>).slice(0, 200)) {
      redacted[key] = isDeniedKey(key) ? "[REDACTED]" : redactAuditValue(child, depth + 1);
    }
    return redacted;
  }
  if (typeof value === "string" && value.length > 4000) return `${value.slice(0, 4000)}[TRUNCATED]`;
  return value;
}
