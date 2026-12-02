export function sanitizeRedirectTarget(rawTarget: unknown): string {
  if (typeof rawTarget !== "string") {
    return "/app";
  }
  const trimmed = rawTarget.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/app";
  }
  try {
    const parsed = new URL(trimmed, "https://intentflow.local");
    if (parsed.origin !== "https://intentflow.local") {
      return "/app";
    }
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (normalized === "/login" || normalized.startsWith("/login?") || normalized === "/403") {
      return "/app";
    }
    return normalized;
  } catch {
    return "/app";
  }
}
