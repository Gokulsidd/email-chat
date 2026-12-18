const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;
const SENSITIVE_KEY_RE = /(password|secret|token|authorization|apikey|api_key|cookie|credential)/i;
const BEARER_OR_JWT_RE = /(Bearer\s+[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g;

export function isSafeObjectKey(key: string): boolean {
  return !UNSAFE_OBJECT_KEYS.has(key);
}

/** Encodes a single dynamic URL path segment and blocks traversal or control chars. */
export function encodeSafePathSegment(segment: string): string {
  const cleaned = segment.replace(CONTROL_CHARS_RE, "").trim();
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.includes("/") || cleaned.includes("\\")) {
    throw new Error("Invalid path segment.");
  }
  return encodeURIComponent(cleaned);
}

/** Validates external href URLs to http/https only (blocks javascript:, data:, etc.). */
export function safeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Neutralizes spreadsheet CSV formula injection on exported cells. */
export function sanitizeCsvCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

/** Recursively redacts tokens, passwords, and sensitive keys before logging. */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[Truncated]";
  if (typeof value === "string") {
    return value.replace(BEARER_OR_JWT_RE, "***REDACTED***");
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message.replace(BEARER_OR_JWT_RE, "***REDACTED***"),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!isSafeObjectKey(k)) continue;
      output[k] = SENSITIVE_KEY_RE.test(k)
        ? "***REDACTED***"
        : redactSensitiveData(v, depth + 1);
    }
    return output;
  }
  return value;
}

/** Safe clipboard copy with textarea fallback for non-HTTPS local environments. */
export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand fallback
  }

  try {
    if (typeof document === "undefined") return false;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
