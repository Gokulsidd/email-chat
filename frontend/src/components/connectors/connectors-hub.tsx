"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Database,
  Eye,
  FilePlus2,
  FileText,
  FileUp,
  Loader2,
  Mail,
  Plug,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ConnectorSource } from "@/config/constants";
import {
  useConnectorList,
  useDeleteEnterpriseDocument,
  useEnterpriseDocuments,
  useIngestQuickDocument,
  useUploadConnectorFile,
} from "@/hooks/use-connectors";
import { useIngestEnronBatch, useSyncStatus } from "@/hooks/use-sync-manager";
import { cn, formatNumber } from "@/lib/utils";
import type {
  ConnectorUploadResult,
  EnterpriseDocumentItem,
} from "@/services/domains/connectors.api";

const UPLOAD_TARGETS: readonly {
  readonly id: ConnectorSource;
  readonly label: string;
  readonly accepts: string;
  readonly hint: string;
}[] = [
  {
    id: "onedrive",
    label: "OneDrive",
    accepts: ".pdf,.docx,.xlsx,.txt,.csv,.md,.json",
    hint: "Policies, spreadsheets, PDFs → Vespa schema/doc",
  },
  {
    id: "laserfiche",
    label: "Laserfiche",
    accepts: ".pdf,.docx,.xlsx,.txt,.csv,.md,.json",
    hint: "Contracts, MSAs, ECM records → Vespa schema/doc",
  },
  {
    id: "outlook",
    label: "Outlook",
    accepts: ".eml,.pdf,.docx,.xlsx,.txt",
    hint: "RFC-2822 .eml files + attachments → Vespa schema/email",
  },
  {
    id: "exchange",
    label: "Exchange",
    accepts: ".eml,.pdf,.docx,.xlsx,.txt",
    hint: "Exchange archive .eml exports → Vespa schema/email",
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

function formatIsoShort(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConnectorsHub() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Upload Studio state
  const [studioTab, setStudioTab] = useState<"upload" | "note">("upload");
  const [uploadSource, setUploadSource] = useState<ConnectorSource>("onedrive");
  const [customTitle, setCustomTitle] = useState("");
  const [chunkSize, setChunkSize] = useState(1200);
  const [chunkOverlap, setChunkOverlap] = useState(200);
  const [syncToVespa, setSyncToVespa] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [recentUploads, setRecentUploads] = useState<ConnectorUploadResult[]>([]);
  const [banner, setBanner] = useState<string | null>(null);

  // Quick Note / JSON push state
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");

  // Documents Browser state
  const [docFilter, setDocFilter] = useState<string>("all");
  const [previewDoc, setPreviewDoc] = useState<EnterpriseDocumentItem | null>(null);

  const connectorsQuery = useConnectorList();
  const docsQuery = useEnterpriseDocuments(docFilter);
  const syncQuery = useSyncStatus();
  const uploadMutation = useUploadConnectorFile();
  const ingestNoteMutation = useIngestQuickDocument();
  const deleteDocMutation = useDeleteEnterpriseDocument();
  const ingestEnronMutation = useIngestEnronBatch();

  const connectors = mounted ? (connectorsQuery.data ?? []) : [];
  const docsData = mounted ? docsQuery.data : undefined;
  const syncData = mounted ? syncQuery.data : undefined;

  const activeTargetSpec =
    UPLOAD_TARGETS.find((t) => t.id === uploadSource) ?? UPLOAD_TARGETS[0];

  const activeError =
    connectorsQuery.error ||
    uploadMutation.error ||
    ingestNoteMutation.error ||
    deleteDocMutation.error ||
    ingestEnronMutation.error;

  const handleFilesSelected = async (files: FileList | File[]) => {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    setBanner(null);

    const results: ConnectorUploadResult[] = [];
    for (const file of fileArray) {
      const res = await uploadMutation.mutateAsync({
        sourceSystem: uploadSource,
        file,
        title: fileArray.length === 1 && customTitle.trim() ? customTitle.trim() : undefined,
        chunkSize,
        chunkOverlap,
        syncToVespa,
      });
      results.push(res);
    }

    setRecentUploads((prev) => [...results.reverse(), ...prev].slice(0, 12));
    setCustomTitle("");
    const totalChunks = results.reduce((acc, r) => acc + r.chunksCreated, 0);
    const totalSynced = results.reduce((acc, r) => acc + r.vespaSynced, 0);
    setBanner(
      `Ingested ${results.length} file${results.length === 1 ? "" : "s"} into ${uploadSource} (${totalChunks} chunk${totalChunks === 1 ? "" : "s"} in PostgreSQL, ${totalSynced} synced to Vespa 768d HNSW).`
    );
  };

  const handleQuickNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    setBanner(null);

    const res = await ingestNoteMutation.mutateAsync({
      sourceSystem: uploadSource,
      title: noteTitle,
      content: noteContent,
      chunkLongDocuments: true,
      chunkSize,
      chunkOverlap,
      syncToVespa,
    });
    setNoteTitle("");
    setNoteContent("");
    setBanner(
      `Stored "${noteTitle.trim()}" in ${res.sourceSystem} (${res.ingestedDocuments} doc chunk(s), ${res.vespaSynced} synced to Vespa).`
    );
  };

  const handleEnronBatch = async (limit: number) => {
    setBanner(null);
    const res = await ingestEnronMutation.mutateAsync({ limit, autoSync: true });
    setBanner(
      `Ingested ${String(res.ingested_count ?? 0)} Enron emails (rows ${String(
        res.start_row ?? 0
      )}..${String(res.end_row ?? 0)}) into PostgreSQL and triggered Vespa sync.`
    );
  };

  const handleDeleteDoc = async (doc: EnterpriseDocumentItem) => {
    setBanner(null);
    await deleteDocMutation.mutateAsync(doc.id);
    if (previewDoc?.id === doc.id) setPreviewDoc(null);
    setBanner(`Deleted "${doc.title}" from PostgreSQL and Vespa.`);
  };

  const totalPgRecords = connectors.reduce((sum, c) => sum + c.postgresCount, 0);
  const totalVespaRecords = connectors.reduce((sum, c) => sum + c.vespaSyncedCount, 0);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-7">
        <div className="mx-auto max-w-6xl space-y-5 pb-10">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  Enterprise Connectors &amp; Upload Hub
                </h1>
                <Badge tone="neutral" className="font-mono">
                  {connectors.length || 5} sources
                </Badge>
                <Badge tone="neutral" className="font-mono">
                  {formatNumber(totalVespaRecords)} / {formatNumber(totalPgRecords)} synced
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Inspect connected data pipelines (OneDrive, Laserfiche, Outlook, Exchange, Enron),
                drag-and-drop binary files for extraction &amp; chunking, and manage ingested
                enterprise documents.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Link
                href="/sync"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <Database className="h-3.5 w-3.5" />
                Sync Manager
              </Link>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  void connectorsQuery.refetch();
                  void docsQuery.refetch();
                  void syncQuery.refetch();
                }}
                disabled={connectorsQuery.isFetching}
                className="h-8 gap-1.5"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", connectorsQuery.isFetching && "animate-spin")}
                />
                Refresh
              </Button>
            </div>
          </div>

          {activeError ? (
            <ErrorBanner
              title="Connector action failed"
              message={activeError.message}
              requestId={activeError.requestId}
              onRetry={() => void connectorsQuery.refetch()}
            />
          ) : null}

          {banner ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border-strong bg-surface-elevated px-4 py-2.5 text-xs text-foreground">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                {banner}
              </span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {/* 5 Live Enterprise Connector Cards */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Registered Enterprise Pipelines (GET /api/v1/connectors)
              </h2>
              <span className="font-mono text-[11px] text-muted-foreground">
                Enron CSV cursor: row #{formatNumber(syncData?.postgres.enronCheckpointRow ?? 0)}
              </span>
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {connectors.map((conn) => {
                const syncPct =
                  conn.postgresCount > 0
                    ? Math.round((conn.vespaSyncedCount / conn.postgresCount) * 100)
                    : 100;
                const isUploadable = conn.sourceSystem !== "enron_csv";
                const isSelectedTarget = uploadSource === conn.sourceSystem;

                return (
                  <div
                    key={conn.sourceSystem}
                    className={cn(
                      "flex flex-col justify-between rounded-xl border bg-surface p-4 transition-colors",
                      isSelectedTarget ? "border-border-strong" : "border-border"
                    )}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface-elevated text-foreground">
                            {conn.recordType === "email" ? (
                              <Mail className="h-3.5 w-3.5" />
                            ) : (
                              <FileText className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <h3 className="truncate text-[13px] font-semibold text-foreground">
                              {conn.displayName}
                            </h3>
                            <p className="font-mono text-[10px] text-muted-foreground">
                              {conn.sourceSystem} · {conn.recordType}
                            </p>
                          </div>
                        </div>

                        <Badge tone={conn.configured ? "success" : "neutral"}>
                          {conn.configured ? "Connected" : "Upload Ready"}
                        </Badge>
                      </div>

                      <p className="text-[11px] leading-relaxed text-secondary-foreground">
                        {conn.description}
                      </p>

                      {/* Postgres vs Vespa Sync Bar */}
                      <div className="space-y-1">
                        <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                          <span className="text-muted-foreground">
                            PG {formatNumber(conn.postgresCount)} · Vespa{" "}
                            <span className="text-foreground">
                              {formatNumber(conn.vespaSyncedCount)}
                            </span>
                          </span>
                          <span className="text-secondary-foreground">{syncPct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-background">
                          <div
                            className="h-full rounded-full bg-foreground/75 transition-all"
                            style={{ width: `${Math.min(100, syncPct)}%` }}
                          />
                        </div>
                      </div>

                      {/* Required Env Vars */}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {conn.requiredEnvVars.map((envVar) => (
                          <code
                            key={envVar}
                            className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground"
                          >
                            {envVar}
                          </code>
                        ))}
                      </div>
                    </div>

                    {/* Card Footer Actions */}
                    <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border pt-3">
                      {isUploadable ? (
                        <Button
                          type="button"
                          variant={isSelectedTarget ? "primary" : "secondary"}
                          size="sm"
                          onClick={() => {
                            setUploadSource(conn.sourceSystem as ConnectorSource);
                            setStudioTab("upload");
                          }}
                          className="h-7 w-full gap-1.5 text-xs"
                        >
                          <Upload className="h-3 w-3" />
                          {isSelectedTarget ? "Selected in Upload Studio" : "Upload to Connector"}
                        </Button>
                      ) : (
                        <div className="flex w-full gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleEnronBatch(1000)}
                            disabled={ingestEnronMutation.isPending}
                            className="h-7 flex-1 gap-1 text-xs"
                          >
                            <FilePlus2 className="h-3 w-3" />
                            +1,000
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleEnronBatch(5000)}
                            disabled={ingestEnronMutation.isPending}
                            className="h-7 flex-1 gap-1 text-xs"
                          >
                            <FilePlus2 className="h-3 w-3" />
                            +5,000
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Binary File Upload & Quick Ingest Studio */}
          <section className="rounded-xl border border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Ingestion Studio — Binary Upload &amp; Direct Push
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Extracts text (`pypdf`, `python-docx`, `openpyxl`, `rfc822_eml`), chunks long
                  files, persists to PostgreSQL, and computes 768d `bfloat16` Vespa vectors.
                </p>
              </div>

              <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => setStudioTab("upload")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer",
                    studioTab === "upload"
                      ? "bg-surface-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Binary File Upload
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab("note")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer",
                    studioTab === "note"
                      ? "bg-surface-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Plug className="h-3.5 w-3.5" />
                  Quick Document Push
                </button>
              </div>
            </div>

            {/* Target Connector Selector + Chunking Options */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-muted-foreground">Target:</span>
                {UPLOAD_TARGETS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setUploadSource(t.id)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                      uploadSource === t.id
                        ? "border-border-strong bg-surface-elevated text-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <label className="inline-flex items-center gap-1.5">
                  <span>Chunk:</span>
                  <select
                    value={chunkSize}
                    onChange={(e) => setChunkSize(Number(e.target.value))}
                    className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                  >
                    <option value={600}>600 chars</option>
                    <option value={1200}>1,200 chars</option>
                    <option value={2400}>2,400 chars</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span>Overlap:</span>
                  <select
                    value={chunkOverlap}
                    onChange={(e) => setChunkOverlap(Number(e.target.value))}
                    className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                  >
                    <option value={100}>100</option>
                    <option value={200}>200</option>
                    <option value={400}>400</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5 text-secondary-foreground">
                  <input
                    type="checkbox"
                    checked={syncToVespa}
                    onChange={(e) => setSyncToVespa(e.target.checked)}
                  />
                  Auto-sync to Vespa
                </label>
              </div>
            </div>

            {studioTab === "upload" ? (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Optional custom document title (defaults to filename)"
                    className="h-8 min-w-[260px] flex-1 rounded-md border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                  />
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {activeTargetSpec.hint}
                  </span>
                </div>

                {/* Drag & Drop Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files?.length) {
                      void handleFilesSelected(e.dataTransfer.files);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={cn(
                    "flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors cursor-pointer",
                    isDragging
                      ? "border-foreground bg-surface-elevated"
                      : "border-border-strong bg-background/50 hover:bg-surface-hover/50"
                  )}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={activeTargetSpec.accepts}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleFilesSelected(e.target.files);
                        e.target.value = "";
                      }
                    }}
                    className="hidden"
                  />
                  {uploadMutation.isPending ? (
                    <div className="flex items-center gap-2 text-xs text-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Extracting text, chunking, storing in PostgreSQL &amp; syncing to Vespa...
                    </div>
                  ) : (
                    <>
                      <Upload className="h-5 w-5 text-muted-foreground" />
                      <p className="mt-2 text-xs font-medium text-foreground">
                        Drop files here or click to browse ({activeTargetSpec.label})
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                        Supported: .pdf, .docx, .xlsx, .txt, .csv, .md, .json, .eml · Max 25 MB/file
                      </p>
                    </>
                  )}
                </div>

                {/* Recent Extraction Receipts */}
                {recentUploads.length > 0 ? (
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background/60">
                    {recentUploads.map((item) => (
                      <div
                        key={`${item.sha256}-${item.filename}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span className="truncate font-mono font-medium text-foreground">
                            {item.filename}
                          </span>
                          <Badge tone="neutral" className="font-mono">
                            {item.sourceSystem}
                          </Badge>
                          <Badge tone="neutral" className="font-mono">
                            {String(item.extractionMetadata.extractor ?? item.recordType)}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                          <span>{formatBytes(item.sizeBytes)}</span>
                          <span>{formatNumber(item.extractedCharCount)} chars</span>
                          <span>
                            {item.chunksCreated} chunk{item.chunksCreated === 1 ? "" : "s"}
                          </span>
                          <span className="text-emerald-400">
                            {item.vespaSynced} Vespa synced
                          </span>
                          <span>sha {item.sha256.slice(0, 8)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <form onSubmit={handleQuickNoteSubmit} className="mt-4 space-y-3">
                <input
                  type="text"
                  required
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Document title (e.g., Q4 Cloud Security Policy)"
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
                <textarea
                  required
                  rows={4}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Paste enterprise policy text, contract excerpt, or meeting notes to store in PostgreSQL & embed into Vespa..."
                  className="w-full rounded-lg border border-border bg-background p-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    POST /api/v1/connectors/{uploadSource}/ingest
                  </span>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={ingestNoteMutation.isPending}
                    className="gap-1.5"
                  >
                    {ingestNoteMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FilePlus2 className="h-3.5 w-3.5" />
                    )}
                    Ingest &amp; Sync Document
                  </Button>
                </div>
              </form>
            )}
          </section>

          {/* Ingested Enterprise Documents Browser */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  Ingested Enterprise Documents ({docsData?.total ?? 0})
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Live rows from <code className="font-mono">public.documents</code> (OneDrive,
                  Laserfiche, manual uploads). Deleting cascades to both PostgreSQL and Vespa.
                </p>
              </div>

              <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                {["all", "onedrive", "laserfiche", "outlook", "exchange"].map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setDocFilter(src)}
                    className={cn(
                      "rounded px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer",
                      docFilter === src
                        ? "bg-surface-elevated font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {src}
                  </button>
                ))}
              </div>
            </div>

            {docsQuery.isPending ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                Loading enterprise documents...
              </div>
            ) : !docsData || docsData.items.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                No documents found for filter <code className="font-mono">{docFilter}</code>. Drop
                a PDF, DOCX, or XLSX file in the Upload Studio above to ingest one.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {docsData.items.map((doc) => {
                  const isOpen = previewDoc?.id === doc.id;
                  return (
                    <div key={doc.id}>
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-surface-hover/40">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-medium text-foreground">
                              {doc.title}
                            </span>
                            <Badge tone="neutral" className="font-mono">
                              {doc.source}
                            </Badge>
                            <Badge tone={doc.vespaSynced ? "success" : "warning"}>
                              {doc.vespaSynced ? "Vespa Synced" : "Pending Sync"}
                            </Badge>
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                            {formatNumber(doc.content.length)} chars ·{" "}
                            {formatIsoShort(doc.createdAt)} · id {doc.id.slice(0, 8)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setPreviewDoc(isOpen ? null : doc)}
                            className="h-7 gap-1 text-xs"
                          >
                            <Eye className="h-3 w-3" />
                            {isOpen ? "Hide" : "Preview"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDeleteDoc(doc)}
                            disabled={deleteDocMutation.isPending}
                            aria-label={`Delete ${doc.title}`}
                            className="h-7 px-2 text-muted-foreground hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      {isOpen ? (
                        <div className="border-t border-border/70 bg-background/60 px-4 py-3">
                          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-secondary-foreground">
                            {doc.content}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
