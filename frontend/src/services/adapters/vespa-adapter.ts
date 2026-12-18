import type { EmailRankingMode } from "@/config/constants";
import type { RagCitation } from "@/services/adapters/types";

export interface VespaIndexInfo {
  readonly status: string;
  readonly vespaEmailCount: number;
  readonly vespaDocCount: number;
  readonly embeddingModel: string;
  readonly vectorDimensions: number;
  readonly vectorCellType: string;
  readonly distanceMetric: string;
  readonly vectorPaged: boolean;
  readonly pagedAttributes: readonly string[];
  readonly rankProfiles: readonly string[];
}

export interface VespaEmailHit {
  readonly id: string;
  readonly messageId: string | null;
  readonly relevance: number;
  readonly sourceSystem: string;
  readonly sourceFile: string;
  readonly mailbox: string;
  readonly folder: string;
  readonly sender: string;
  readonly recipients: readonly string[];
  readonly subject: string;
  readonly bodyPreview: string;
  readonly hasAttachments: boolean;
  readonly attachmentNames: readonly string[];
  readonly duplicateFolders: readonly string[];
  readonly sentAt: number | null;
}

export interface VespaEmailSearchResult {
  readonly query: string;
  readonly ranking: string;
  readonly vectorSource: string;
  readonly embeddingLatencyMs: number | null;
  readonly deduplicated: boolean;
  readonly totalHits: number;
  readonly latencyMs: number;
  readonly hits: readonly VespaEmailHit[];
}

export interface VespaDocHit {
  readonly id: string;
  readonly relevance: number;
  readonly title: string;
  readonly content: string;
  readonly source: string;
  readonly docMetadata: Readonly<Record<string, unknown>>;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
}

export interface VespaDocSearchResult {
  readonly query: string;
  readonly ranking: string;
  readonly vectorSource: string;
  readonly embeddingLatencyMs: number | null;
  readonly totalHits: number;
  readonly latencyMs: number;
  readonly hits: readonly VespaDocHit[];
}

export interface ArenaBenchmarkResult {
  readonly query: string;
  readonly target: "email" | "doc";
  readonly bm25: VespaEmailSearchResult | VespaDocSearchResult;
  readonly semantic: VespaEmailSearchResult | VespaDocSearchResult;
  readonly hybrid: VespaEmailSearchResult | VespaDocSearchResult;
  readonly ranAt: number;
}

export function adaptVespaIndexInfo(raw: Record<string, unknown>): VespaIndexInfo {
  return {
    status: String(raw.status ?? "unknown"),
    vespaEmailCount: Number(raw.vespa_email_count ?? 0),
    vespaDocCount: Number(raw.vespa_doc_count ?? 0),
    embeddingModel: String(raw.embedding_model ?? "BAAI/bge-small-en-v1.5"),
    vectorDimensions: Number(raw.vector_dimensions ?? 384),
    vectorCellType: String(raw.vector_cell_type ?? "bfloat16"),
    distanceMetric: String(raw.distance_metric ?? "prenormalized-angular"),
    vectorPaged: Boolean(raw.vector_paged),
    pagedAttributes: Array.isArray(raw.paged_attributes)
      ? raw.paged_attributes.map(String)
      : [],
    rankProfiles: Array.isArray(raw.rank_profiles)
      ? raw.rank_profiles.map(String)
      : ["hybrid", "semantic", "bm25", "recency_bm25"],
  };
}

export function adaptVespaEmailSearch(raw: Record<string, unknown>): VespaEmailSearchResult {
  const hitsRaw = Array.isArray(raw.hits) ? raw.hits : [];
  return {
    query: String(raw.query ?? ""),
    ranking: String(raw.ranking ?? "hybrid"),
    vectorSource: String(raw.vector_source ?? "none"),
    embeddingLatencyMs:
      typeof raw.embedding_latency_ms === "number" ? raw.embedding_latency_ms : null,
    deduplicated: raw.deduplicated !== false,
    totalHits: Number(raw.total_hits ?? 0),
    latencyMs: Number(raw.latency_ms ?? 0),
    hits: hitsRaw.map((h) => {
      const row = (h ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? ""),
        messageId: row.message_id ? String(row.message_id) : null,
        relevance: Number(row.relevance ?? 0),
        sourceSystem: String(row.source_system ?? "enron_csv"),
        sourceFile: String(row.source_file ?? ""),
        mailbox: String(row.mailbox ?? ""),
        folder: String(row.folder ?? ""),
        sender: String(row.sender ?? ""),
        recipients: Array.isArray(row.recipients) ? row.recipients.map(String) : [],
        subject: String(row.subject ?? "(no subject)"),
        bodyPreview: String(row.body_preview ?? ""),
        hasAttachments: Boolean(row.has_attachments),
        attachmentNames: Array.isArray(row.attachment_names)
          ? row.attachment_names.map(String)
          : [],
        duplicateFolders: Array.isArray(row.duplicate_folders)
          ? row.duplicate_folders.map(String)
          : [],
        sentAt: typeof row.sent_at === "number" ? row.sent_at : null,
      };
    }),
  };
}

export function adaptVespaDocSearch(raw: Record<string, unknown>): VespaDocSearchResult {
  const hitsRaw = Array.isArray(raw.hits) ? raw.hits : [];
  return {
    query: String(raw.query ?? ""),
    ranking: String(raw.ranking ?? "hybrid"),
    vectorSource: String(raw.vector_source ?? "none"),
    embeddingLatencyMs:
      typeof raw.embedding_latency_ms === "number" ? raw.embedding_latency_ms : null,
    totalHits: Number(raw.total_hits ?? 0),
    latencyMs: Number(raw.latency_ms ?? 0),
    hits: hitsRaw.map((h) => {
      const row = (h ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? ""),
        relevance: Number(row.relevance ?? 0),
        title: String(row.title ?? "(untitled)"),
        content: String(row.content ?? ""),
        source: String(row.source ?? "manual"),
        docMetadata:
          row.doc_metadata && typeof row.doc_metadata === "object"
            ? (row.doc_metadata as Record<string, unknown>)
            : {},
        createdAt: typeof row.created_at === "number" ? row.created_at : null,
        updatedAt: typeof row.updated_at === "number" ? row.updated_at : null,
      };
    }),
  };
}

export function emailHitToCitation(hit: VespaEmailHit, rank: number): RagCitation {
  return {
    citationId: `#${rank}`,
    sourceType: "email",
    sourceSystem: hit.sourceSystem,
    documentId: hit.id,
    title: hit.subject,
    contentSnippet: hit.bodyPreview,
    score: hit.relevance,
    sender: hit.sender || null,
    recipients: hit.recipients,
    sentAt: hit.sentAt,
    attachmentNames: hit.attachmentNames,
    metadata: {
      message_id: hit.messageId,
      source_file: hit.sourceFile,
      mailbox: hit.mailbox,
      folder: hit.folder,
      has_attachments: hit.hasAttachments,
      duplicate_folders: hit.duplicateFolders,
    },
  };
}

export function docHitToCitation(hit: VespaDocHit, rank: number): RagCitation {
  return {
    citationId: `#${rank}`,
    sourceType: "doc",
    sourceSystem: hit.source,
    documentId: hit.id,
    title: hit.title,
    contentSnippet: hit.content,
    score: hit.relevance,
    sender: null,
    recipients: [],
    sentAt: hit.createdAt,
    attachmentNames: [],
    metadata: hit.docMetadata,
  };
}

export type ExplorerRankingMode = EmailRankingMode;
