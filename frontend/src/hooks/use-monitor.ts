"use client";

import { useQuery } from "@tanstack/react-query";

import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import type { BackendLogEntry, BackendMetricsSummary } from "@/services/adapters/types";
import { monitorApi } from "@/services/domains/monitor.api";

export const monitorQueryKeys = Object.freeze({
  metrics: ["monitor", "metrics"] as const,
  logs: (filters: MonitorLogFilters) => ["monitor", "logs", filters] as const,
});

export interface MonitorLogFilters {
  readonly level?: string;
  readonly loggerContains?: string;
  readonly requestId?: string;
  readonly limit?: number;
}

export function useMonitorMetrics(refetchIntervalMs: number | false = 5_000) {
  return useQuery<BackendMetricsSummary, NormalizedApiError>({
    queryKey: monitorQueryKeys.metrics,
    queryFn: ({ signal }) => monitorApi.getMetrics(signal),
    refetchInterval: refetchIntervalMs,
    staleTime: 2_000,
  });
}

export function useMonitorLogs(
  filters: MonitorLogFilters,
  refetchIntervalMs: number | false = 5_000
) {
  return useQuery<BackendLogEntry[], NormalizedApiError>({
    queryKey: monitorQueryKeys.logs(filters),
    queryFn: ({ signal }) => monitorApi.getLogs(filters, signal),
    refetchInterval: refetchIntervalMs,
    staleTime: 2_000,
  });
}
