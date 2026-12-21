"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import {
  syncApi,
  type SampleRecordKind,
  type SampleStorageRecordResponse,
  type SyncStatusResponse,
} from "@/services/domains/sync.api";

export const syncQueryKeys = {
  status: ["sync", "status"] as const,
  sampleRecord: (kind: SampleRecordKind, offset: number) =>
    ["sync", "sample-record", kind, offset] as const,
};

export function useSampleStorageRecord(kind: SampleRecordKind, offset: number) {
  return useQuery<SampleStorageRecordResponse, NormalizedApiError>({
    queryKey: syncQueryKeys.sampleRecord(kind, offset),
    queryFn: ({ signal }) => syncApi.getSampleRecord(kind, offset, signal),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useSyncStatus() {
  return useQuery<SyncStatusResponse, NormalizedApiError>({
    queryKey: syncQueryKeys.status,
    queryFn: ({ signal }) => syncApi.getStatus(signal),
    refetchInterval: (query) => (query.state.data?.job.running ? 2_500 : 12_000),
  });
}

export function useStartSync() {
  const qc = useQueryClient();
  return useMutation<
    { started: boolean; message: string },
    NormalizedApiError,
    { batchSize: number; concurrency: number; forceFullReindex?: boolean }
  >({
    mutationFn: (params) => syncApi.start(params),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: syncQueryKeys.status });
    },
  });
}

export function useStopSync() {
  const qc = useQueryClient();
  return useMutation<{ stopping: boolean; message: string }, NormalizedApiError, void>({
    mutationFn: () => syncApi.stop(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: syncQueryKeys.status });
    },
  });
}

export function useRunSingleBatch() {
  const qc = useQueryClient();
  return useMutation<
    Record<string, unknown>,
    NormalizedApiError,
    { limit: number; concurrency: number }
  >({
    mutationFn: ({ limit, concurrency }) => syncApi.runSingleBatch(limit, concurrency),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: syncQueryKeys.status });
    },
  });
}

export function useIngestEnronBatch() {
  const qc = useQueryClient();
  return useMutation<
    Record<string, unknown>,
    NormalizedApiError,
    { limit: number; autoSync: boolean }
  >({
    mutationFn: ({ limit, autoSync }) => syncApi.ingestEnron(limit, autoSync),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: syncQueryKeys.status });
    },
  });
}
