import type { RagSourceType, SearchMode } from "@/config/constants";

export interface RagCitation {
  readonly citationId: string;
  readonly sourceType: RagSourceType;
  readonly sourceSystem: string;
  readonly documentId: string;
  readonly title: string;
  readonly contentSnippet: string;
  readonly score: number;
  readonly sender: string | null;
  readonly recipients: readonly string[];
  readonly sentAt: number | null;
  readonly attachmentNames: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface AgentTraceStep {
  readonly step: number;
  readonly action: string;
  readonly tool: string;
  readonly query: string;
  readonly filters: Readonly<Record<string, unknown>>;
  readonly hitsReturned: number;
  readonly latencyMs: number;
  readonly note: string | null;
}

export type UiBlockType =
  | "analytics_dashboard"
  | "task_table"
  | "task_detail_card"
  | "action_approval"
  | "bulk_triage"
  | "draft_reply";

export interface UiBlockPayload {
  readonly id: string;
  readonly type: UiBlockType;
  readonly title: string;
  readonly data: Record<string, unknown>;
}

export interface RagChatResult {
  readonly question: string;
  readonly answer: string;
  readonly providerUsed: string;
  readonly modelUsed: string;
  readonly citations: readonly RagCitation[];
  readonly agentTrace: readonly AgentTraceStep[];
  readonly uiBlocks?: readonly UiBlockPayload[];
  readonly totalLatencyMs: number;
}

export interface RagRetrieveResult {
  readonly query: string;
  readonly mode: SearchMode;
  readonly sourcesQueried: readonly string[];
  readonly totalCandidates: number;
  readonly latencyMs: number;
  readonly contexts: readonly RagCitation[];
}

export interface ConnectorStatus {
  readonly sourceSystem: string;
  readonly displayName: string;
  readonly recordType: "email" | "document";
  readonly configured: boolean;
  readonly requiredEnvVars: readonly string[];
  readonly postgresCount: number;
  readonly vespaSyncedCount: number;
  readonly supportsFileUpload: boolean;
  readonly supportsJsonIngest: boolean;
  readonly description: string;
}

export interface EmailStatsSummary {
  readonly totalEmails: number;
  readonly vespaSynced: number;
  readonly vespaUnsynced: number;
  readonly emailsWithAttachments: number;
  readonly totalAttachments: number;
  readonly earliestSentAt: string | null;
  readonly latestSentAt: string | null;
  readonly topSenders: readonly { readonly sender: string; readonly count: number }[];
}

export interface BackendMetricsSummary {
  readonly service: string;
  readonly environment: string;
  readonly logLevel: string;
  readonly logFormat: string;
  readonly uptimeSeconds: number;
  readonly totalRequests: number;
  readonly errorRatePct: number;
  readonly avgLatencyMs: number;
  readonly postgresStatus: string;
  readonly vespaStatus: string;
  readonly vespaLatencyMs: number | null;
  readonly routes: Readonly<
    Record<
      string,
      {
        readonly count: number;
        readonly errors: number;
        readonly avgMs: number;
        readonly maxMs: number;
        readonly lastStatus: number;
      }
    >
  >;
}

export interface BackendLogEntry {
  readonly timestamp: string;
  readonly level: string;
  readonly logger: string;
  readonly requestId: string;
  readonly message: string;
}

export interface EmailAttachmentItem {
  readonly id: string;
  readonly filename: string;
  readonly contentType: string;
  readonly attachmentKind: string;
  readonly sizeBytes: number | null;
  readonly extractedText: string | null;
}

export interface EmailDetailRecord {
  readonly id: string;
  readonly sourceSystem: string;
  readonly sourceFile: string;
  readonly messageId: string | null;
  readonly mailbox: string;
  readonly folder: string;
  readonly sender: string;
  readonly recipientsTo: readonly string[];
  readonly recipientsCc: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly sentAt: string | null;
  readonly hasAttachments: boolean;
  readonly attachmentCount: number;
  readonly vespaSynced: boolean;
  readonly attachments: readonly EmailAttachmentItem[];
}
