import type { EmailRankingMode, SearchMode } from "@/config/constants";
import {
  adaptVespaDocSearch,
  adaptVespaEmailSearch,
  adaptVespaIndexInfo,
  type VespaDocSearchResult,
  type VespaEmailSearchResult,
  type VespaIndexInfo,
} from "@/services/adapters/vespa-adapter";
import { getHttpClient } from "@/services/http/client-pool";

export interface VespaEmailSearchParams {
  query: string;
  ranking: EmailRankingMode;
  limit?: number;
  sender?: string;
  recipient?: string;
  mailbox?: string;
  folder?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  deduplicate?: boolean;
  securityGroupIds?: readonly string[];
}

export interface GoldenEvalModeSummary {
  readonly passed: number;
  readonly total: number;
  readonly recall_at_5_pct: number;
  readonly mrr: number;
  readonly avg_latency_ms: number;
  readonly p95_latency_ms: number;
}

export interface GoldenEvalCaseRow {
  readonly case_id: string;
  readonly category: string;
  readonly target: string;
  readonly query: string;
  readonly expected: string;
  readonly passed: boolean;
  readonly rank_found: number | null;
  readonly top_hit: string | null;
  readonly hits_count: number;
  readonly latency_ms: number;
}

export interface GoldenEvalResponse {
  readonly embedding_model: string;
  readonly vector_dimensions: number;
  readonly vector_cell_type: string;
  readonly reranker_model: string;
  readonly total_duration_ms: number;
  readonly summary: Record<string, GoldenEvalModeSummary>;
  readonly cases: Record<string, GoldenEvalCaseRow[]>;
}

export interface VespaDocSearchParams {
  query: string;
  ranking: SearchMode;
  limit?: number;
  source?: string;
  securityGroupIds?: readonly string[];
}

export const vespaApi = {
  async getInfo(signal?: AbortSignal): Promise<VespaIndexInfo> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/vespa/info", {
      signal,
    });
    return adaptVespaIndexInfo(data);
  },

  async searchEmails(
    params: VespaEmailSearchParams,
    signal?: AbortSignal
  ): Promise<VespaEmailSearchResult> {
    const client = getHttpClient();
    const queryParams: Record<string, string | number | boolean> = {
      q: params.query.trim(),
      ranking: params.ranking,
      limit: params.limit ?? 10,
      deduplicate: params.deduplicate ?? true,
    };
    if (params.sender?.trim()) queryParams.sender = params.sender.trim();
    if (params.recipient?.trim()) queryParams.recipient = params.recipient.trim();
    if (params.mailbox?.trim()) queryParams.mailbox = params.mailbox.trim();
    if (params.folder?.trim()) queryParams.folder = params.folder.trim();
    if (params.dateFrom?.trim()) queryParams.date_from = params.dateFrom.trim();
    if (params.dateTo?.trim()) queryParams.date_to = params.dateTo.trim();
    if (typeof params.hasAttachments === "boolean") {
      queryParams.has_attachments = params.hasAttachments;
    }
    if (params.securityGroupIds !== undefined) {
      queryParams.security_group_ids = params.securityGroupIds.join(",");
    }

    const { data } = await client.get<Record<string, unknown>>(
      "/api/v1/vespa/emails/search",
      { params: queryParams, signal }
    );
    return adaptVespaEmailSearch(data);
  },

  async searchDocuments(
    params: VespaDocSearchParams,
    signal?: AbortSignal
  ): Promise<VespaDocSearchResult> {
    const client = getHttpClient();
    const queryParams: Record<string, string | number> = {
      q: params.query.trim(),
      ranking: params.ranking,
      limit: params.limit ?? 10,
    };
    if (params.source?.trim()) queryParams.source = params.source.trim();
    if (params.securityGroupIds !== undefined) {
      queryParams.security_group_ids = params.securityGroupIds.join(",");
    }

    const { data } = await client.get<Record<string, unknown>>("/api/v1/vespa/search", {
      params: queryParams,
      signal,
    });
    return adaptVespaDocSearch(data);
  },

  async runGoldenEval(useReranker = true): Promise<GoldenEvalResponse> {
    const client = getHttpClient({ timeout: 120_000 });
    const { data } = await client.post<GoldenEvalResponse>("/api/v1/rag/eval", null, {
      params: { use_reranker: useReranker },
    });
    return data;
  },
};
