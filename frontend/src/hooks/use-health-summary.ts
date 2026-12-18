"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-keys";
import { emailsApi } from "@/services/domains/emails.api";
import { monitorApi } from "@/services/domains/monitor.api";

export function useBackendMetrics(enabled = true) {
  return useQuery({
    queryKey: queryKeys.monitor.metrics(),
    queryFn: ({ signal }) => monitorApi.getMetrics(signal),
    enabled,
    staleTime: 10_000,
    refetchInterval: 20_000,
  });
}

export function useEmailStats(enabled = true) {
  return useQuery({
    queryKey: queryKeys.emails.stats(),
    queryFn: ({ signal }) => emailsApi.getStats(signal),
    enabled,
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
}
