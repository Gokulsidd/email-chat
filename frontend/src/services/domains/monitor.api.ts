import {
  adaptBackendLogs,
  adaptBackendMetrics,
} from "@/services/adapters/monitor-adapter";
import type {
  BackendLogEntry,
  BackendMetricsSummary,
} from "@/services/adapters/types";
import { getHttpClient } from "@/services/http/client-pool";

export const monitorApi = {
  async getMetrics(signal?: AbortSignal): Promise<BackendMetricsSummary> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/monitor/metrics", {
      signal,
    });
    return adaptBackendMetrics(data);
  },

  async getLogs(
    params?: { level?: string; loggerContains?: string; requestId?: string; limit?: number },
    signal?: AbortSignal
  ): Promise<BackendLogEntry[]> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/monitor/logs", {
      params: {
        level: params?.level || undefined,
        logger_contains: params?.loggerContains || undefined,
        request_id: params?.requestId || undefined,
        limit: params?.limit ?? 50,
      },
      signal,
    });
    return adaptBackendLogs(data);
  },
};
