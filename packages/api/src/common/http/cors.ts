export function parseAllowedOrigins(raw: string | undefined): string[] {
  return (raw ?? "*")
    .split(",")
    .map((origin) => origin.trim())
    .map(normalizeAllowedOrigin)
    .filter(Boolean);
}

export function resolveCorsOrigin(allowedOrigins: string[]) {
  return (origin: string) => {
    if (allowedOrigins.includes("*")) return origin || "*";
    if (!origin) return "";
    return allowedOrigins.includes(origin) ? origin : "";
  };
}

function normalizeAllowedOrigin(origin: string): string {
  if (origin === "*") return origin;
  try {
    return new URL(origin).origin;
  } catch {
    return origin;
  }
}
