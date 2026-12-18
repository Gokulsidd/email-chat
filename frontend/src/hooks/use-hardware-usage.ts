"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchHardwareUsage } from "@/services/domains/hardware.api";

export const hardwareQueryKeys = Object.freeze({
  snapshot: ["monitor", "hardware"] as const,
});

export function useHardwareUsage(refetchIntervalMs: number | false = 5_000) {
  return useQuery({
    queryKey: hardwareQueryKeys.snapshot,
    queryFn: fetchHardwareUsage,
    refetchInterval: refetchIntervalMs,
    staleTime: 2_000,
    retry: 1,
  });
}
