"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Folder,
  FileText,
  Gauge,
  HardDrive,
  Layers,
  MemoryStick,
  Monitor,
  RefreshCw,
  Server,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useHardwareUsage } from "@/hooks/use-hardware-usage";
import { cn, formatNumber } from "@/lib/utils";
import type {
  ApiVolumeMetric,
  HardwareUsageSnapshot,
  PostgresTableMetric,
  VespaDaemonMetric,
} from "@/services/domains/hardware.api";

type PollMode = "3s" | "10s" | "paused";

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "0s";
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function StatusDot({ ok }: { ok: boolean }) {
  return (
    <span
      className={cn(
        "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
        ok ? "bg-emerald-400" : "bg-rose-400"
      )}
    />
  );
}

function MeterBar({
  pct,
  className,
  barClassName,
}: {
  pct: number;
  className?: string;
  barClassName?: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated", className)}>
      <div
        className={cn("h-full rounded-full bg-foreground/75 transition-all duration-300", barClassName)}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

function TreeSection({
  id,
  open,
  onToggle,
  icon,
  title,
  subtitle,
  statusOk,
  statusLabel,
  metrics,
  children,
}: {
  id: string;
  open: boolean;
  onToggle: (id: string) => void;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  statusOk: boolean;
  statusLabel: string;
  metrics: readonly { label: string; value: string }[];
  children: React.ReactNode;
}) {
  return (
    <section
      id={`hw-${id}`}
      className="overflow-hidden rounded-xl border border-border bg-surface"
    >
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-hover/50 cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {open ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface-elevated text-foreground">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-[13px] font-semibold text-foreground">{title}</span>
              <span className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground">
                <StatusDot ok={statusOk} />
                {statusLabel}
              </span>
            </div>
            <p className="truncate font-mono text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pl-6 sm:pl-0">
          {metrics.map((m) => (
            <div key={m.label} className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {m.label}
              </div>
              <div className="font-mono text-xs font-medium tabular-nums text-foreground">
                {m.value}
              </div>
            </div>
          ))}
        </div>
      </button>

      {open ? (
        <div className="border-t border-border bg-background/40 px-4 py-3.5">{children}</div>
      ) : null}
    </section>
  );
}

function VespaNestedPanel({
  vespa,
  expandedNested,
  toggleNested,
}: {
  vespa: HardwareUsageSnapshot["services"]["vespa"];
  expandedNested: Record<string, boolean>;
  toggleNested: (key: string) => void;
}) {
  const maxDaemonRss = Math.max(1, ...vespa.daemons.map((d) => d.rss_bytes));

  return (
    <div className="space-y-4">
      {/* Vespa Guardrails & Query Throughput Strip */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Feed Guardrail
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs font-medium text-foreground">
            <StatusDot ok={!vespa.guardrails.feeding_blocked} />
            {vespa.guardrails.feeding_blocked ? "BLOCKED" : "Open / Ready"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Proton RAM Util
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {(vespa.guardrails.proton_memory_pct ?? 0).toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Proton Disk Util
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {(vespa.guardrails.proton_disk_pct ?? 0).toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Index + WAL Disk
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {formatBytes(vespa.total_disk_bytes)} + {formatBytes(vespa.total_wal_bytes)}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Query / Feed Rate
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {(vespa.query_stats.qps ?? 0).toFixed(2)} qps ·{" "}
            {(vespa.query_stats.feed_ops_rate ?? 0).toFixed(1)} put/s
          </div>
        </div>
      </div>

      {/* Level 2: Internal Daemons (with Level 3 drill-down on searchnode & container) */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Internal Vespa Daemons ({vespa.daemons.length} processes) — click Search Node or JDisc Container to inspect Level 3
          </h3>
          <span className="font-mono text-[11px] text-muted-foreground">
            Total Virt: {formatBytes(vespa.total_virt_bytes)}
          </span>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {vespa.daemons.map((daemon: VespaDaemonMetric) => {
            const hasChildren =
              daemon.name === "vespa.searchnode" || daemon.name === "vespa.container";
            const nestKey = `vespa:${daemon.name}`;
            const isChildOpen = Boolean(expandedNested[nestKey]);
            const pctOfMax = (daemon.rss_bytes / maxDaemonRss) * 100;
            const shareOfVespa =
              vespa.total_rss_bytes > 0 ? (daemon.rss_bytes / vespa.total_rss_bytes) * 100 : 0;

            return (
              <div key={daemon.name}>
                <div
                  onClick={hasChildren ? () => toggleNested(nestKey) : undefined}
                  role={hasChildren ? "button" : undefined}
                  tabIndex={hasChildren ? 0 : undefined}
                  onKeyDown={
                    hasChildren
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleNested(nestKey);
                          }
                        }
                      : undefined
                  }
                  className={cn(
                    "grid grid-cols-12 items-center gap-2 px-3 py-2 text-xs",
                    hasChildren && "cursor-pointer transition-colors hover:bg-surface-hover/50"
                  )}
                >
                  <div className="col-span-12 flex min-w-0 items-center gap-2 sm:col-span-5">
                    {hasChildren ? (
                      isChildOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )
                    ) : (
                      <span className="inline-block w-3.5 shrink-0" />
                    )}
                    <StatusDot ok={daemon.status === "up"} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[12px] font-medium text-foreground">
                          {daemon.name}
                        </span>
                        {hasChildren ? (
                          <span className="rounded border border-border bg-surface-elevated px-1 py-0.2 font-mono text-[9px] text-secondary-foreground">
                            L3
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">{daemon.role}</p>
                    </div>
                  </div>

                  <div className="col-span-6 sm:col-span-3">
                    <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-medium text-foreground">
                        {formatBytes(daemon.rss_bytes)}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {shareOfVespa.toFixed(1)}%
                      </span>
                    </div>
                    <MeterBar pct={pctOfMax} className="mt-1 h-1" />
                  </div>

                  <div className="col-span-3 text-right font-mono text-[11px] tabular-nums text-secondary-foreground sm:col-span-2">
                    <div>{daemon.cpu_util_pct.toFixed(1)}% host</div>
                    <div className="text-[10px] text-muted-foreground">
                      {daemon.cpu_cores_pct.toFixed(0)}% core
                    </div>
                  </div>

                  <div className="col-span-3 text-right font-mono text-[11px] tabular-nums text-muted-foreground sm:col-span-2">
                    <div>Virt {formatBytes(daemon.virt_bytes)}</div>
                    {daemon.heap_free_bytes != null ? (
                      <div className="text-[10px]">
                        Heap free {formatBytes(daemon.heap_free_bytes)}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Level 3: SearchNode Schemas */}
                {daemon.name === "vespa.searchnode" && isChildOpen ? (
                  <div className="border-t border-border/70 bg-background/70 px-5 py-3">
                    <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Proton DocumentDB Schemas (HNSW RAM + Disk + WAL)
                    </div>
                    <div className="space-y-2">
                      {vespa.schemas.map((sc) => (
                        <div
                          key={sc.schema}
                          className="rounded-lg border border-border bg-surface px-3 py-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-foreground">
                                schema/{sc.schema}
                              </span>
                              <Badge tone="neutral">{sc.tensor_spec}</Badge>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {formatNumber(sc.active_docs)} active /{" "}
                                {formatNumber(sc.total_docs)} total
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-4 font-mono text-[11px] tabular-nums">
                              <span>
                                <span className="text-muted-foreground">RAM: </span>
                                <span className="font-medium text-foreground">
                                  {formatBytes(sc.allocated_ram_bytes)}
                                </span>
                              </span>
                              <span>
                                <span className="text-muted-foreground">Index: </span>
                                <span className="font-medium text-foreground">
                                  {formatBytes(sc.disk_bytes)}
                                </span>
                              </span>
                              <span>
                                <span className="text-muted-foreground">WAL: </span>
                                <span className="font-medium text-foreground">
                                  {formatBytes(sc.wal_bytes)}
                                </span>
                              </span>
                            </div>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>Paged cold attributes:</span>
                            {sc.paged_fields.map((f) => (
                              <code
                                key={f}
                                className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground"
                              >
                                {f}
                              </code>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Level 3: Container Threadpools & JVM GC */}
                {daemon.name === "vespa.container" && isChildOpen ? (
                  <div className="grid gap-3 border-t border-border/70 bg-background/70 px-5 py-3 md:grid-cols-2">
                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        JDisc Threadpools ({vespa.threadpools.length})
                      </div>
                      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                        {vespa.threadpools.map((tp) => (
                          <div
                            key={tp.name}
                            className="flex items-center justify-between px-3 py-1.5 font-mono text-[11px]"
                          >
                            <span className="text-foreground">{tp.name}</span>
                            <span className="tabular-nums text-muted-foreground">
                              {tp.active_threads.toFixed(1)} / {tp.max_threads} thr · qMax{" "}
                              {tp.queue_max}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        JVM Garbage Collectors
                      </div>
                      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                        {vespa.gc.map((gc) => (
                          <div
                            key={gc.collector}
                            className="flex items-center justify-between px-3 py-1.5 font-mono text-[11px]"
                          >
                            <span className="text-foreground">{gc.collector}</span>
                            <span className="tabular-nums text-muted-foreground">
                              avg {gc.avg_ms.toFixed(2)} ms · max {gc.max_ms.toFixed(2)} ms
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function OllamaNestedPanel({ ollama }: { ollama: HardwareUsageSnapshot["services"]["ollama"] }) {
  return (
    <div className="space-y-4">
      {/* Level 2: Resident Models in VRAM / RAM */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Active Loaded Models in Memory ({ollama.loaded_models.length})
          </h3>
          <span className="font-mono text-[11px] text-muted-foreground">
            Configured: {ollama.configured_model}
          </span>
        </div>

        {ollama.loaded_models.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface px-3.5 py-3 text-xs text-muted-foreground">
            No LLM is currently resident in GPU VRAM (models auto-unload after idle timeout and
            warm on the next RAG chat turn).
          </div>
        ) : (
          <div className="space-y-2">
            {ollama.loaded_models.map((m) => (
              <div
                key={m.name}
                className="rounded-lg border border-border bg-surface px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {m.name}
                    </span>
                    {m.parameter_size ? <Badge tone="neutral">{m.parameter_size}</Badge> : null}
                    {m.quantization ? <Badge tone="neutral">{m.quantization}</Badge> : null}
                    <Badge tone="neutral">ctx {formatNumber(m.context_length)}</Badge>
                    <Badge tone="neutral">{m.runner}</Badge>
                  </div>
                  <div className="font-mono text-xs font-medium tabular-nums text-foreground">
                    Total {formatBytes(m.size_bytes)}
                  </div>
                </div>

                {/* Dual GPU VRAM vs CPU RAM Offload Bar */}
                <div className="mt-2.5">
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-foreground">
                      GPU VRAM: {formatBytes(m.vram_bytes)} ({m.gpu_pct.toFixed(1)}%)
                    </span>
                    <span className="text-muted-foreground">
                      System RAM Offload: {formatBytes(m.ram_offload_bytes)} (
                      {m.cpu_pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-elevated">
                    <div
                      className="h-full bg-foreground transition-all"
                      style={{ width: `${m.gpu_pct}%` }}
                    />
                    <div
                      className="h-full bg-muted-foreground/45 transition-all"
                      style={{ width: `${m.cpu_pct}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Level 3: Installed Models on Host Disk */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Installed Local Models on Host Disk ({ollama.installed_models.length})
          </h3>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            Total Disk: {formatBytes(ollama.total_disk_models_bytes)}
          </span>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {ollama.installed_models.map((m) => (
            <div
              key={m.name}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2">
                <StatusDot ok={m.is_loaded} />
                <span className="font-mono font-medium text-foreground">{m.name}</span>
                {m.is_active_config ? <Badge tone="accent">Configured</Badge> : null}
                {m.is_loaded ? <Badge tone="success">In VRAM</Badge> : null}
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                <span>
                  {m.family} · {m.parameter_size} · {m.quantization}
                </span>
                <span className="font-medium text-foreground">{formatBytes(m.size_bytes)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PostgresNestedPanel({
  pg,
  expandedNested,
  toggleNested,
}: {
  pg: HardwareUsageSnapshot["services"]["postgres"];
  expandedNested: Record<string, boolean>;
  toggleNested: (key: string) => void;
}) {
  const maxTableBytes = Math.max(1, ...pg.tables.map((t) => t.total_bytes));

  return (
    <div className="space-y-4">
      {/* Memory Config & Buffer Cache */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Buffer Cache Hit
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {(pg.activity.cache_hit_ratio_pct ?? 0).toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Shared Buffers
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
            {pg.memory_config.shared_buffers ?? "-"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Work / Maint Mem
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
            {pg.memory_config.work_mem ?? "-"} / {pg.memory_config.maintenance_work_mem ?? "-"}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Connections
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {pg.activity.active_connections ?? 0} active · {pg.activity.idle_connections ?? 0} idle
            / {pg.memory_config.max_connections ?? 100}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Commits / Temp
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
            {formatNumber(pg.activity.xact_commit ?? 0)} ·{" "}
            {formatBytes(pg.activity.temp_bytes ?? 0)}
          </div>
        </div>
      </div>

      {/* Level 2: Tables -> Level 3: Individual Indexes */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Tables & Storage Split ({pg.tables.length}) — click any table to inspect Heap / TOAST / B-Tree Indexes
          </h3>
          <span className="font-mono text-[11px] text-muted-foreground">
            PG {pg.server_version.split(" ")[0]}
          </span>
        </div>

        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {pg.tables.map((tbl: PostgresTableMetric) => {
            const key = `pg:${tbl.table_name}`;
            const open = Boolean(expandedNested[key]);
            const pct = (tbl.total_bytes / maxTableBytes) * 100;
            const heapPct = tbl.total_bytes > 0 ? (tbl.heap_bytes / tbl.total_bytes) * 100 : 0;
            const toastPct = tbl.total_bytes > 0 ? (tbl.toast_bytes / tbl.total_bytes) * 100 : 0;
            const idxPct = tbl.total_bytes > 0 ? (tbl.index_bytes / tbl.total_bytes) * 100 : 0;

            return (
              <div key={tbl.table_name}>
                <button
                  type="button"
                  onClick={() => toggleNested(key)}
                  className="grid w-full grid-cols-12 items-center gap-2 px-3 py-2.5 text-left text-xs transition-colors hover:bg-surface-hover/50 cursor-pointer"
                >
                  <div className="col-span-12 flex items-center gap-2 sm:col-span-4">
                    {open ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="font-mono font-medium text-foreground">{tbl.table_name}</span>
                    <span className="rounded border border-border bg-surface-elevated px-1 py-0.2 font-mono text-[9px] text-muted-foreground">
                      {tbl.indexes.length} idx
                    </span>
                  </div>

                  <div className="col-span-6 sm:col-span-3">
                    <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-medium text-foreground">
                        {formatBytes(tbl.total_bytes)}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {formatNumber(tbl.live_rows)} rows
                      </span>
                    </div>
                    <MeterBar pct={pct} className="mt-1 h-1" />
                  </div>

                  <div className="col-span-6 text-right font-mono text-[10px] tabular-nums text-muted-foreground sm:col-span-5">
                    <div>
                      Heap {formatBytes(tbl.heap_bytes)} · TOAST {formatBytes(tbl.toast_bytes)} ·
                      Idx {formatBytes(tbl.index_bytes)}
                    </div>
                    <div>
                      idx_scan {formatNumber(tbl.idx_scans)} · seq_scan {formatNumber(tbl.seq_scans)}{" "}
                      · dead {formatNumber(tbl.dead_rows)}
                    </div>
                  </div>
                </button>

                {open ? (
                  <div className="border-t border-border/70 bg-background/70 px-5 py-3">
                    {/* 3-part Storage Proportion Bar */}
                    <div className="mb-3">
                      <div className="mb-1 flex flex-wrap gap-4 font-mono text-[10px] text-muted-foreground">
                        <span>Heap {heapPct.toFixed(1)}%</span>
                        <span>TOAST (large text) {toastPct.toFixed(1)}%</span>
                        <span>Indexes {idxPct.toFixed(1)}%</span>
                      </div>
                      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated">
                        <div className="bg-foreground" style={{ width: `${heapPct}%` }} />
                        <div className="bg-muted-foreground/70" style={{ width: `${toastPct}%` }} />
                        <div className="bg-muted-foreground/35" style={{ width: `${idxPct}%` }} />
                      </div>
                    </div>

                    <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      B-Tree Indexes ({tbl.indexes.length})
                    </div>
                    <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                      {tbl.indexes.map((ix) => (
                        <div
                          key={ix.index_name}
                          className="flex items-center justify-between px-3 py-1.5 font-mono text-[11px]"
                        >
                          <span className="truncate text-foreground">{ix.index_name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatBytes(ix.size_bytes)} · {formatNumber(ix.idx_scans)} scans
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ApiNestedPanel({
  api,
  expandedNested,
  toggleNested,
}: {
  api: HardwareUsageSnapshot["services"]["api"];
  expandedNested: Record<string, boolean>;
  toggleNested: (key: string) => void;
}) {
  return (
    <div className="space-y-4">
      {/* Process Details & Subsystems */}
      <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Query Embedder (ONNX)
          </div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-medium text-foreground">
            <StatusDot ok={api.subsystems.query_embedder.loaded} />
            <span className="truncate">{api.subsystems.query_embedder.model}</span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {api.subsystems.query_embedder.dims}d · cache{" "}
            {api.subsystems.query_embedder.cache_entries}/
            {api.subsystems.query_embedder.cache_maxsize}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Cross-Encoder Reranker
          </div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-medium text-foreground">
            <StatusDot ok={api.subsystems.cross_encoder.loaded} />
            <span className="truncate">{api.subsystems.cross_encoder.model}</span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {api.subsystems.cross_encoder.loaded ? "Loaded in Python RSS" : "Lazy / not loaded"}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Python Process (/proc/self)
          </div>
          <div className="mt-1 font-mono text-xs font-medium tabular-nums text-foreground">
            Peak {formatBytes(api.peak_rss_bytes)} · {api.threads} threads
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            PID {api.pid} · {api.open_fds} open FDs · Python {api.python_version}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            CPU Time & Buffers
          </div>
          <div className="mt-1 font-mono text-xs font-medium tabular-nums text-foreground">
            {api.cpu_user_sec.toFixed(1)}s user · {api.cpu_sys_sec.toFixed(1)}s sys
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            Logs {api.subsystems.log_ring_buffer.entries}/{api.subsystems.log_ring_buffer.capacity}{" "}
            · Sync {api.subsystems.sync_worker.state}
          </div>
        </div>
      </div>

      {/* Level 2 -> Level 3: Mounted Docker Volumes */}
      <div>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Mounted Docker Volumes ({api.volumes.length}) — click to inspect cached ONNX models & dataset files
        </h3>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {api.volumes.map((vol: ApiVolumeMetric) => {
            const key = `vol:${vol.id}`;
            const open = Boolean(expandedNested[key]);
            return (
              <div key={vol.id}>
                <button
                  type="button"
                  onClick={() => toggleNested(key)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition-colors hover:bg-surface-hover/50 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    {open ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    <HardDrive className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-medium text-foreground">{vol.label}</span>
                    <code className="font-mono text-[10px] text-muted-foreground">{vol.path}</code>
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-foreground">
                    {formatBytes(vol.used_bytes)}{" "}
                    <span className="text-muted-foreground">
                      ({vol.entries.length} items · {formatBytes(vol.fs_free_bytes)} free on FS)
                    </span>
                  </div>
                </button>

                {open ? (
                  <div className="border-t border-border/70 bg-background/70 px-5 py-2.5">
                    {vol.entries.length === 0 ? (
                      <p className="text-xs text-muted-foreground">Directory is empty.</p>
                    ) : (
                      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                        {vol.entries.map((entry) => (
                          <div
                            key={entry.name}
                            className="flex items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]"
                          >
                            <span className="flex min-w-0 items-center gap-2 text-foreground">
                              {entry.kind === "directory" ? (
                                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              ) : (
                                <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              )}
                              <span className="truncate">{entry.name}</span>
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {formatBytes(entry.size_bytes)} · {entry.file_count}{" "}
                              {entry.file_count === 1 ? "file" : "files"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function FrontendNestedPanel({
  frontend,
}: {
  frontend: HardwareUsageSnapshot["services"]["frontend"];
}) {
  const heapUsed = frontend.memory.heap_used_bytes;
  const heapTotal = Math.max(1, frontend.memory.heap_total_bytes);
  const heapPct = (heapUsed / heapTotal) * 100;

  const segments = [
    { label: "Node.js Resident Set (RSS)", bytes: frontend.memory.rss_bytes },
    { label: "V8 Heap Used", bytes: frontend.memory.heap_used_bytes },
    { label: "V8 Heap Allocated", bytes: frontend.memory.heap_total_bytes },
    { label: "External C++ Buffers", bytes: frontend.memory.external_bytes },
    { label: "ArrayBuffers", bytes: frontend.memory.array_buffers_bytes },
  ];

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-surface px-3.5 py-2.5">
        <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
          <span className="text-foreground">
            V8 Heap Utilization: {formatBytes(heapUsed)} / {formatBytes(heapTotal)} (
            {heapPct.toFixed(1)}%)
          </span>
          <span className="text-muted-foreground">
            CPU: {frontend.cpu.user_ms.toFixed(0)} ms user · {frontend.cpu.system_ms.toFixed(0)} ms
            sys
          </span>
        </div>
        <MeterBar pct={heapPct} />
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {segments.map((seg) => (
          <div key={seg.label} className="rounded-lg border border-border bg-surface px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              {seg.label}
            </div>
            <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
              {formatBytes(seg.bytes)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HardwareDashboard() {
  const [pollMode, setPollMode] = useState<PollMode>("3s");
  const [expandedServices, setExpandedServices] = useState<Record<string, boolean>>({
    vespa: true,
    ollama: true,
    postgres: true,
    api: false,
    frontend: false,
  });
  const [expandedNested, setExpandedNested] = useState<Record<string, boolean>>({
    "vespa:vespa.searchnode": true,
    "pg:emails": true,
  });

  const intervalMs = pollMode === "3s" ? 3_000 : pollMode === "10s" ? 10_000 : false;
  const query = useHardwareUsage(intervalMs);
  const data = query.data;

  const toggleService = (id: string) => {
    setExpandedServices((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleNested = (key: string) => {
    setExpandedNested((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAll = () => {
    setExpandedServices({
      vespa: true,
      ollama: true,
      postgres: true,
      api: true,
      frontend: true,
    });
    const nextNested: Record<string, boolean> = {
      "vespa:vespa.searchnode": true,
      "vespa:vespa.container": true,
      "vol:model_cache": true,
      "vol:enron_data": true,
    };
    for (const tbl of data?.services.postgres.tables ?? []) {
      nextNested[`pg:${tbl.table_name}`] = true;
    }
    setExpandedNested(nextNested);
  };

  const collapseAll = () => {
    setExpandedServices({
      vespa: false,
      ollama: false,
      postgres: false,
      api: false,
      frontend: false,
    });
    setExpandedNested({});
  };

  const jumpToService = (id: string) => {
    setExpandedServices((prev) => ({ ...prev, [id]: true }));
    const el = document.getElementById(`hw-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const maxBreakdownRam = Math.max(
    1,
    ...(data?.summary.breakdown.map((b) => b.ram_bytes + b.vram_bytes) ?? [1])
  );
  const maxBreakdownDisk = Math.max(
    1,
    ...(data?.summary.breakdown.map((b) => b.disk_bytes) ?? [1])
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-7">
      <div className="mx-auto max-w-6xl space-y-5 pb-10">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h1 className="text-base font-semibold tracking-tight text-foreground">
              Hardware & Resource Usage
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Live 3-level nested telemetry across Docker VM, Vespa 8 daemons & schemas, Ollama GPU
              VRAM, PostgreSQL tables & indexes, FastAPI ONNX, and Next.js.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Poll selector */}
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

            <Button variant="secondary" size="sm" onClick={expandAll} className="h-7 text-xs">
              Expand all
            </Button>
            <Button variant="secondary" size="sm" onClick={collapseAll} className="h-7 text-xs">
              Collapse all
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
              className="h-7 gap-1.5 text-xs"
            >
              <RefreshCw className={cn("h-3 w-3", query.isFetching && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Loading / Error states */}
        {query.isPending ? (
          <div className="rounded-xl border border-border bg-surface px-4 py-10 text-center text-xs text-muted-foreground">
            Collecting live hardware telemetry across Vespa, Ollama, PostgreSQL, FastAPI, and
            Next.js...
          </div>
        ) : query.isError || !data ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-4 text-xs text-rose-300">
            Failed to fetch hardware telemetry from <code>/api/v1/monitor/hardware</code>. Ensure
            the backend API container is running.
          </div>
        ) : (
          <>
            {/* Top 4 Executive KPI Cards */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Project RAM */}
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <MemoryStick className="h-3.5 w-3.5" />
                    Project RAM
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {data.summary.ram_share_of_vm_pct.toFixed(1)}% of VM
                  </span>
                </div>
                <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                  {formatBytes(data.summary.project_ram_bytes)}
                </div>
                <MeterBar pct={data.summary.ram_share_of_vm_pct} className="mt-2.5" />
                <div className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                  VM Used {formatBytes(data.host_vm.ram_used_bytes)} /{" "}
                  {formatBytes(data.host_vm.ram_total_bytes)}
                </div>
              </div>

              {/* GPU VRAM */}
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    GPU VRAM (Ollama)
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {data.services.ollama.gpu_offload_pct.toFixed(0)}% GPU
                  </span>
                </div>
                <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                  {formatBytes(data.summary.project_vram_bytes)}
                </div>
                <MeterBar pct={data.services.ollama.gpu_offload_pct} className="mt-2.5" />
                <div className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground">
                  {data.services.ollama.loaded_models.length > 0
                    ? `${data.services.ollama.loaded_models[0].name} (+${formatBytes(data.services.ollama.total_ram_offload_bytes)} RAM)`
                    : `Idle · ${data.services.ollama.configured_model} ready`}
                </div>
              </div>

              {/* Total Disk */}
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="h-3.5 w-3.5" />
                    Project Storage
                  </span>
                  <span className="font-mono text-[11px]">5 stores</span>
                </div>
                <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                  {formatBytes(data.summary.project_disk_bytes)}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[10px] text-muted-foreground">
                  <span>
                    Vespa{" "}
                    {formatBytes(
                      data.services.vespa.total_disk_bytes + data.services.vespa.total_wal_bytes
                    )}
                  </span>
                  <span>PG {formatBytes(data.services.postgres.db_size_bytes)}</span>
                  <span>LLM {formatBytes(data.services.ollama.total_disk_models_bytes)}</span>
                </div>
              </div>

              {/* Host VM Compute */}
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5" />
                    Docker VM Compute
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <StatusDot
                      ok={data.summary.healthy_services === data.summary.total_services}
                    />
                    {data.summary.healthy_services}/{data.summary.total_services}
                  </span>
                </div>
                <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-foreground">
                  {data.host_vm.cpu_cores} vCPU
                </div>
                <div className="mt-2 font-mono text-[11px] tabular-nums text-secondary-foreground">
                  Load {data.host_vm.load_1m.toFixed(2)} · {data.host_vm.load_5m.toFixed(2)} ·{" "}
                  {data.host_vm.load_15m.toFixed(2)}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                  {data.host_vm.cpu_model} · {data.collection_ms.toFixed(0)} ms probe
                </div>
              </div>
            </div>

            {/* Resource Allocation Matrix — Who Uses What */}
            <section className="overflow-hidden rounded-xl border border-border bg-surface">
              <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                  Service Footprint Matrix
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Click any service to jump to its nested breakdown
                </span>
              </div>

              <div className="divide-y divide-border">
                {data.summary.breakdown.map((row) => {
                  const memTotal = row.ram_bytes + row.vram_bytes;
                  const memPct = (memTotal / maxBreakdownRam) * 100;
                  const diskPct = (row.disk_bytes / maxBreakdownDisk) * 100;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => jumpToService(row.id)}
                      className="grid w-full grid-cols-12 items-center gap-3 px-4 py-2.5 text-left text-xs transition-colors hover:bg-surface-hover/50 cursor-pointer"
                    >
                      <div className="col-span-12 flex min-w-0 items-center gap-2 sm:col-span-4">
                        <StatusDot ok={row.status === "ok"} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{row.label}</div>
                          <div className="truncate font-mono text-[10px] text-muted-foreground">
                            {row.container}
                          </div>
                        </div>
                      </div>

                      <div className="col-span-6 sm:col-span-4">
                        <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                          <span className="text-foreground">
                            {row.vram_bytes > 0
                              ? `${formatBytes(row.vram_bytes)} VRAM + ${formatBytes(row.ram_bytes)} RAM`
                              : `${formatBytes(row.ram_bytes)} RAM`}
                          </span>
                        </div>
                        <MeterBar pct={memPct} className="mt-1 h-1" />
                      </div>

                      <div className="col-span-6 sm:col-span-4">
                        <div className="flex items-baseline justify-between font-mono text-[11px] tabular-nums">
                          <span className="text-secondary-foreground">
                            {row.disk_bytes > 0 ? `${formatBytes(row.disk_bytes)} Disk` : "—"}
                          </span>
                          {row.cpu_pct > 0 ? (
                            <span className="text-[10px] text-muted-foreground">
                              {row.cpu_pct.toFixed(1)}% CPU
                            </span>
                          ) : null}
                        </div>
                        {row.disk_bytes > 0 ? (
                          <MeterBar
                            pct={diskPct}
                            className="mt-1 h-1"
                            barClassName="bg-muted-foreground/75"
                          />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 5 Deeply Nested Service Inspector Trees */}
            <div className="space-y-3">
              {/* 1. Vespa 8 */}
              <TreeSection
                id="vespa"
                open={Boolean(expandedServices.vespa)}
                onToggle={toggleService}
                icon={<Server className="h-3.5 w-3.5" />}
                title="Vespa 8 Search Engine"
                subtitle={`${data.services.vespa.container} · ${data.services.vespa.daemons.length} daemons · ${data.services.vespa.schemas.length} schemas · metrics proxy :19092`}
                statusOk={data.services.vespa.status === "ok"}
                statusLabel={data.services.vespa.status === "ok" ? "Up" : "Error"}
                metrics={[
                  { label: "Total RSS", value: formatBytes(data.services.vespa.total_rss_bytes) },
                  { label: "Host CPU", value: `${data.services.vespa.total_cpu_pct.toFixed(1)}%` },
                  {
                    label: "Disk + WAL",
                    value: formatBytes(
                      data.services.vespa.total_disk_bytes + data.services.vespa.total_wal_bytes
                    ),
                  },
                  { label: "Probe", value: `${data.services.vespa.latency_ms.toFixed(0)} ms` },
                ]}
              >
                <VespaNestedPanel
                  vespa={data.services.vespa}
                  expandedNested={expandedNested}
                  toggleNested={toggleNested}
                />
              </TreeSection>

              {/* 2. Host GPU & Ollama */}
              <TreeSection
                id="ollama"
                open={Boolean(expandedServices.ollama)}
                onToggle={toggleService}
                icon={<Sparkles className="h-3.5 w-3.5" />}
                title="Host GPU & Ollama LLM Runtime"
                subtitle={`${data.services.ollama.base_url} · configured ${data.services.ollama.configured_model} · ${data.services.ollama.installed_models.length} local models`}
                statusOk={data.services.ollama.status === "ok"}
                statusLabel={data.services.ollama.status === "ok" ? "Online" : "Unreachable"}
                metrics={[
                  {
                    label: "GPU VRAM",
                    value: formatBytes(data.services.ollama.total_vram_bytes),
                  },
                  {
                    label: "RAM Offload",
                    value: formatBytes(data.services.ollama.total_ram_offload_bytes),
                  },
                  {
                    label: "Models Disk",
                    value: formatBytes(data.services.ollama.total_disk_models_bytes),
                  },
                  { label: "Probe", value: `${data.services.ollama.latency_ms.toFixed(0)} ms` },
                ]}
              >
                <OllamaNestedPanel ollama={data.services.ollama} />
              </TreeSection>

              {/* 3. PostgreSQL 16 */}
              <TreeSection
                id="postgres"
                open={Boolean(expandedServices.postgres)}
                onToggle={toggleService}
                icon={<Database className="h-3.5 w-3.5" />}
                title="PostgreSQL 16 Database"
                subtitle={`${data.services.postgres.container} · db/${data.services.postgres.database_name} · ${data.services.postgres.tables.length} tables`}
                statusOk={data.services.postgres.status === "ok"}
                statusLabel={data.services.postgres.status === "ok" ? "Connected" : "Error"}
                metrics={[
                  {
                    label: "DB Size",
                    value: formatBytes(data.services.postgres.db_size_bytes),
                  },
                  {
                    label: "Cache Hit",
                    value: `${(data.services.postgres.activity.cache_hit_ratio_pct ?? 0).toFixed(1)}%`,
                  },
                  {
                    label: "Shared Buf",
                    value: data.services.postgres.memory_config.shared_buffers ?? "-",
                  },
                  { label: "Probe", value: `${data.services.postgres.latency_ms.toFixed(0)} ms` },
                ]}
              >
                <PostgresNestedPanel
                  pg={data.services.postgres}
                  expandedNested={expandedNested}
                  toggleNested={toggleNested}
                />
              </TreeSection>

              {/* 4. FastAPI + LangGraph + FastEmbed */}
              <TreeSection
                id="api"
                open={Boolean(expandedServices.api)}
                onToggle={toggleService}
                icon={<Cpu className="h-3.5 w-3.5" />}
                title="FastAPI + LangGraph + FastEmbed ONNX"
                subtitle={`${data.services.api.container} · PID ${data.services.api.pid} · Python ${data.services.api.python_version} · ${data.services.api.volumes.length} volumes`}
                statusOk={data.services.api.status === "ok"}
                statusLabel="Running"
                metrics={[
                  { label: "RSS", value: formatBytes(data.services.api.rss_bytes) },
                  { label: "Peak RSS", value: formatBytes(data.services.api.peak_rss_bytes) },
                  { label: "Threads / FDs", value: `${data.services.api.threads} / ${data.services.api.open_fds}` },
                  { label: "Uptime", value: formatDuration(data.services.api.uptime_seconds) },
                ]}
              >
                <ApiNestedPanel
                  api={data.services.api}
                  expandedNested={expandedNested}
                  toggleNested={toggleNested}
                />
              </TreeSection>

              {/* 5. Next.js 15 Frontend */}
              <TreeSection
                id="frontend"
                open={Boolean(expandedServices.frontend)}
                onToggle={toggleService}
                icon={<Monitor className="h-3.5 w-3.5" />}
                title="Next.js 15 Enterprise UI"
                subtitle={`${data.services.frontend.container} · Node ${data.services.frontend.node_version || "?"} · standalone server :3000`}
                statusOk={data.services.frontend.status === "ok"}
                statusLabel={data.services.frontend.status === "ok" ? "Running" : "Unreachable"}
                metrics={[
                  {
                    label: "Node RSS",
                    value: formatBytes(data.services.frontend.memory.rss_bytes),
                  },
                  {
                    label: "V8 Heap",
                    value: `${formatBytes(data.services.frontend.memory.heap_used_bytes)} / ${formatBytes(data.services.frontend.memory.heap_total_bytes)}`,
                  },
                  {
                    label: "Uptime",
                    value: formatDuration(data.services.frontend.uptime_seconds),
                  },
                  {
                    label: "Probe",
                    value: `${data.services.frontend.latency_ms.toFixed(0)} ms`,
                  },
                ]}
              >
                <FrontendNestedPanel frontend={data.services.frontend} />
              </TreeSection>
            </div>

            {/* Live Observed Scaling Projections */}
            <section className="overflow-hidden rounded-xl border border-border bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Gauge className="h-3.5 w-3.5 text-muted-foreground" />
                  Observed Per-Email Footprint & Scale Projections
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Measured on {formatNumber(data.capacity_projections.observed_vespa_emails)} Vespa
                  emails:{" "}
                  {formatBytes(data.capacity_projections.vespa_ram_bytes_per_email)}/email RAM ·{" "}
                  {formatBytes(data.capacity_projections.vespa_disk_bytes_per_email)}/email Vespa
                  disk · {formatBytes(data.capacity_projections.postgres_disk_bytes_per_email)}
                  /email PG disk
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Target Scale</th>
                      <th className="px-4 py-2 font-medium">Vespa Index RAM (768d bfloat16)</th>
                      <th className="px-4 py-2 font-medium">Est. Total System RAM</th>
                      <th className="px-4 py-2 font-medium">Vespa Index Disk</th>
                      <th className="px-4 py-2 font-medium">PostgreSQL Disk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {data.capacity_projections.tiers.map((tier) => (
                      <tr key={tier.emails} className="hover:bg-surface-hover/40">
                        <td className="px-4 py-2 font-semibold text-foreground">
                          {formatNumber(tier.emails)} emails
                        </td>
                        <td className="px-4 py-2 text-foreground">
                          {formatBytes(tier.vespa_index_ram_bytes)}
                        </td>
                        <td className="px-4 py-2 text-foreground">
                          {formatBytes(tier.total_ram_estimate_bytes)}
                        </td>
                        <td className="px-4 py-2 text-secondary-foreground">
                          {formatBytes(tier.vespa_disk_bytes)}
                        </td>
                        <td className="px-4 py-2 text-secondary-foreground">
                          {formatBytes(tier.postgres_disk_bytes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
