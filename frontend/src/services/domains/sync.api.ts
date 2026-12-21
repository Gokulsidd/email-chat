import { getHttpClient } from "@/services/http/client-pool";

export interface SyncStatusResponse {
  readonly vespaStatus: string;
  readonly syncPercentage: number;
  readonly postgres: {
    readonly totalEmails: number;
    readonly syncedEmails: number;
    readonly unsyncedEmails: number;
    readonly totalAttachments: number;
    readonly totalDocuments: number;
    readonly syncedDocuments: number;
    readonly unsyncedDocuments: number;
    readonly enronCheckpointRow: number;
  };
  readonly vespa: {
    readonly liveEmailCount: number;
    readonly liveDocCount: number;
    readonly embeddingModel: string;
    readonly vectorDimensions: number;
    readonly vectorCellType: string;
    readonly pagedAttributes: readonly string[];
  };
  readonly models: {
    readonly llmProvider: string;
    readonly llmModel: string;
    readonly embeddingModel: string;
    readonly rerankerModel: string;
  };
  readonly job: {
    readonly running: boolean;
    readonly stopRequested: boolean;
    readonly jobId: string | null;
    readonly mode: string;
    readonly startedAt: string | null;
    readonly finishedAt: string | null;
    readonly batchSize: number;
    readonly concurrency: number;
    readonly batchesCompleted: number;
    readonly docsSynced: number;
    readonly emailsSynced: number;
    readonly failedCount: number;
    readonly ratePerSec: number;
    readonly etaSeconds: number | null;
    readonly lastBatchMs: number | null;
    readonly lastError: string | null;
    readonly recentLogs: readonly string[];
  };
}

function adaptSyncStatus(raw: Record<string, unknown>): SyncStatusResponse {
  const pg = (raw.postgres ?? {}) as Record<string, unknown>;
  const vp = (raw.vespa ?? {}) as Record<string, unknown>;
  const md = (raw.models ?? {}) as Record<string, unknown>;
  const jb = (raw.job ?? {}) as Record<string, unknown>;
  return {
    vespaStatus: String(raw.vespa_status ?? "unknown"),
    syncPercentage: Number(raw.sync_percentage ?? 0),
    postgres: {
      totalEmails: Number(pg.total_emails ?? 0),
      syncedEmails: Number(pg.synced_emails ?? 0),
      unsyncedEmails: Number(pg.unsynced_emails ?? 0),
      totalAttachments: Number(pg.total_attachments ?? 0),
      totalDocuments: Number(pg.total_documents ?? 0),
      syncedDocuments: Number(pg.synced_documents ?? 0),
      unsyncedDocuments: Number(pg.unsynced_documents ?? 0),
      enronCheckpointRow: Number(pg.enron_checkpoint_row ?? 0),
    },
    vespa: {
      liveEmailCount: Number(vp.live_email_count ?? 0),
      liveDocCount: Number(vp.live_doc_count ?? 0),
      embeddingModel: String(vp.embedding_model ?? ""),
      vectorDimensions: Number(vp.vector_dimensions ?? 768),
      vectorCellType: String(vp.vector_cell_type ?? "bfloat16"),
      pagedAttributes: Array.isArray(vp.paged_attributes)
        ? vp.paged_attributes.map(String)
        : [],
    },
    models: {
      llmProvider: String(md.llm_provider ?? ""),
      llmModel: String(md.llm_model ?? ""),
      embeddingModel: String(md.embedding_model ?? ""),
      rerankerModel: String(md.reranker_model ?? ""),
    },
    job: {
      running: Boolean(jb.running),
      stopRequested: Boolean(jb.stop_requested),
      jobId: jb.job_id ? String(jb.job_id) : null,
      mode: String(jb.mode ?? "idle"),
      startedAt: jb.started_at ? String(jb.started_at) : null,
      finishedAt: jb.finished_at ? String(jb.finished_at) : null,
      batchSize: Number(jb.batch_size ?? 500),
      concurrency: Number(jb.concurrency ?? 8),
      batchesCompleted: Number(jb.batches_completed ?? 0),
      docsSynced: Number(jb.docs_synced ?? 0),
      emailsSynced: Number(jb.emails_synced ?? 0),
      failedCount: Number(jb.failed_count ?? 0),
      ratePerSec: Number(jb.rate_per_sec ?? 0),
      etaSeconds: typeof jb.eta_seconds === "number" ? jb.eta_seconds : null,
      lastBatchMs: typeof jb.last_batch_ms === "number" ? jb.last_batch_ms : null,
      lastError: jb.last_error ? String(jb.last_error) : null,
      recentLogs: Array.isArray(jb.recent_logs) ? jb.recent_logs.map(String) : [],
    },
  };
}

export type SampleRecordKind = "email_attachment" | "email_enron" | "document";

export interface SampleRecordFieldMapping {
  readonly pg: string;
  readonly vespa: string;
  readonly tier: string;
}

export interface SampleStorageRecordResponse {
  readonly kind: SampleRecordKind;
  readonly record_id: string;
  readonly label: string;
  readonly vespa_synced: boolean;
  readonly vespa_live_verified?: boolean;
  readonly postgres_json: Record<string, unknown>;
  readonly vespa_json: Record<string, unknown>;
  readonly field_mappings: readonly SampleRecordFieldMapping[];
}

export const syncApi = {
  async getStatus(signal?: AbortSignal): Promise<SyncStatusResponse> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/sync/status", {
      signal,
    });
    return adaptSyncStatus(data);
  },

  async getSampleRecord(
    kind: SampleRecordKind = "email_attachment",
    offset = 0,
    signal?: AbortSignal
  ): Promise<SampleStorageRecordResponse> {
    const client = getHttpClient();
    const { data } = await client.get<SampleStorageRecordResponse>("/api/v1/sync/sample-record", {
      params: { kind, offset },
      signal,
    });
    return data;
  },

  async start(params: {
    batchSize: number;
    concurrency: number;
    forceFullReindex?: boolean;
  }): Promise<{ started: boolean; message: string }> {
    const client = getHttpClient();
    const { data } = await client.post<{ started: boolean; message: string }>(
      "/api/v1/sync/start",
      {
        batch_size: params.batchSize,
        concurrency: params.concurrency,
        force_full_reindex: params.forceFullReindex ?? false,
        include_documents: true,
      }
    );
    return data;
  },

  async stop(): Promise<{ stopping: boolean; message: string }> {
    const client = getHttpClient();
    const { data } = await client.post<{ stopping: boolean; message: string }>(
      "/api/v1/sync/stop"
    );
    return data;
  },

  async runSingleBatch(limit: number, concurrency: number): Promise<Record<string, unknown>> {
    const client = getHttpClient({ timeout: 120_000 });
    const { data } = await client.post<Record<string, unknown>>(
      "/api/v1/sync/batch",
      null,
      { params: { limit, concurrency } }
    );
    return data;
  },

  async ingestEnron(limit: number, autoSync: boolean): Promise<Record<string, unknown>> {
    const client = getHttpClient({ timeout: 120_000 });
    const { data } = await client.post<Record<string, unknown>>(
      "/api/v1/sync/ingest-enron",
      { limit, chunk_size: 250, auto_sync: autoSync }
    );
    return data;
  },
};
