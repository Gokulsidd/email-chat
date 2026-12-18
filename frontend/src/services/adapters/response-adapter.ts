import axios from "axios";

export interface NormalizedApiError {
  readonly name: "NormalizedApiError";
  readonly message: string;
  readonly status?: number;
  readonly code?: string;
  readonly requestId?: string;
  readonly fieldErrors: Readonly<Record<string, string[]>>;
}

function parseFieldErrors(data: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!data || typeof data !== "object") return result;

  const obj = data as Record<string, unknown>;
  // FastAPI 422 validation shape: { detail: [{ loc: ["body", "field"], msg: "..." }] }
  if (Array.isArray(obj.detail)) {
    for (const item of obj.detail) {
      if (item && typeof item === "object") {
        const entry = item as { loc?: unknown[]; msg?: unknown };
        const field = Array.isArray(entry.loc)
          ? String(entry.loc[entry.loc.length - 1] ?? "general")
          : "general";
        const msg = typeof entry.msg === "string" ? entry.msg : "Invalid value";
        result[field] = [...(result[field] ?? []), msg];
      }
    }
  }
  return result;
}

export function normalizeApiError(error: unknown): NormalizedApiError {
  if (
    error &&
    typeof error === "object" &&
    (error as { name?: string }).name === "NormalizedApiError"
  ) {
    return error as NormalizedApiError;
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      name: "NormalizedApiError",
      message: "You appear to be offline. Check your network connection and try again.",
      code: "OFFLINE",
      fieldErrors: Object.freeze({}),
    };
  }

  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data = error.response?.data as Record<string, unknown> | undefined;
    const requestId = error.response?.headers?.["x-request-id"] as string | undefined;
    const fieldErrors = parseFieldErrors(data);

    if (error.code === "ECONNABORTED") {
      return {
        name: "NormalizedApiError",
        message: "The backend took too long to respond. Please retry or narrow your query.",
        status,
        code: "TIMEOUT",
        requestId,
        fieldErrors: Object.freeze(fieldErrors),
      };
    }

    if (error.code === "ERR_NETWORK" || !error.response) {
      return {
        name: "NormalizedApiError",
        message: "Cannot reach the FastAPI backend (http://localhost:8000). Confirm Docker containers are running.",
        code: "NETWORK_ERROR",
        requestId,
        fieldErrors: Object.freeze({}),
      };
    }

    const detailMsg = typeof data?.detail === "string" ? data.detail : null;
    const fallbackByStatus: Record<number, string> = {
      400: "The request was invalid. Review your inputs and try again.",
      401: "Authentication is required to perform this action.",
      403: "You do not have permission to access this resource.",
      404: "The requested record or endpoint was not found.",
      409: "A conflict occurred with an existing record.",
      422: "Some fields need attention before submitting.",
      429: "Too many requests right now. Please pause a moment and retry.",
      502: "Vespa search engine returned an upstream error. Check Vespa container health.",
      503: "Backend dependency (PostgreSQL or Vespa) is temporarily unavailable.",
    };

    const message =
      detailMsg ||
      (status ? fallbackByStatus[status] : undefined) ||
      (status && status >= 500
        ? "An unexpected server error occurred. Check /monitor for details."
        : "Request failed. Please try again.");

    return {
      name: "NormalizedApiError",
      message,
      status,
      code: error.code,
      requestId,
      fieldErrors: Object.freeze(fieldErrors),
    };
  }

  return {
    name: "NormalizedApiError",
    message: error instanceof Error ? error.message : "An unexpected error occurred.",
    fieldErrors: Object.freeze({}),
  };
}
