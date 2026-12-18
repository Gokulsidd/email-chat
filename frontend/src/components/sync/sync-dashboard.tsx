"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  FilePlus2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  useIngestEnronBatch,
  useRunSingleBatch,
  useStartSync,
  useStopSync,
  useSyncStatus,
} from "@/hooks/use-sync-manager";
import { cn } from "@/lib/utils";

function formatEta(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "—";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function SyncDashboard() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [batchSize, setBatchSize] = useState(500);
  const [concurrency, setConcurrency] = useState(8);
  const [confirmFullReindex, setConfirmFullReindex] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const statusQuery = useSyncStatus();
  const startSync = useStartSync();
  const stopSync = useStopSync();
  const singleBatch = useRunSingleBatch();
  const ingestEnron = useIngestEnronBatch();

  const data = mounted ? statusQuery.data : undefined;
  const isJobRunning = Boolean(data?.job.running);
  const unsyncedTotal =
    (data?.postgres.unsyncedEmails ?? 0) + (data?.postgres.unsyncedDocuments ?? 0);

  const activeError =
    statusQuery.error ||
    startSync.error ||
    stopSync.error ||
    singleBatch.error ||
    ingestEnron.error;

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
      )}..${String(res.end_row ?? 0)}) and triggered Vespa sync.`
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl space-y-6">
          {/* Page Header */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                  Sync Manager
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
                    {unsyncedTotal.toLocaleString()} Pending
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Control PostgreSQL → Vespa embedding synchronization, monitor parity, and ingest
                new batches directly from the UI.
              </p>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void statusQuery.refetch()}
              disabled={statusQuery.isFetching}
              className="gap-1.5"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", statusQuery.isFetching && "animate-spin")}
              />
              Refresh
            </Button>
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
            <div className="flex items-center justify-between rounded-xl border border-accent/30 bg-accent/10 px-4 py-2.5 text-xs text-foreground">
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

          {/* Hero Progress & Controls Card */}
          <div className="space-y-5 rounded-2xl border border-border bg-surface p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  PostgreSQL → Vespa Vector Sync Progress
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-semibold tabular-nums text-foreground">
                    {data ? `${data.syncPercentage.toFixed(1)}%` : "—"}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {data
                      ? `${data.postgres.syncedEmails.toLocaleString()} / ${data.postgres.totalEmails.toLocaleString()} emails`
                      : "Loading..."}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-right font-mono text-xs tabular-nums">
                <div>
                  <div className="text-[10px] uppercase text-muted-foreground">Throughput</div>
                  <div className="font-semibold text-foreground">
                    {data?.job.ratePerSec ? `${data.job.ratePerSec} emails/s` : "—"}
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

            {/* Progress Bar */}
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-background">
              <div
                className="gemini-spark h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, data?.syncPercentage ?? 0))}%` }}
              />
            </div>

            {/* Action Controls Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center gap-2">
                {isJobRunning ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => void handleStop()}
                    disabled={stopSync.isPending || data?.job.stopRequested}
                    className="gap-1.5 border-amber-500/40 text-amber-300"
                  >
                    <Pause className="h-4 w-4" />
                    {data?.job.stopRequested ? "Stopping after batch..." : "Pause Sync"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => void handleStartIncremental()}
                    disabled={startSync.isPending || unsyncedTotal === 0}
                    className="gap-1.5"
                  >
                    {startSync.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                    Sync Unsynced ({unsyncedTotal.toLocaleString()})
                  </Button>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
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
                  size="md"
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

              {/* Batch Tuning */}
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <label className="inline-flex items-center gap-1.5">
                  <span>Batch:</span>
                  <select
                    value={batchSize}
                    onChange={(e) => setBatchSize(Number(e.target.value))}
                    disabled={isJobRunning}
                    className="h-8 rounded-lg border border-border bg-background px-2 font-mono text-xs text-foreground"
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
                    className="h-8 rounded-lg border border-border bg-background px-2 font-mono text-xs text-foreground"
                  >
                    <option value={4}>4</option>
                    <option value={8}>8</option>
                    <option value={16}>16</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          {/* Parity & Active Models Grid */}
          <div className="grid gap-4 lg:grid-cols-3">
            {/* PostgreSQL Source of Truth */}
            <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Database className="h-4 w-4 text-sky-400" />
                  PostgreSQL (Source of Truth)
                </span>
                <Badge tone="neutral">ACID DB</Badge>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Total Emails</dt>
                  <dd className="font-mono font-semibold tabular-nums">
                    {data?.postgres.totalEmails.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Marked Synced</dt>
                  <dd className="font-mono text-emerald-400 tabular-nums">
                    {data?.postgres.syncedEmails.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Unsynced Queue</dt>
                  <dd className="font-mono text-amber-400 tabular-nums">
                    {data?.postgres.unsyncedEmails.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Attachments Extracted</dt>
                  <dd className="font-mono tabular-nums">
                    {data?.postgres.totalAttachments.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Enterprise Docs</dt>
                  <dd className="font-mono tabular-nums">
                    {data?.postgres.syncedDocuments ?? 0} / {data?.postgres.totalDocuments ?? 0}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Enron CSV Row Cursor</dt>
                  <dd className="font-mono tabular-nums">
                    row #{data?.postgres.enronCheckpointRow.toLocaleString() ?? 0}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Vespa Derived Search Index */}
            <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Sparkles className="h-4 w-4 text-emerald-400" />
                  Vespa 8 (Live Search Index)
                </span>
                <Badge tone={data?.vespaStatus === "up" ? "success" : "warning"}>
                  {data?.vespaStatus ?? "..."}
                </Badge>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Live Indexed Emails</dt>
                  <dd className="font-mono font-semibold tabular-nums">
                    {data?.vespa.liveEmailCount.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Live Indexed Docs</dt>
                  <dd className="font-mono tabular-nums">
                    {data?.vespa.liveDocCount.toLocaleString() ?? "—"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Vector Tensor</dt>
                  <dd className="font-mono text-sky-400">
                    {data?.vespa.vectorDimensions ?? 768}d {data?.vespa.vectorCellType ?? "bfloat16"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-muted-foreground">Paged Cold Fields</dt>
                  <dd className="truncate font-mono text-[11px] text-secondary-foreground">
                    {data?.vespa.pagedAttributes.join(", ") || "—"}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Active AI Stack + Quick Enron Ingest */}
            <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-border bg-surface p-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                    <Cpu className="h-4 w-4 text-indigo-400" />
                    Active AI Models
                  </span>
                  <Badge tone="accent">{data?.models.llmProvider || "ollama"}</Badge>
                </div>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Tool &amp; Chat LLM</dt>
                    <dd className="truncate font-mono font-semibold text-foreground">
                      {data?.models.llmModel || "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Embedder</dt>
                    <dd className="truncate font-mono text-[11px] text-sky-400">
                      {data?.models.embeddingModel || "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Reranker</dt>
                    <dd className="truncate font-mono text-[11px] text-emerald-400">
                      {data?.models.rerankerModel || "—"}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="border-t border-border pt-3">
                <p className="mb-2 text-[11px] text-muted-foreground">
                  Load More Enron CSV Emails → Postgres + Auto-Sync
                </p>
                <div className="flex gap-2">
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

          {/* Live Sync Log Console */}
          <div className="rounded-2xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                <Terminal className="h-3.5 w-3.5 text-accent" />
                Live Sync Activity Log
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {data?.job.jobId ? `job ${data.job.jobId} (${data.job.mode})` : "idle"}
              </span>
            </div>
            <div className="max-h-64 overflow-y-auto bg-background/70 p-4 font-mono text-[11px] leading-relaxed text-secondary-foreground">
              {data?.job.recentLogs && data.job.recentLogs.length > 0 ? (
                data.job.recentLogs.map((line, i) => (
                  <div key={`${i}-${line.slice(0, 18)}`} className="py-0.5">
                    {line}
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground">
                  No UI-triggered sync batches yet. Click &ldquo;Sync Unsynced&rdquo; or &ldquo;Run
                  1 Batch&rdquo; above to watch live batch commits here.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
