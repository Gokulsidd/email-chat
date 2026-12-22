import type { SearchMode } from "@/config/constants";
import type {
  AgentTraceStep,
  RagChatResult,
  RagCitation,
  RagRetrieveResult,
  UiBlockPayload,
  UiBlockType,
} from "@/services/adapters/types";

interface RawCitation {
  citation_id?: string;
  source_type?: "email" | "doc";
  source_system?: string;
  document_id?: string;
  title?: string;
  content_snippet?: string;
  score?: number;
  sender?: string | null;
  recipients?: string[];
  sent_at?: number | null;
  attachment_names?: string[];
  metadata?: Record<string, unknown>;
}

interface RawTraceStep {
  step?: number;
  action?: string;
  tool?: string;
  query?: string;
  filters?: Record<string, unknown>;
  hits_returned?: number;
  latency_ms?: number;
  note?: string | null;
}

export function adaptCitation(raw: RawCitation): RagCitation {
  return {
    citationId: raw.citation_id ?? "C?",
    sourceType: raw.source_type === "doc" ? "doc" : "email",
    sourceSystem: raw.source_system ?? "unknown",
    documentId: raw.document_id ?? "",
    title: raw.title ?? "(untitled)",
    contentSnippet: raw.content_snippet ?? "",
    score: typeof raw.score === "number" ? raw.score : 0,
    sender: raw.sender ?? null,
    recipients: Array.isArray(raw.recipients) ? raw.recipients : [],
    sentAt: typeof raw.sent_at === "number" ? raw.sent_at : null,
    attachmentNames: Array.isArray(raw.attachment_names) ? raw.attachment_names : [],
    metadata: raw.metadata ?? {},
  };
}

export function adaptTraceStep(raw: RawTraceStep): AgentTraceStep {
  return {
    step: raw.step ?? 0,
    action: raw.action ?? "step",
    tool: raw.tool ?? "unknown",
    query: raw.query ?? "",
    filters: raw.filters ?? {},
    hitsReturned: raw.hits_returned ?? 0,
    latencyMs: raw.latency_ms ?? 0,
    note: raw.note ?? null,
  };
}

export function adaptUiBlock(raw: Record<string, unknown>): UiBlockPayload {
  return {
    id: String(raw.id ?? `uib-${Date.now()}`),
    type: String(raw.type ?? "task_table") as UiBlockType,
    title: String(raw.title ?? "Interactive Result"),
    data:
      raw.data && typeof raw.data === "object"
        ? (raw.data as Record<string, unknown>)
        : {},
  };
}

export function adaptRagChatResponse(raw: Record<string, unknown>): RagChatResult {
  return {
    question: String(raw.question ?? ""),
    answer: String(raw.answer ?? ""),
    providerUsed: String(raw.provider_used ?? "extractive_fallback"),
    modelUsed: String(raw.model_used ?? "deterministic"),
    citations: Array.isArray(raw.citations)
      ? (raw.citations as RawCitation[]).map(adaptCitation)
      : [],
    agentTrace: Array.isArray(raw.agent_trace)
      ? (raw.agent_trace as RawTraceStep[]).map(adaptTraceStep)
      : [],
    uiBlocks: Array.isArray(raw.ui_blocks)
      ? (raw.ui_blocks as Record<string, unknown>[]).map(adaptUiBlock)
      : [],
    totalLatencyMs: Number(raw.total_latency_ms ?? 0),
  };
}

export function adaptRagRetrieveResponse(raw: Record<string, unknown>): RagRetrieveResult {
  const mode = (raw.mode as SearchMode) ?? "hybrid";
  return {
    query: String(raw.query ?? ""),
    mode,
    sourcesQueried: Array.isArray(raw.sources_queried)
      ? (raw.sources_queried as string[])
      : [],
    totalCandidates: Number(raw.total_candidates ?? 0),
    latencyMs: Number(raw.latency_ms ?? 0),
    contexts: Array.isArray(raw.contexts)
      ? (raw.contexts as RawCitation[]).map(adaptCitation)
      : [],
  };
}
