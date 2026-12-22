"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ConnectorSource } from "@/config/constants";
import { queryKeys } from "@/lib/query-keys";
import { connectorsApi } from "@/services/domains/connectors.api";
import { emailsApi } from "@/services/domains/emails.api";
import { ragApi, type RagChatParams } from "@/services/domains/rag.api";

export function useRagChatMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ signal, ...params }: RagChatParams & { signal?: AbortSignal }) =>
      ragApi.chat(params, signal),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.monitor.metrics() });
    },
  });
}

export function useEmailDetail(emailId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.emails.detail(emailId ?? ""),
    queryFn: ({ signal }) => emailsApi.getDetail(emailId!, signal),
    enabled: Boolean(emailId) && enabled,
    staleTime: 60_000,
  });
}

export function useQuickUploadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      sourceSystem,
      file,
      title,
      collectionIds,
    }: {
      sourceSystem: ConnectorSource;
      file: File;
      title?: string;
      collectionIds?: readonly string[];
    }) =>
      connectorsApi.uploadFile(sourceSystem, file, {
        title,
        syncToVespa: true,
        collectionIds,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.connectors.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.emails.stats() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.security.all });
    },
  });
}

