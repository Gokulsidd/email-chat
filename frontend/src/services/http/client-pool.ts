import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from "axios";

import { APP_CONFIG } from "@/config/constants";
import { logger } from "@/lib/logger";
import { generateRequestId } from "@/lib/utils";
import { normalizeApiError } from "@/services/adapters/response-adapter";
import { useSecurityStore } from "@/store/security-store";

interface PoolOptions {
  baseURL?: string;
  timeout?: number;
  withCredentials?: boolean;
}

interface RetryableConfig extends InternalAxiosRequestConfig {
  __retryCount?: number;
}

const clientPool = new Map<string, AxiosInstance>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Returns a memoized Axios instance keyed by (baseURL, withCredentials, timeout).
 * Never instantiate axios.create() inside components, stores, or domain API files.
 */
export function getHttpClient(options: PoolOptions = {}): AxiosInstance {
  const baseURL = options.baseURL ?? APP_CONFIG.apiBaseUrl;
  const timeout = options.timeout ?? APP_CONFIG.httpTimeoutMs;
  const withCredentials = options.withCredentials ?? false;
  const key = `${baseURL}|${String(withCredentials)}|${timeout}`;

  const existing = clientPool.get(key);
  if (existing) return existing;

  const instance = axios.create({
    baseURL,
    timeout,
    withCredentials,
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
    },
  });

  instance.interceptors.request.use((config) => {
    if (!config.headers["X-Request-ID"]) {
      config.headers["X-Request-ID"] = generateRequestId();
    }
    if (!config.headers["X-Mock-User-Id"]) {
      const mockUser = useSecurityStore.getState().activeMockUser;
      if (mockUser) {
        config.headers["X-Mock-User-Id"] = mockUser;
      }
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error) => {
      const cfg = error?.config as RetryableConfig | undefined;
      const status = error?.response?.status as number | undefined;
      const method = (cfg?.method || "get").toLowerCase();

      // Bounded retry on 429 for idempotent GET requests only.
      if (status === 429 && method === "get" && cfg) {
        const retryCount = cfg.__retryCount ?? 0;
        if (retryCount < 2) {
          cfg.__retryCount = retryCount + 1;
          const retryAfterSec = Number(error.response?.headers?.["retry-after"]);
          const waitMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 5000)
              : 600 * (retryCount + 1);
          await delay(waitMs);
          return instance.request(cfg);
        }
      }

      const normalized = normalizeApiError(error);
      if (status && status >= 500) {
        logger.error("HTTP server error", {
          url: cfg?.url,
          status,
          requestId: normalized.requestId,
        });
      }
      return Promise.reject(normalized);
    }
  );

  clientPool.set(key, instance);
  return instance;
}
