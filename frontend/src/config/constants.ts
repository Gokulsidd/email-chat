export type SearchMode = "hybrid" | "semantic" | "bm25";
export type EmailRankingMode = SearchMode | "recency_bm25";
export type RagSourceType = "email" | "doc";
export type ConnectorSource = "onedrive" | "outlook" | "exchange" | "laserfiche";

const DEFAULT_API_BASE_URL = "/api/backend";

function resolveSafeApiBaseUrl(): string {
  const candidate = process.env.NEXT_PUBLIC_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL;
  // Allow same-origin relative proxy paths (e.g. "/api/backend"), rejecting protocol-relative "//"
  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    return candidate.replace(/\/+$/, "") || DEFAULT_API_BASE_URL;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin + parsed.pathname.replace(/\/+$/, "");
    }
  } catch {
    // Fallback to safe same-origin proxy path if env var is malformed
  }
  return DEFAULT_API_BASE_URL;
}

export const APP_CONFIG = Object.freeze({
  appName: "Vespa AI",
  appSubtitle: "Enterprise Hybrid RAG",
  apiBaseUrl: resolveSafeApiBaseUrl(),
  httpTimeoutMs: 90_000,
  uploadTimeoutMs: 120_000,
});

export const EMPTY_ARRAY: readonly never[] = Object.freeze([]);
export const EMPTY_OBJECT: Readonly<Record<string, never>> = Object.freeze({});
