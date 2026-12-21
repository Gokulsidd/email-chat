"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ConnectorSource } from "@/config/constants";
import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import type { ConnectorStatus } from "@/services/adapters/types";
import {
  connectorsApi,
  type ConnectorIngestResult,
  type ConnectorUploadResult,
  type EnterpriseDocumentList,
  type QuickNoteIngestInput,
} from "@/services/domains/connectors.api";

export const connectorQueryKeys = Object.freeze({
  list: ["connectors", "list"] as const,
  documents: (source: string) => ["connectors", "documents", source] as const,
});

export function useConnectorList() {
  return useQuery<ConnectorStatus[], NormalizedApiError>({
    queryKey: connectorQueryKeys.list,
    queryFn: ({ signal }) => connectorsApi.list(signal),
    refetchInterval: 15_000,
    staleTime: 5_000,
  });
}

export function useEnterpriseDocuments(source = "all") {
  return useQuery<EnterpriseDocumentList, NormalizedApiError>({
    queryKey: connectorQueryKeys.documents(source),
    queryFn: ({ signal }) => connectorsApi.listDocuments(source, 40, signal),
    staleTime: 5_000,
  });
}

export interface UploadConnectorFileVars {
  readonly sourceSystem: ConnectorSource;
  readonly file: File;
  readonly title?: string;
  readonly chunkSize?: number;
  readonly chunkOverlap?: number;
  readonly syncToVespa?: boolean;
}

export function useUploadConnectorFile() {
  const qc = useQueryClient();
  return useMutation<ConnectorUploadResult, NormalizedApiError, UploadConnectorFileVars>({
    mutationFn: (vars) =>
      connectorsApi.uploadFile(vars.sourceSystem, vars.file, {
        title: vars.title,
        chunkSize: vars.chunkSize,
        chunkOverlap: vars.chunkOverlap,
        syncToVespa: vars.syncToVespa,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: connectorQueryKeys.list });
      void qc.invalidateQueries({ queryKey: ["connectors", "documents"] });
      void qc.invalidateQueries({ queryKey: ["sync", "status"] });
      void qc.invalidateQueries({ queryKey: ["emails", "stats"] });
    },
  });
}

export function useIngestQuickDocument() {
  const qc = useQueryClient();
  return useMutation<ConnectorIngestResult, NormalizedApiError, QuickNoteIngestInput>({
    mutationFn: (vars) => connectorsApi.ingestQuickDocument(vars),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: connectorQueryKeys.list });
      void qc.invalidateQueries({ queryKey: ["connectors", "documents"] });
      void qc.invalidateQueries({ queryKey: ["sync", "status"] });
    },
  });
}

export function useDeleteEnterpriseDocument() {
  const qc = useQueryClient();
  return useMutation<void, NormalizedApiError, string>({
    mutationFn: (documentId) => connectorsApi.deleteDocument(documentId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: connectorQueryKeys.list });
      void qc.invalidateQueries({ queryKey: ["connectors", "documents"] });
      void qc.invalidateQueries({ queryKey: ["sync", "status"] });
    },
  });
}
