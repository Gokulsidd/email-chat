import type {
  BackendLogEntry,
  BackendMetricsSummary,
  ConnectorStatus,
  EmailDetailRecord,
  EmailStatsSummary,
} from "@/services/adapters/types";

export function adaptConnectorList(raw: Record<string, unknown>): ConnectorStatus[] {
  const list = Array.isArray(raw.connectors) ? raw.connectors : [];
  return list.map((item) => {
    const r = item as Record<string, unknown>;
    return {
      sourceSystem: String(r.source_system ?? ""),
      displayName: String(r.display_name ?? ""),
      recordType: r.record_type === "document" ? "document" : "email",
      configured: Boolean(r.configured),
      requiredEnvVars: Array.isArray(r.required_env_vars)
        ? (r.required_env_vars as string[])
        : [],
      postgresCount: Number(r.postgres_count ?? 0),
      vespaSyncedCount: Number(r.vespa_synced_count ?? 0),
      supportsFileUpload: Boolean(r.supports_file_upload ?? true),
      supportsJsonIngest: Boolean(r.supports_json_ingest ?? true),
      description: String(r.description ?? ""),
    };
  });
}

export function adaptEmailStats(raw: Record<string, unknown>): EmailStatsSummary {
  const topSenders = Array.isArray(raw.top_senders)
    ? (raw.top_senders as { sender?: string; count?: number }[]).map((s) => ({
        sender: String(s.sender ?? ""),
        count: Number(s.count ?? 0),
      }))
    : [];

  return {
    totalEmails: Number(raw.total_emails ?? 0),
    vespaSynced: Number(raw.vespa_synced ?? 0),
    vespaUnsynced: Number(raw.vespa_unsynced ?? 0),
    emailsWithAttachments: Number(raw.emails_with_attachments ?? 0),
    totalAttachments: Number(raw.total_attachments ?? 0),
    earliestSentAt: (raw.earliest_sent_at as string | null) ?? null,
    latestSentAt: (raw.latest_sent_at as string | null) ?? null,
    topSenders,
  };
}

export function adaptEmailDetail(raw: Record<string, unknown>): EmailDetailRecord {
  const attachments = Array.isArray(raw.attachments)
    ? (raw.attachments as Record<string, unknown>[]).map((a) => ({
        id: String(a.id ?? ""),
        filename: String(a.filename ?? ""),
        contentType: String(a.content_type ?? "application/octet-stream"),
        attachmentKind: String(a.attachment_kind ?? "inline_reference"),
        sizeBytes: typeof a.size_bytes === "number" ? a.size_bytes : null,
        extractedText: typeof a.extracted_text === "string" ? a.extracted_text : null,
      }))
    : [];

  return {
    id: String(raw.id ?? ""),
    sourceSystem: String(raw.source_system ?? "enron_csv"),
    sourceFile: String(raw.source_file ?? ""),
    messageId: typeof raw.message_id === "string" ? raw.message_id : null,
    mailbox: String(raw.mailbox ?? ""),
    folder: String(raw.folder ?? ""),
    sender: String(raw.sender ?? ""),
    recipientsTo: Array.isArray(raw.recipients_to) ? (raw.recipients_to as string[]) : [],
    recipientsCc: Array.isArray(raw.recipients_cc) ? (raw.recipients_cc as string[]) : [],
    subject: String(raw.subject ?? ""),
    body: String(raw.body ?? ""),
    sentAt: typeof raw.sent_at === "string" ? raw.sent_at : null,
    hasAttachments: Boolean(raw.has_attachments),
    attachmentCount: Number(raw.attachment_count ?? 0),
    vespaSynced: Boolean(raw.vespa_synced),
    attachments,
  };
}

export function adaptBackendMetrics(raw: Record<string, unknown>): BackendMetricsSummary {
  const http = (raw.http_metrics as Record<string, unknown>) ?? {};
  const deps = (raw.dependencies as Record<string, unknown>) ?? {};
  const rawRoutes = (http.routes as Record<string, Record<string, unknown>>) ?? {};

  const routes: Record<
    string,
    { count: number; errors: number; avgMs: number; maxMs: number; lastStatus: number }
  > = {};
  for (const [k, v] of Object.entries(rawRoutes)) {
    routes[k] = {
      count: Number(v.count ?? 0),
      errors: Number(v.errors ?? 0),
      avgMs: Number(v.avg_ms ?? 0),
      maxMs: Number(v.max_ms ?? 0),
      lastStatus: Number(v.last_status ?? 200),
    };
  }

  return {
    service: String(raw.service ?? "Vespa Postgres POC"),
    environment: String(raw.environment ?? "development"),
    logLevel: String(raw.log_level ?? "INFO"),
    logFormat: String(raw.log_format ?? "pretty"),
    uptimeSeconds: Number(http.uptime_seconds ?? 0),
    totalRequests: Number(http.total_requests ?? 0),
    errorRatePct: Number(http.error_rate_pct ?? 0),
    avgLatencyMs: Number(http.avg_latency_ms ?? 0),
    postgresStatus: String(deps.postgres ?? "unknown"),
    vespaStatus: String(deps.vespa ?? "unknown"),
    vespaLatencyMs: typeof deps.vespa_latency_ms === "number" ? deps.vespa_latency_ms : null,
    routes,
  };
}

export function adaptBackendLogs(raw: Record<string, unknown>): BackendLogEntry[] {
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  return entries.map((item) => {
    const e = item as Record<string, unknown>;
    return {
      timestamp: String(e.timestamp ?? ""),
      level: String(e.level ?? "INFO"),
      logger: String(e.logger ?? ""),
      requestId: String(e.request_id ?? "-"),
      message: String(e.message ?? ""),
    };
  });
}
