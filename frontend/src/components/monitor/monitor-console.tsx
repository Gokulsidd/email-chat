"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Cpu,
  Filter,
  Gauge,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useMonitorLogs, useMonitorMetrics } from "@/hooks/use-monitor";
import { copyTextSafely } from "@/lib/security-utils";
import { cn, formatLatency, formatNumber } from "@/lib/utils";

type PollMode = "3s" | "10s" | "paused";
const LOG_LEVELS = ["ALL", "DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] as const;

function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return "0s";
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function formatLogTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19);
  return d.toLocaleTimeString(undefined, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function levelBadgeClass(level: string): string {
  switch (level.toUpperCase()) {
    case "ERROR":
    case "CRITICAL":
      return "border-rose-500/35 bg-rose-500/10 text-rose-400";
    case "WARNING":
      return "border-amber-500/35 bg-amber-500/10 text-amber-400";
    case "DEBUG":
      return "border-border bg-background text-muted-foreground";
    default:
      return "border-border bg-surface-elevated text-secondary-foreground";
  }
}

export function MonitorConsole() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [pollMode, setPollMode] = useState<PollMode>("3s");
  const [level, setLevel] = useState<string>("ALL");
  const [loggerContains, setLoggerContains] = useState("");
  const [requestId, setRequestId] = useState("");
  const [logLimit, setLogLimit] = useState(100);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const intervalMs = pollMode === "3s" ? 3_000 : pollMode === "10s" ? 10_000 : false;

  const metricsQuery = useMonitorMetrics(intervalMs);
  const logsQuery = useMonitorLogs(
    {
      level: level === "ALL" ? undefined : level,
      loggerContains: loggerContains.trim() || undefined,
      requestId: requestId.trim() || undefined,
      limit: logLimit,
    },
    intervalMs
  );

  const metrics = mounted ? metricsQuery.data : undefined;
  const logs = mounted ? (logsQuery.data ?? []) : [];

  const routeRows = useMemo(() => {
    if (!metrics?.routes) return [];
    return Object.entries(metrics.routes)
      .map(([route, stats]) => ({ route, ...stats }))
      .sort((a, b) => b.count - a.count);
  }, [metrics?.routes]);

  const maxAvgMs = useMemo(
    () => Math.max(1, ...routeRows.map((r) => r.avgMs)),
    [routeRows]
  );

  const handleCopyLogs = async () => {
    const text = logs
      .map(
        (l) =>
          `${l.timestamp} | ${l.level.padEnd(7)} | req=${l.requestId} | ${l.logger} | ${l.message}`
      )
      .join("\n");
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedLogs(true);
      setTimeout(() => setCopiedLogs(false), 1600);
    }
  };

  const activeError = metricsQuery.error || logsQuery.error;
  const pgOk = metrics?.postgresStatus === "ok";
  const vespaOk = metrics?.vespaStatus === "ok";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-7">
        <div className="mx-auto max-w-6xl space-y-5 pb-10">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  Backend Observability &amp; Structured Logs
                </h1>
                {metrics ? (
                  <Badge tone={pgOk && vespaOk ? "success" : "warning"}>
                    {pgOk && vespaOk ? "All Dependencies OK" : "Degraded"}
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Live FastAPI HTTP metrics, per-route latency breakdown, dependency health, and
                secret-redacted <code className="font-mono">X-Request-ID</code> log stream.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                {(["3s", "10s", "paused"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPollMode(mode)}
                    className={cn(
                      "rounded-md px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer",
                      pollMode === mode
                        ? "bg-surface-elevated font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {mode === "paused" ? "Paused" : `Live ${mode}`}
                  </button>
                ))}
              </div>

              <Link
                href="/hardware"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground"
              >
                <Cpu className="h-3.5 w-3.5" />
                Hardware
              </Link>

              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  void metricsQuery.refetch();
                  void logsQuery.refetch();
                }}
                disabled={metricsQuery.isFetching || logsQuery.isFetching}
                className="h-8 gap-1.5"
              >
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5",
                    (metricsQuery.isFetching || logsQuery.isFetching) && "animate-spin"
                  )}
                />
                Refresh
              </Button>
            </div>
          </div>

          {activeError ? (
            <ErrorBanner
              title="Observability telemetry error"
              message={activeError.message}
              requestId={activeError.requestId}
              onRetry={() => {
                void metricsQuery.refetch();
                void logsQuery.refetch();
              }}
            />
          ) : null}

          {/* 4 Executive KPI Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  API Uptime
                </span>
                <span className="font-mono text-[10px] uppercase">
                  {metrics?.environment || "—"}
                </span>
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                {metrics ? formatUptime(metrics.uptimeSeconds) : "—"}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                Log level: {metrics?.logLevel || "—"} ({metrics?.logFormat || "—"})
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5" />
                  Total HTTP Requests
                </span>
                <span className="font-mono text-[10px]">{routeRows.length} routes</span>
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                {metrics ? formatNumber(metrics.totalRequests) : "—"}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                Since container boot
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Gauge className="h-3.5 w-3.5" />
                  Avg Route Latency
                </span>
                <span className="font-mono text-[10px]">
                  Vespa {metrics?.vespaLatencyMs != null ? `${Math.round(metrics.vespaLatencyMs)}ms` : "—"}
                </span>
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                {metrics ? formatLatency(metrics.avgLatencyMs) : "—"}
              </div>
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                Includes LLM &amp; sync calls
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Error Rate &amp; Deps
                </span>
                <span className="font-mono text-[10px]">5xx + 4xx</span>
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                {metrics ? `${metrics.errorRatePct.toFixed(2)}%` : "—"}
              </div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px]">
                <span className="inline-flex items-center gap-1 text-secondary-foreground">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      pgOk ? "bg-emerald-400" : "bg-rose-400"
                    )}
                  />
                  PG: {metrics?.postgresStatus ?? "..."}
                </span>
                <span className="inline-flex items-center gap-1 text-secondary-foreground">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      vespaOk ? "bg-emerald-400" : "bg-rose-400"
                    )}
                  />
                  Vespa: {metrics?.vespaStatus ?? "..."}
                </span>
              </div>
            </div>
          </div>

          {/* Per-Route Latency & Status Table */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="text-xs font-semibold text-foreground">
                Per-Route Latency &amp; Status Breakdown ({routeRows.length})
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                GET /api/v1/monitor/metrics
              </span>
            </div>

            {routeRows.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                No route traffic recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Endpoint</th>
                      <th className="px-4 py-2 text-right font-medium">Requests</th>
                      <th className="px-4 py-2 text-right font-medium">Errors</th>
                      <th className="px-4 py-2 font-medium">Avg Latency</th>
                      <th className="px-4 py-2 text-right font-medium">Max</th>
                      <th className="px-4 py-2 text-right font-medium">Last Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {routeRows.map((row) => {
                      const pct = Math.max(4, Math.min(100, (row.avgMs / maxAvgMs) * 100));
                      return (
                        <tr key={row.route} className="hover:bg-surface-hover/40">
                          <td className="max-w-[320px] truncate px-4 py-2 text-foreground">
                            {row.route}
                          </td>
                          <td className="px-4 py-2 text-right text-secondary-foreground">
                            {formatNumber(row.count)}
                          </td>
                          <td
                            className={cn(
                              "px-4 py-2 text-right",
                              row.errors > 0 ? "text-rose-400" : "text-muted-foreground"
                            )}
                          >
                            {row.errors}
                          </td>
                          <td className="px-4 py-2">
                            <div className="flex items-center gap-2.5">
                              <span className="w-16 shrink-0 text-foreground">
                                {formatLatency(row.avgMs)}
                              </span>
                              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-background">
                                <div
                                  className="h-full rounded-full bg-foreground/70"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2 text-right text-muted-foreground">
                            {formatLatency(row.maxMs)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <span
                              className={cn(
                                "rounded border px-1.5 py-0.5 text-[10px]",
                                row.lastStatus >= 500
                                  ? "border-rose-500/35 bg-rose-500/10 text-rose-400"
                                  : row.lastStatus >= 400
                                    ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                    : "border-border bg-background text-emerald-400"
                              )}
                            >
                              {row.lastStatus}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Filterable Structured Log Stream */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-semibold text-foreground">
                  Structured Backend Log Ring Buffer ({logs.length} shown)
                </span>
                <Badge tone="neutral" className="font-mono">
                  Secrets Redacted
                </Badge>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={logLimit}
                  onChange={(e) => setLogLimit(Number(e.target.value))}
                  aria-label="Log entry limit"
                  className="h-7 rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground"
                >
                  <option value={50}>50 rows</option>
                  <option value={100}>100 rows</option>
                  <option value={250}>250 rows</option>
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyLogs()}
                  disabled={logs.length === 0}
                  className="h-7 gap-1 text-xs"
                >
                  {copiedLogs ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Log Filter Controls */}
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background/40 px-4 py-2.5">
              <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                {LOG_LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLevel(lvl)}
                    className={cn(
                      "rounded px-2 py-1 font-mono text-[10px] transition-colors cursor-pointer",
                      level === lvl
                        ? "bg-surface-elevated font-semibold text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {lvl}
                  </button>
                ))}
              </div>

              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={loggerContains}
                  onChange={(e) => setLoggerContains(e.target.value)}
                  placeholder="Filter logger (e.g. app.http, vespa, agent)"
                  className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
              </div>

              <div className="relative min-w-[180px] flex-1">
                <Filter className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={requestId}
                  onChange={(e) => setRequestId(e.target.value)}
                  placeholder="Filter X-Request-ID (or click any ID below)"
                  className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-7 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                />
                {requestId ? (
                  <button
                    type="button"
                    onClick={() => setRequestId("")}
                    aria-label="Clear request ID filter"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Log Entries List */}
            <div className="max-h-[480px] divide-y divide-border overflow-y-auto bg-background/70 font-mono text-[11px]">
              {logs.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                  No log entries match the active filters.
                </div>
              ) : (
                logs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp}-${entry.requestId}-${idx}`}
                    className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-4 py-2 hover:bg-surface-hover/40"
                  >
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {formatLogTime(entry.timestamp)}
                    </span>
                    <span
                      className={cn(
                        "w-16 shrink-0 rounded border px-1.5 py-0.5 text-center text-[9.5px] font-semibold",
                        levelBadgeClass(entry.level)
                      )}
                    >
                      {entry.level}
                    </span>
                    {entry.requestId && entry.requestId !== "-" ? (
                      <button
                        type="button"
                        onClick={() => setRequestId(entry.requestId)}
                        title="Filter logs by this X-Request-ID"
                        className="shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
                      >
                        req={entry.requestId.slice(0, 12)}
                      </button>
                    ) : (
                      <span className="shrink-0 text-[10px] text-muted-foreground">req=-</span>
                    )}
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {entry.logger}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-foreground">
                      {entry.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
