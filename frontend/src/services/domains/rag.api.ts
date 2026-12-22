import { APP_CONFIG, type RagSourceType, type SearchMode } from "@/config/constants";
import {
  adaptCitation,
  adaptRagChatResponse,
  adaptRagRetrieveResponse,
  adaptTraceStep,
  adaptUiBlock,
} from "@/services/adapters/rag-adapter";
import type {
  AgentTraceStep,
  RagChatResult,
  RagCitation,
  RagRetrieveResult,
  UiBlockPayload,
} from "@/services/adapters/types";
import { getHttpClient } from "@/services/http/client-pool";
import { useSecurityStore } from "@/store/security-store";

export interface RagStreamStatusEvent {
  stage: string;
  label: string;
  model?: string;
}

export interface RagStreamHandlers {
  onStatus?: (status: RagStreamStatusEvent) => void;
  onTrace?: (step: AgentTraceStep) => void;
  onCitations?: (citations: RagCitation[]) => void;
  onUiBlock?: (block: UiBlockPayload) => void;
  onToken?: (delta: string) => void;
  onDone?: (result: RagChatResult) => void;
  onError?: (message: string) => void;
}

export interface RagHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface PriorCitationInput {
  citationId: string;
  sourceType: RagSourceType;
  documentId: string;
  title?: string;
  sender?: string | null;
}

export interface RagChatParams {
  question: string;
  mode?: SearchMode;
  sources?: RagSourceType[];
  topK?: number;
  sender?: string;
  recipient?: string;
  mailbox?: string;
  folder?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  docSource?: string;
  securityGroupIds?: readonly string[];
  history?: RagHistoryTurn[];
  previousCitations?: PriorCitationInput[];
  enableTaskTools?: boolean;
}

export interface RagRetrieveParams {
  query: string;
  mode?: SearchMode;
  sources?: RagSourceType[];
  topK?: number;
  sender?: string;
  recipient?: string;
  mailbox?: string;
  folder?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  docSource?: string;
  securityGroupIds?: readonly string[];
  maxSnippetChars?: number;
}

export const ragApi = {
  async chat(params: RagChatParams, signal?: AbortSignal): Promise<RagChatResult> {
    const client = getHttpClient();
    const { data } = await client.post<Record<string, unknown>>(
      "/api/v1/rag/chat",
      {
        question: params.question,
        mode: params.mode ?? "hybrid",
        sources: params.sources,
        top_k: params.topK ?? 5,
        sender: params.sender,
        recipient: params.recipient,
        mailbox: params.mailbox,
        folder: params.folder,
        has_attachments: params.hasAttachments,
        date_from: params.dateFrom,
        date_to: params.dateTo,
        doc_source: params.docSource,
        security_group_ids: params.securityGroupIds ? [...params.securityGroupIds] : undefined,
        history: params.history?.map((h) => ({
          role: h.role,
          content: h.content.slice(0, 4000),
        })),
        previous_citations: params.previousCitations?.map((c) => ({
          citation_id: c.citationId,
          source_type: c.sourceType,
          document_id: c.documentId,
          title: c.title,
          sender: c.sender ?? undefined,
        })),
        enable_task_tools: Boolean(params.enableTaskTools),
      },
      { signal }
    );
    return adaptRagChatResponse(data);
  },

  async chatStream(
    params: RagChatParams,
    handlers: RagStreamHandlers,
    signal?: AbortSignal
  ): Promise<RagChatResult | null> {
    const payload = {
      question: params.question,
      mode: params.mode ?? "hybrid",
      sources: params.sources,
      top_k: params.topK ?? 5,
      sender: params.sender,
      recipient: params.recipient,
      mailbox: params.mailbox,
      folder: params.folder,
      has_attachments: params.hasAttachments,
      date_from: params.dateFrom,
      date_to: params.dateTo,
      doc_source: params.docSource,
      security_group_ids: params.securityGroupIds ? [...params.securityGroupIds] : undefined,
      history: params.history?.map((h) => ({
        role: h.role,
        content: h.content.slice(0, 4000),
      })),
      previous_citations: params.previousCitations?.map((c) => ({
        citation_id: c.citationId,
        source_type: c.sourceType,
        document_id: c.documentId,
        title: c.title,
        sender: c.sender ?? undefined,
      })),
      enable_task_tools: Boolean(params.enableTaskTools),
    };

    const activeMockUser = useSecurityStore.getState().activeMockUser;
    const response = await fetch(`${APP_CONFIG.apiBaseUrl}/api/v1/rag/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(activeMockUser ? { "X-Mock-User-Id": activeMockUser } : {}),
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok || !response.body) {
      let detail = `Streaming request failed (HTTP ${response.status})`;
      try {
        const errJson = (await response.json()) as { detail?: string };
        if (errJson?.detail) detail = errJson.detail;
      } catch {
        // Ignore non-JSON error bodies
      }
      throw new Error(detail);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let finalResult: RagChatResult | null = null;

    const dispatchBlock = (rawBlock: string) => {
      const lines = rawBlock.split(/\r?\n/);
      let eventType = "message";
      const dataLines: string[] = [];

      for (const line of lines) {
        if (!line || line.startsWith(":")) continue;
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }

      if (dataLines.length === 0) return;
      const rawData = dataLines.join("\n");
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        return;
      }

      if (eventType === "status") {
        handlers.onStatus?.({
          stage: String(parsed.stage ?? "thinking"),
          label: String(parsed.label ?? "Working..."),
          model: parsed.model ? String(parsed.model) : undefined,
        });
      } else if (eventType === "trace") {
        handlers.onTrace?.(adaptTraceStep(parsed));
      } else if (eventType === "citations") {
        const list = Array.isArray(parsed.citations)
          ? (parsed.citations as Record<string, unknown>[]).map((c) => adaptCitation(c))
          : [];
        handlers.onCitations?.(list);
      } else if (eventType === "ui_block") {
        handlers.onUiBlock?.(adaptUiBlock(parsed));
      } else if (eventType === "token") {
        const delta = typeof parsed.delta === "string" ? parsed.delta : "";
        if (delta) handlers.onToken?.(delta);
      } else if (eventType === "done") {
        finalResult = adaptRagChatResponse(parsed);
        handlers.onDone?.(finalResult);
      } else if (eventType === "error") {
        const message = String(parsed.message ?? "Agent stream error.");
        handlers.onError?.(message);
        throw new Error(message);
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.indexOf("\n\n");
        while (boundaryIdx !== -1) {
          const block = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);
          dispatchBlock(block);
          boundaryIdx = buffer.indexOf("\n\n");
        }
      }
      if (buffer.trim()) {
        dispatchBlock(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    return finalResult;
  },

  async retrieve(
    params: RagRetrieveParams,
    signal?: AbortSignal
  ): Promise<RagRetrieveResult> {
    const client = getHttpClient();
    const { data } = await client.post<Record<string, unknown>>(
      "/api/v1/rag/retrieve",
      {
        query: params.query,
        mode: params.mode ?? "hybrid",
        sources: params.sources ?? ["email", "doc"],
        top_k: params.topK ?? 5,
        sender: params.sender,
        recipient: params.recipient,
        mailbox: params.mailbox,
        folder: params.folder,
        has_attachments: params.hasAttachments,
        date_from: params.dateFrom,
        date_to: params.dateTo,
        doc_source: params.docSource,
        security_group_ids: params.securityGroupIds ? [...params.securityGroupIds] : undefined,
        max_snippet_chars: params.maxSnippetChars ?? 1200,
      },
      { signal }
    );
    return adaptRagRetrieveResponse(data);
  },
};
