"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  FilePlus2,
  HardDrive,
  Layers,
  Loader2,
  MemoryStick,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  Sparkles,
  Zap,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import { RecordJsonInspector } from "@/components/sync/record-json-inspector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useHardwareUsage } from "@/hooks/use-hardware-usage";
import {
  useIngestEnronBatch,
  useRunSingleBatch,
  useStartSync,
  useStopSync,
  useSyncStatus,
} from "@/hooks/use-sync-manager";
import { cn, formatNumber } from "@/lib/utils";

function formatEta(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "—";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

const PIPELINE_STAGES = [
  {
    step: "01",
    title: "Raw Sources",
    subtitle: "Enron CSV · Outlook · Exchange · OneDrive · Laserfiche",
    detail: "Emails, MIME attachments, and PDF/DOCX/XLSX files are parsed and normalized into clean UTF-8 text.",
  },
  {
    step: "02",
    title: "PostgreSQL 16 (ACID Store)",
    subtitle: "vespa-poc-db · Disk + WAL",
    detail: "Permanent source of truth. Full bodies, headers JSONB, attachments, and sync flag (vespa_synced = false) are committed here first.",
  },
  {
    step: "03",
    title: "FastAPI Sync Worker",
    subtitle: "vespa-poc-api · Async Batch HTTP",
    detail: "Reads unsynced Postgres rows in batches, strips illegal XML chars, and pushes documents concurrently to Vespa /document/v1/.",
  },
  {
    step: "04",
    title: "Vespa 8 Search Engine",
    subtitle: "vespa-poc-vespa · ONNX + Proton",
    detail: "Vespa embeds text with 768d BGE-base ONNX, updates the in-RAM bfloat16 HNSW graph + disk BM25 index, then Postgres sets vespa_synced = true.",
  },
] as const;

export function SyncDashboard() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [batchSize, setBatchSize] = useState(500);
  const [concurrency, setConcurrency] = useState(4);
  const [confirmFullReindex, setConfirmFullReindex] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const statusQuery = useSyncStatus();
  const hardwareQuery = useHardwareUsage(15_000);
  const startSync = useStartSync();
  const stopSync = useStopSync();
  const singleBatch = useRunSingleBatch();
  const ingestEnron = useIngestEnronBatch();

  const data = mounted ? statusQuery.data : undefined;
  const hw = mounted ? hardwareQuery.data : undefined;

  const isJobRunning = Boolean(data?.job.running);
  const unsyncedTotal =
    (data?.postgres.unsyncedEmails ?? 0) + (data?.postgres.unsyncedDocuments ?? 0);

  const activeError =
    statusQuery.error ||
    startSync.error ||
    stopSync.error ||
    singleBatch.error ||
    ingestEnron.error;

  const pgEmailsTbl = hw?.services.postgres.tables.find((t) => t.table_name === "emails");
  const pgAttachTbl = hw?.services.postgres.tables.find(
    (t) => t.table_name === "email_attachments"
  );
  const pgDocsTbl = hw?.services.postgres.tables.find((t) => t.table_name === "documents");
  const vespaEmailSchema = hw?.services.vespa.schemas.find((s) => s.schema === "email");
  const vespaDocSchema = hw?.services.vespa.schemas.find((s) => s.schema === "doc");

  const handleStartIncremental = async () => {
    setBannerMessage(null);
    setConfirmFullReindex(false);
    const res = await startSync.mutateAsync({
      batchSize,
      concurrency,
      forceFullReindex: false,
    });
    setBannerMessage(res.message);
  };

  const handleFullReindex = async () => {
    if (!confirmFullReindex) {
      setConfirmFullReindex(true);
      return;
    }
    setBannerMessage(null);
    setConfirmFullReindex(false);
    const res = await startSync.mutateAsync({
      batchSize,
      concurrency,
      forceFullReindex: true,
    });
    setBannerMessage(res.message);
  };

  const handleStop = async () => {
    setBannerMessage(null);
    const res = await stopSync.mutateAsync();
    setBannerMessage(res.message);
  };

  const handleSingleBatch = async () => {
    setBannerMessage(null);
    const res = await singleBatch.mutateAsync({ limit: batchSize, concurrency });
    setBannerMessage(
      `Manual batch synced ${String(res.synced_count ?? 0)} emails (${String(
        res.rate_per_sec ?? 0
      )}/sec, remaining: ${String(res.remaining_unsynced ?? 0)}).`
    );
  };

  const handleIngestEnron = async (limit: number) => {
    setBannerMessage(null);
    const res = await ingestEnron.mutateAsync({ limit, autoSync: true });
    setBannerMessage(
      `Ingested ${String(res.ingested_count ?? 0)} Enron emails (rows ${String(
        res.start_row ?? 0
      )}..${String(res.end_row ?? 0)}) and queued Vespa sync.`
    );
  };

  const lastLogLine =
    data?.job.recentLogs && data.job.recentLogs.length > 0
      ? data.job.recentLogs[data.job.recentLogs.length - 1]
      : null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-7">
        <div className="mx-auto max-w-6xl space-y-5 pb-10">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  Sync Manager &amp; Storage Architecture
                </h1>
                {isJobRunning ? (
                  <Badge tone="accent">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Syncing Live
                  </Badge>
                ) : unsyncedTotal === 0 && data ? (
                  <Badge tone="success">
                    <CheckCircle2 className="h-3 w-3" />
                    100% In Sync
                  </Badge>
                ) : data ? (
                  <Badge tone="warning">
                    <AlertTriangle className="h-3 w-3" />
                    {formatNumber(unsyncedTotal)} Pending
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Control PostgreSQL → Vespa synchronization and inspect exactly how records, full
                bodies, vectors, and indexes are stored across both engines.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Link
                href="/hardware"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <HardDrive className="h-3.5 w-3.5" />
                Hardware Monitor
              </Link>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  void statusQuery.refetch();
                  void hardwareQuery.refetch();
                }}
                disabled={statusQuery.isFetching}
                className="h-8 gap-1.5"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", statusQuery.isFetching && "animate-spin")}
                />
                Refresh
              </Button>
            </div>
          </div>

          {activeError ? (
            <ErrorBanner
              title="Sync action error"
              message={activeError.message}
              requestId={activeError.requestId}
              onRetry={() => void statusQuery.refetch()}
            />
          ) : null}

          {bannerMessage ? (
            <div className="flex items-center justify-between rounded-xl border border-border-strong bg-surface-elevated px-4 py-2.5 text-xs text-foreground">
              <span>{bannerMessage}</span>
              <button
                type="button"
                onClick={() => setBannerMessage(null)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {/* Sync Progress & Controls */}
          <section className="space-y-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  PostgreSQL → Vespa Vector Sync
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <span className="font-mono text-2xl font-semibold tabular-nums text-foreground sm:text-3xl">
                    {data ? `${data.syncPercentage.toFixed(1)}%` : "—"}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {data
                      ? `${formatNumber(data.postgres.syncedEmails)} / ${formatNumber(data.postgres.totalEmails)} emails synced`
                      : "Loading..."}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-5 text-right font-mono text-xs tabular-nums">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Throughput</div>
                  <div className="font-semibold text-foreground">
                    {data?.job.ratePerSec ? `${data.job.ratePerSec} /s` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">ETA</div>
                  <div className="font-semibold text-foreground">
                    {formatEta(data?.job.etaSeconds ?? null)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Batches</div>
                  <div className="font-semibold text-foreground">
                    {data?.job.batchesCompleted ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Failed</div>
                  <div
                    className={cn(
                      "font-semibold",
                      (data?.job.failedCount ?? 0) > 0 ? "text-amber-400" : "text-emerald-400"
                    )}
                  >
                    {data?.job.failedCount ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Clean Monochrome Progress Bar */}
            <div className="h-2 w-full overflow-hidden rounded-full bg-background">
              <div
                className="h-full rounded-full bg-foreground transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, data?.syncPercentage ?? 0))}%` }}
              />
            </div>

            {/* Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
              <div className="flex flex-wrap items-center gap-2">
                {isJobRunning ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleStop()}
                    disabled={stopSync.isPending || data?.job.stopRequested}
                    className="gap-1.5 border-amber-500/40 text-amber-300"
                  >
                    <Pause className="h-3.5 w-3.5" />
                    {data?.job.stopRequested ? "Stopping after batch..." : "Pause Sync"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void handleStartIncremental()}
                    disabled={startSync.isPending || unsyncedTotal === 0}
                    className="gap-1.5"
                  >
                    {startSync.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Sync Unsynced ({formatNumber(unsyncedTotal)})
                  </Button>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleSingleBatch()}
                  disabled={isJobRunning || singleBatch.isPending || unsyncedTotal === 0}
                  className="gap-1.5"
                >
                  {singleBatch.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  Run 1 Batch ({batchSize})
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleFullReindex()}
                  disabled={isJobRunning || startSync.isPending}
                  className={cn(
                    "gap-1.5",
                    confirmFullReindex && "border-amber-500/60 bg-amber-500/15 text-amber-300"
                  )}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {confirmFullReindex ? "Click again to confirm Full Re-Index" : "Full Re-Index All"}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <label className="inline-flex items-center gap-1.5">
                  <span>Batch:</span>
                  <select
                    value={batchSize}
                    onChange={(e) => setBatchSize(Number(e.target.value))}
                    disabled={isJobRunning}
                    className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                  >
                    <option value={250}>250</option>
                    <option value={500}>500</option>
                    <option value={1000}>1,000</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span>Workers:</span>
                  <select
                    value={concurrency}
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                    disabled={isJobRunning}
                    className="h-7 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                  >
                    <option value={4}>4</option>
                    <option value={8}>8</option>
                    <option value={16}>16</option>
                  </select>
                </label>
              </div>
            </div>

            {lastLogLine ? (
              <div className="rounded-lg border border-border bg-background/60 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
                Latest update: <span className="text-secondary-foreground">{lastLogLine}</span>
              </div>
            ) : null}
          </section>

          {/* Visual 4-Step Ingestion & Sync Pipeline */}
          <section className="space-y-3 rounded-xl border border-border bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  How Data Moves From Raw Sources → PostgreSQL → Vespa
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  PostgreSQL is always written first so your data is never lost; Vespa holds a
                  rebuildable search-optimized copy.
                </p>
              </div>
              <Badge tone="neutral" className="font-mono">
                Dual-Store Pattern
              </Badge>
            </div>

            <div className="grid gap-3 md:grid-cols-4">
              {PIPELINE_STAGES.map((stage, idx) => (
                <div key={stage.step} className="relative flex flex-col">
                  <div className="flex h-full flex-col justify-between rounded-xl border border-border bg-background/60 p-3.5">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] font-semibold text-muted-foreground">
                          STEP {stage.step}
                        </span>
                        {idx < PIPELINE_STAGES.length - 1 ? (
                          <ArrowRight className="hidden h-3.5 w-3.5 text-muted-foreground md:block" />
                        ) : null}
                      </div>
                      <h3 className="mt-1.5 text-[13px] font-semibold text-foreground">
                        {stage.title}
                      </h3>
                      <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                        {stage.subtitle}
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-secondary-foreground">
                        {stage.detail}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Side-by-Side Storage Blueprint: PostgreSQL vs Vespa */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* LEFT: PostgreSQL Storage Layout */}
            <section className="flex flex-col space-y-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-elevated text-foreground">
                    <Database className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      How PostgreSQL 16 Stores Your Data
                    </h2>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Volume: postgres_data → /var/lib/postgresql/data (Disk · ACID)
                    </p>
                  </div>
                </div>
                <Badge tone="neutral" className="font-mono">
                  {formatBytes(hw?.services.postgres.db_size_bytes)}
                </Badge>
              </div>

              <p className="text-xs leading-relaxed text-secondary-foreground">
                Stores the <strong className="text-foreground">complete, authoritative record</strong>{" "}
                in relational tables with ACID durability. Large email bodies are automatically
                compressed into PostgreSQL <code className="font-mono text-foreground">TOAST</code>{" "}
                pages on disk, while B-tree indexes speed up exact lookups and sync cursors.
              </p>

              {/* Relational Tables Visual Cards */}
              <div className="space-y-2.5">
                {/* emails table */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        public.emails
                      </span>
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                        {formatNumber(data?.postgres.totalEmails ?? 0)} rows
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatBytes(pgEmailsTbl?.total_bytes)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      Heap: {formatBytes(pgEmailsTbl?.heap_bytes)} (headers, sender, sent_at,
                      vespa_synced)
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      TOAST: {formatBytes(pgEmailsTbl?.toast_bytes)} (compressed full body &amp;
                      JSONB)
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      B-Tree Indexes: {formatBytes(pgEmailsTbl?.index_bytes)} (
                      {pgEmailsTbl?.indexes.length ?? 0} indexes)
                    </span>
                  </div>
                </div>

                {/* email_attachments table */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        public.email_attachments
                      </span>
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                        {formatNumber(data?.postgres.totalAttachments ?? 0)} rows
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatBytes(pgAttachTbl?.total_bytes)}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                    FK → emails.id · filename, content_type, sha256, extracted_text (PDF/DOCX/XLSX)
                  </p>
                </div>

                {/* documents table */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        public.documents
                      </span>
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                        {data?.postgres.syncedDocuments ?? 0}/{data?.postgres.totalDocuments ?? 0}{" "}
                        synced
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatBytes(pgDocsTbl?.total_bytes)}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-muted-foreground">
                    OneDrive &amp; Laserfiche files · title, full extracted content, source,
                    doc_metadata
                  </p>
                </div>

                {/* checkpoints table */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      public.ingestion_checkpoints
                    </span>
                    <span className="font-mono text-[11px] text-secondary-foreground">
                      Cursor: row #{formatNumber(data?.postgres.enronCheckpointRow ?? 0)}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                    Tracks incremental CSV/connector resume position so ingestion is idempotent.
                  </p>
                </div>
              </div>

              <div className="mt-auto rounded-lg border border-border bg-surface-elevated/60 px-3 py-2 text-[11px] text-secondary-foreground">
                <strong className="text-foreground">When PostgreSQL is queried at runtime:</strong>{" "}
                Full-body Evidence Drawer inspection, multi-turn follow-ups (
                <code className="font-mono">get_full_records</code>), corpus counts, and re-syncing
                Vespa after schema/model upgrades.
              </div>
            </section>

            {/* RIGHT: Vespa Storage Layout */}
            <section className="flex flex-col space-y-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-elevated text-foreground">
                    <Server className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      How Vespa 8 Stores Your Search Index
                    </h2>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Volume: vespa_data → /opt/vespa/var (Proton C++ · RAM + Disk)
                    </p>
                  </div>
                </div>
                <Badge tone={data?.vespaStatus === "up" ? "success" : "warning"}>
                  {data?.vespaStatus === "up"
                    ? `${formatNumber(data.vespa.liveEmailCount)} emails + ${data.vespa.liveDocCount} docs`
                    : data?.vespaStatus ?? "..."}
                </Badge>
              </div>

              <p className="text-xs leading-relaxed text-secondary-foreground">
                Stores a <strong className="text-foreground">derived, search-optimized copy</strong>{" "}
                split across 3 memory/disk tiers inside the Proton C++ engine (`schema/email` and
                `schema/doc`) so hybrid queries finish in ~15–40 ms.
              </p>

              {/* 3 Storage Tiers Inside Vespa */}
              <div className="space-y-2.5">
                {/* Tier 1: In-RAM HNSW Vectors */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <MemoryStick className="h-3.5 w-3.5 text-muted-foreground" />
                      Tier 1 · In-RAM HNSW Vector Graph
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-foreground">
                      {formatBytes(vespaEmailSchema?.allocated_ram_bytes)} allocated
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-secondary-foreground">
                    embedding: tensor&lt;{data?.vespa.vectorCellType ?? "bfloat16"}&gt;(x[
                    {data?.vespa.vectorDimensions ?? 768}]) · model{" "}
                    {data?.vespa.embeddingModel ?? "BAAI/bge-base-en-v1.5"}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Kept resident in RAM for fast Approximate Nearest Neighbor (ANN) semantic
                    matching (~1.5 KiB/doc in bfloat16 — 50% less RAM than float32).
                  </p>
                </div>

                {/* Tier 2: Disk BM25 Inverted Index */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <HardDrive className="h-3.5 w-3.5 text-muted-foreground" />
                      Tier 2 · Disk BM25 Inverted Index &amp; Doc Summary
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-foreground">
                      {formatBytes(
                        (vespaEmailSchema?.disk_bytes ?? 0) + (vespaDocSchema?.disk_bytes ?? 0)
                      )}{" "}
                      index
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px]">
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      subject (weight 3×)
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      body (weight 2×)
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      attachment_names (2×)
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-secondary-foreground">
                      attachment_text (1.5×)
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Tokenized postings lists stored on disk + Transaction Log (WAL:{" "}
                    {formatBytes(vespaEmailSchema?.wal_bytes)}) for crash recovery.
                  </p>
                </div>

                {/* Tier 3: Filter Attributes & Paged Cold Fields */}
                <div className="rounded-lg border border-border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                      Tier 3 · Fast Filters + Paged Cold Attributes
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      RAM-optimized
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Hot filter attributes (<code className="font-mono text-secondary-foreground">sender</code>,{" "}
                    <code className="font-mono text-secondary-foreground">sent_at</code>,{" "}
                    <code className="font-mono text-secondary-foreground">has_attachments</code>)
                    stay fast for YQL filtering; cold metadata spills to disk via{" "}
                    <code className="font-mono text-secondary-foreground">attribute: paged</code>:
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {(data?.vespa.pagedAttributes ?? []).map((attr) => (
                      <code
                        key={attr}
                        className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground"
                      >
                        {attr}
                      </code>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-auto rounded-lg border border-border bg-surface-elevated/60 px-3 py-2 text-[11px] text-secondary-foreground">
                <strong className="text-foreground">When Vespa is queried at runtime:</strong> Every
                live search in Chat &amp; Explorer runs against Vespa first (BM25 + HNSW + Global
                RRF + folder deduplication). It can be wiped &amp; rebuilt anytime from PostgreSQL.
              </div>
            </section>
          </div>

          {/* Live Single-Record Postgres JSON vs Vespa Document Payload Inspector */}
          <RecordJsonInspector />

          {/* Compact Footer Row: Active AI Stack + Quick Enron Ingest */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-border bg-surface p-4 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Cpu className="h-3.5 w-3.5 text-muted-foreground" />
                  Active AI &amp; Retrieval Model Stack
                </span>
                <Badge tone="accent" className="font-mono">
                  {data?.models.llmProvider || "—"}
                </Badge>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-background/60 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Agent &amp; Answer LLM
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-medium text-foreground">
                    {data?.models.llmModel || "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background/60 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    768d Embedder (ONNX)
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-medium text-foreground">
                    {data?.models.embeddingModel || "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background/60 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Cross-Encoder Reranker
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-medium text-foreground">
                    {data?.models.rerankerModel || "—"}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4">
              <div>
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                  Load More Enron CSV Rows
                </span>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Streams next incremental batch from{" "}
                  <code className="font-mono">/data/enron/emails.csv</code> into PostgreSQL and
                  auto-queues Vespa sync.
                </p>
              </div>
              <div className="mt-3 flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleIngestEnron(1000)}
                  disabled={ingestEnron.isPending}
                  className="flex-1 gap-1"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  +1,000
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleIngestEnron(5000)}
                  disabled={ingestEnron.isPending}
                  className="flex-1 gap-1"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  +5,000
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
