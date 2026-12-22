"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import type { EmailRankingMode } from "@/config/constants";
import type {
  ArenaBenchmarkResult,
  VespaDocSearchResult,
  VespaEmailSearchResult,
  VespaIndexInfo,
} from "@/services/adapters/vespa-adapter";
import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import {
  vespaApi,
  type GoldenEvalResponse,
  type VespaEmailSearchParams,
} from "@/services/domains/vespa.api";

export const vespaQueryKeys = {
  info: ["vespa", "info"] as const,
};

export function useVespaInfo() {
  return useQuery<VespaIndexInfo, NormalizedApiError>({
    queryKey: vespaQueryKeys.info,
    queryFn: ({ signal }) => vespaApi.getInfo(signal),
    refetchInterval: 30_000,
  });
}

export interface SingleExplorerInput {
  target: "email" | "doc";
  query: string;
  ranking: EmailRankingMode;
  limit: number;
  sender?: string;
  recipient?: string;
  mailbox?: string;
  folder?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  deduplicate: boolean;
  docSource?: string;
  securityGroupIds?: readonly string[];
}

export interface SingleExplorerOutput {
  target: "email" | "doc";
  emailResult?: VespaEmailSearchResult;
  docResult?: VespaDocSearchResult;
  ranAt: number;
}

export function useVespaSingleSearch() {
  return useMutation<SingleExplorerOutput, NormalizedApiError, SingleExplorerInput>({
    mutationFn: async (input) => {
      if (input.target === "doc") {
        const docRanking = input.ranking === "recency_bm25" ? "bm25" : input.ranking;
        const docResult = await vespaApi.searchDocuments({
          query: input.query,
          ranking: docRanking,
          limit: input.limit,
          source: input.docSource,
          securityGroupIds: input.securityGroupIds,
        });
        return { target: "doc", docResult, ranAt: Date.now() };
      }

      const emailParams: VespaEmailSearchParams = {
        query: input.query,
        ranking: input.ranking,
        limit: input.limit,
        sender: input.sender,
        recipient: input.recipient,
        mailbox: input.mailbox,
        folder: input.folder,
        hasAttachments: input.hasAttachments,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        deduplicate: input.deduplicate,
        securityGroupIds: input.securityGroupIds,
      };
      const emailResult = await vespaApi.searchEmails(emailParams);
      return { target: "email", emailResult, ranAt: Date.now() };
    },
  });
}

export interface ArenaBenchmarkInput {
  target: "email" | "doc";
  query: string;
  limit: number;
  sender?: string;
  recipient?: string;
  mailbox?: string;
  folder?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  deduplicate: boolean;
  docSource?: string;
  securityGroupIds?: readonly string[];
}

export function useVespaArenaBenchmark() {
  return useMutation<ArenaBenchmarkResult, NormalizedApiError, ArenaBenchmarkInput>({
    mutationFn: async (input) => {
      if (input.target === "doc") {
        const [bm25, semantic, hybrid] = await Promise.all([
          vespaApi.searchDocuments({
            query: input.query,
            ranking: "bm25",
            limit: input.limit,
            source: input.docSource,
            securityGroupIds: input.securityGroupIds,
          }),
          vespaApi.searchDocuments({
            query: input.query,
            ranking: "semantic",
            limit: input.limit,
            source: input.docSource,
            securityGroupIds: input.securityGroupIds,
          }),
          vespaApi.searchDocuments({
            query: input.query,
            ranking: "hybrid",
            limit: input.limit,
            source: input.docSource,
            securityGroupIds: input.securityGroupIds,
          }),
        ]);
        return {
          query: input.query,
          target: "doc",
          bm25,
          semantic,
          hybrid,
          ranAt: Date.now(),
        };
      }

      const common = {
        query: input.query,
        limit: input.limit,
        sender: input.sender,
        recipient: input.recipient,
        mailbox: input.mailbox,
        folder: input.folder,
        hasAttachments: input.hasAttachments,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        deduplicate: input.deduplicate,
        securityGroupIds: input.securityGroupIds,
      };
      const [bm25, semantic, hybrid] = await Promise.all([
        vespaApi.searchEmails({ ...common, ranking: "bm25" }),
        vespaApi.searchEmails({ ...common, ranking: "semantic" }),
        vespaApi.searchEmails({ ...common, ranking: "hybrid" }),
      ]);
      return {
        query: input.query,
        target: "email",
        bm25,
        semantic,
        hybrid,
        ranAt: Date.now(),
      };
    },
  });
}

export function useGoldenEval() {
  return useMutation<GoldenEvalResponse, NormalizedApiError, { useReranker?: boolean }>({
    mutationFn: ({ useReranker = true }) => vespaApi.runGoldenEval(useReranker),
  });
}
