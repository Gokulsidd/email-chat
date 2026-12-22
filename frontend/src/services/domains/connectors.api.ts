import { APP_CONFIG, type ConnectorSource } from "@/config/constants";
import { encodeSafePathSegment } from "@/lib/security-utils";
import { adaptConnectorList } from "@/services/adapters/monitor-adapter";
import type { ConnectorStatus } from "@/services/adapters/types";
import { getHttpClient } from "@/services/http/client-pool";

export interface ConnectorUploadResult {
  readonly sourceSystem: string;
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly recordType: "email" | "document";
  readonly chunksCreated: number;
  readonly extractedCharCount: number;
  readonly extractionMetadata: Readonly<Record<string, unknown>>;
  readonly createdIds: readonly string[];
  readonly vespaSynced: number;
}

export interface EnterpriseDocumentItem {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly source: string;
  readonly docMetadata: Readonly<Record<string, unknown>>;
  readonly vespaSynced: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EnterpriseDocumentList {
  readonly total: number;
  readonly items: readonly EnterpriseDocumentItem[];
}

export interface QuickNoteIngestInput {
  readonly sourceSystem: ConnectorSource;
  readonly title: string;
  readonly content: string;
  readonly chunkLongDocuments?: boolean;
  readonly chunkSize?: number;
  readonly chunkOverlap?: number;
  readonly syncToVespa?: boolean;
}

export interface ConnectorIngestResult {
  readonly sourceSystem: string;
  readonly ingestedDocuments: number;
  readonly ingestedEmails: number;
  readonly skippedDuplicates: number;
  readonly vespaSynced: number;
  readonly vespaFailed: number;
  readonly errors: readonly string[];
}

function adaptUploadResult(raw: Record<string, unknown>): ConnectorUploadResult {
  return {
    sourceSystem: String(raw.source_system ?? ""),
    filename: String(raw.filename ?? ""),
    contentType: String(raw.content_type ?? "application/octet-stream"),
    sizeBytes: Number(raw.size_bytes ?? 0),
    sha256: String(raw.sha256 ?? ""),
    recordType: raw.record_type === "email" ? "email" : "document",
    chunksCreated: Number(raw.chunks_created ?? 0),
    extractedCharCount: Number(raw.extracted_char_count ?? 0),
    extractionMetadata: (raw.extraction_metadata as Record<string, unknown>) ?? {},
    createdIds: Array.isArray(raw.created_ids) ? raw.created_ids.map(String) : [],
    vespaSynced: Number(raw.vespa_synced ?? 0),
  };
}

export const connectorsApi = {
  async list(signal?: AbortSignal): Promise<ConnectorStatus[]> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/connectors", {
      signal,
    });
    return adaptConnectorList(data);
  },

  async uploadFile(
    sourceSystem: ConnectorSource,
    file: File,
    options?: {
      title?: string;
      chunkSize?: number;
      chunkOverlap?: number;
      syncToVespa?: boolean;
      collectionIds?: readonly string[];
      customMetadata?: Record<string, unknown>;
    },
    signal?: AbortSignal
  ): Promise<ConnectorUploadResult> {
    const client = getHttpClient({ timeout: APP_CONFIG.uploadTimeoutMs });
    const safeSource = encodeSafePathSegment(sourceSystem);
    const formData = new FormData();
    formData.append("file", file);
    if (options?.title?.trim()) formData.append("title", options.title.trim());
    if (options?.chunkSize) formData.append("chunk_size", String(options.chunkSize));
    if (options?.chunkOverlap !== undefined) {
      formData.append("chunk_overlap", String(options.chunkOverlap));
    }
    if (options?.collectionIds && options.collectionIds.length > 0) {
      formData.append("collection_ids", options.collectionIds.join(","));
    }
    if (options?.customMetadata && Object.keys(options.customMetadata).length > 0) {
      formData.append("custom_metadata", JSON.stringify(options.customMetadata));
    }
    formData.append("sync_to_vespa", String(options?.syncToVespa ?? true));

    const { data } = await client.post<Record<string, unknown>>(
      `/api/v1/connectors/${safeSource}/upload`,
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
        signal,
      }
    );
    return adaptUploadResult(data);
  },

  async ingestQuickDocument(
    input: QuickNoteIngestInput,
    signal?: AbortSignal
  ): Promise<ConnectorIngestResult> {
    const client = getHttpClient();
    const safeSource = encodeSafePathSegment(input.sourceSystem);
    const { data } = await client.post<Record<string, unknown>>(
      `/api/v1/connectors/${safeSource}/ingest`,
      {
        documents: [
          {
            title: input.title.trim(),
            content: input.content.trim(),
            doc_metadata: { ingested_via: "connectors_ui" },
          },
        ],
        chunk_long_documents: input.chunkLongDocuments ?? true,
        chunk_size: input.chunkSize ?? 1200,
        chunk_overlap: input.chunkOverlap ?? 200,
        sync_to_vespa: input.syncToVespa ?? true,
      },
      { signal }
    );
    return {
      sourceSystem: String(data.source_system ?? input.sourceSystem),
      ingestedDocuments: Number(data.ingested_documents ?? 0),
      ingestedEmails: Number(data.ingested_emails ?? 0),
      skippedDuplicates: Number(data.skipped_duplicates ?? 0),
      vespaSynced: Number(data.vespa_synced ?? 0),
      vespaFailed: Number(data.vespa_failed ?? 0),
      errors: Array.isArray(data.errors) ? data.errors.map(String) : [],
    };
  },

  async listDocuments(
    source?: string,
    limit = 30,
    signal?: AbortSignal
  ): Promise<EnterpriseDocumentList> {
    const client = getHttpClient();
    const params: Record<string, string | number> = { limit };
    if (source && source !== "all") params.source = source;
    const { data } = await client.get<Record<string, unknown>>("/api/v1/documents", {
      params,
      signal,
    });
    const rawItems = Array.isArray(data.items) ? data.items : [];
    return {
      total: Number(data.total ?? rawItems.length),
      items: rawItems.map((item) => {
        const r = (item ?? {}) as Record<string, unknown>;
        return {
          id: String(r.id ?? ""),
          title: String(r.title ?? "(untitled)"),
          content: String(r.content ?? ""),
          source: String(r.source ?? "manual"),
          docMetadata: (r.doc_metadata as Record<string, unknown>) ?? {},
          vespaSynced: Boolean(r.vespa_synced),
          createdAt: String(r.created_at ?? ""),
          updatedAt: String(r.updated_at ?? ""),
        };
      }),
    };
  },

  async deleteDocument(documentId: string): Promise<void> {
    const client = getHttpClient();
    const safeId = encodeSafePathSegment(documentId);
    await client.delete(`/api/v1/documents/${safeId}`);
  },
};
