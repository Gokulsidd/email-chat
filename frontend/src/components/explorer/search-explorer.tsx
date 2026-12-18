"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Binary,
  CheckCircle2,
  Columns3,
  Cpu,
  Database,
  FileText,
  Filter,
  FlaskConical,
  Folder,
  Layers,
  Loader2,
  Mail,
  Paperclip,
  Search,
  Sparkles,
  XCircle,
  Zap,
} from "lucide-react";

import { EvidenceDrawer } from "@/components/chat/evidence-drawer";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EmailRankingMode } from "@/config/constants";
import {
  useGoldenEval,
  useVespaArenaBenchmark,
  useVespaInfo,
  useVespaSingleSearch,
} from "@/hooks/use-vespa-explorer";
import { cn, formatLatency, formatUnixDate } from "@/lib/utils";
import type { RagCitation } from "@/services/adapters/types";
import {
  docHitToCitation,
  emailHitToCitation,
  type VespaDocHit,
  type VespaDocSearchResult,
  type VespaEmailHit,
  type VespaEmailSearchResult,
} from "@/services/adapters/vespa-adapter";

interface PresetQuery {
  label: string;
  query: string;
  target: "email" | "doc";
  hasAttachments?: boolean;
  sender?: string;
}

const PRESET_QUERIES: readonly PresetQuery[] = [
  {
    label: "Helios GPU budget",
    query: "Project Helios GPU cluster budget",
    target: "email",
  },
  {
    label: "Semantic: AI hiring",
    query: "who did we approve to hire for the AI team",
    target: "email",
  },
  {
    label: "California power crisis",
    query: "California electricity price forecast",
    target: "email",
  },
  {
    label: "Warranty Deed PDFs",
    query: "Warranty Deed",
    target: "email",
    hasAttachments: true,
  },
  {
    label: "Apex Cloud SLA (Docs)",
    query: "Apex Cloud uptime SLA and renewal discount policy",
    target: "doc",
  },
];

function normalizeScorePercent(score: number, maxScore: number): number {
  if (maxScore <= 0 || score <= 0) return 0;
  return Math.max(8, Math.min(100, Math.round((score / maxScore) * 100)));
}

function isEmailResult(
  res: VespaEmailSearchResult | VespaDocSearchResult
): res is VespaEmailSearchResult {
  return "deduplicated" in res;
}

interface ArenaColumnProps {
  title: string;
  subtitle: string;
  accentClass: string;
  result: VespaEmailSearchResult | VespaDocSearchResult;
  otherSets: { label: string; ids: Set<string> }[];
  onSelectCitation: (citation: RagCitation) => void;
}

function ArenaColumn({
  title,
  subtitle,
  accentClass,
  result,
  otherSets,
  onSelectCitation,
}: ArenaColumnProps) {
  const emailMode = isEmailResult(result);
  const hits = result.hits;
  const maxScore = hits.reduce((m, h) => Math.max(m, h.relevance), 0);

  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-border bg-surface">
      {/* Column Header */}
      <div className="border-b border-border px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className={cn("text-sm font-semibold", accentClass)}>{title}</h3>
            <p className="text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
          <div className="text-right font-mono text-[11px] tabular-nums">
            <div className="font-semibold text-foreground">{formatLatency(result.latencyMs)}</div>
            <div className="text-muted-foreground">
              {result.totalHits.toLocaleString()} total
            </div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          <Badge tone="neutral" className="font-mono">
            {hits.length} shown
          </Badge>
          {result.vectorSource === "explicit_vector" ? (
            <Badge tone="accent" className="font-mono">
              <Binary className="h-2.5 w-2.5" />
              bfloat16 HNSW
              {result.embeddingLatencyMs !== null
                ? ` · ${formatLatency(result.embeddingLatencyMs)}`
                : ""}
            </Badge>
          ) : (
            <Badge tone="neutral" className="font-mono">
              lexical only
            </Badge>
          )}
        </div>
      </div>

      {/* Hit Cards */}
      <div className="flex-1 space-y-2.5 p-3">
        {hits.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-xs text-muted-foreground">
            No hits returned for this rank profile.
          </div>
        ) : emailMode ? (
          (hits as readonly VespaEmailHit[]).map((hit, idx) => {
            const rank = idx + 1;
            const sharedWith = otherSets
              .filter((s) => s.ids.has(hit.id))
              .map((s) => s.label);
            const pct = normalizeScorePercent(hit.relevance, maxScore);

            return (
              <button
                key={`${title}-${hit.id}-${rank}`}
                type="button"
                onClick={() => onSelectCitation(emailHitToCitation(hit, rank))}
                className="group w-full rounded-xl border border-border bg-background/60 p-3 text-left transition-colors hover:border-accent/50 hover:bg-surface-hover cursor-pointer"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-accent">
                      #{rank}
                    </span>
                    <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {hit.sourceSystem}
                    </span>
                    {sharedWith.length === otherSets.length ? (
                      <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                        All 3
                      </span>
                    ) : sharedWith.length > 0 ? (
                      <span className="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-400">
                        +{sharedWith.join(", ")}
                      </span>
                    ) : (
                      <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                        Unique
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-secondary-foreground">
                    {hit.relevance.toFixed(4)}
                  </span>
                </div>

                {/* Relative score bar */}
                <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-border/60">
                  <div
                    className="gemini-spark h-full rounded-full"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <p className="line-clamp-1 text-xs font-semibold text-foreground group-hover:text-accent">
                  {hit.subject}
                </p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                  {hit.bodyPreview || "(empty body)"}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                  {hit.sender ? (
                    <span className="max-w-[170px] truncate font-mono">{hit.sender}</span>
                  ) : null}
                  {hit.sentAt ? <span>{formatUnixDate(hit.sentAt)}</span> : null}
                  {hit.attachmentNames.length > 0 ? (
                    <span className="inline-flex items-center gap-0.5 text-sky-400">
                      <Paperclip className="h-3 w-3" />
                      {hit.attachmentNames.length}
                    </span>
                  ) : null}
                  {hit.duplicateFolders.length > 0 ? (
                    <span className="inline-flex items-center gap-0.5 font-mono">
                      <Folder className="h-3 w-3" />+{hit.duplicateFolders.length}
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })
        ) : (
          (hits as readonly VespaDocHit[]).map((hit, idx) => {
            const rank = idx + 1;
            const pct = normalizeScorePercent(hit.relevance, maxScore);
            return (
              <button
                key={`${title}-${hit.id}-${rank}`}
                type="button"
                onClick={() => onSelectCitation(docHitToCitation(hit, rank))}
                className="group w-full rounded-xl border border-border bg-background/60 p-3 text-left transition-colors hover:border-accent/50 hover:bg-surface-hover cursor-pointer"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-accent">
                      #{rank}
                    </span>
                    <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {hit.source}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-secondary-foreground">
                    {hit.relevance.toFixed(4)}
                  </span>
                </div>
                <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-border/60">
                  <div
                    className="gemini-spark h-full rounded-full"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="line-clamp-1 text-xs font-semibold text-foreground group-hover:text-accent">
                  {hit.title}
                </p>
                <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                  {hit.content}
                </p>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function SearchExplorer() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [viewMode, setViewMode] = useState<"arena" | "single">("arena");
  const [target, setTarget] = useState<"email" | "doc">("email");
  const [query, setQuery] = useState("Project Helios GPU cluster budget");
  const [ranking, setRanking] = useState<EmailRankingMode>("hybrid");
  const [limit, setLimit] = useState(5);
  const [showFilters, setShowFilters] = useState(false);

  // Filter states
  const [sender, setSender] = useState("");
  const [recipient, setRecipient] = useState("");
  const [mailbox, setMailbox] = useState("");
  const [folder, setFolder] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [hasAttachments, setHasAttachments] = useState<"any" | "true" | "false">("any");
  const [deduplicate, setDeduplicate] = useState(true);
  const [docSource, setDocSource] = useState("");

  // Evidence Drawer state
  const [selectedCitation, setSelectedCitation] = useState<RagCitation | null>(null);

  const infoQuery = useVespaInfo();
  const singleSearch = useVespaSingleSearch();
  const arenaSearch = useVespaArenaBenchmark();
  const goldenEval = useGoldenEval();

  const isRunning = singleSearch.isPending || arenaSearch.isPending;
  const activeError =
    goldenEval.error || (viewMode === "arena" ? arenaSearch.error : singleSearch.error);

  const hasAttachmentsBool =
    hasAttachments === "true" ? true : hasAttachments === "false" ? false : undefined;

  const executeSearch = (overrides?: Partial<PresetQuery>) => {
    const q = (overrides?.query ?? query).trim();
    const tgt = overrides?.target ?? target;
    const att =
      overrides?.hasAttachments !== undefined
        ? overrides.hasAttachments
        : hasAttachmentsBool;
    const snd = overrides?.sender !== undefined ? overrides.sender : sender.trim();

    if (viewMode === "arena") {
      if (!q) return;
      arenaSearch.mutate({
        target: tgt,
        query: q,
        limit,
        sender: snd || undefined,
        recipient: recipient.trim() || undefined,
        mailbox: mailbox.trim() || undefined,
        folder: folder.trim() || undefined,
        dateFrom: dateFrom.trim() || undefined,
        dateTo: dateTo.trim() || undefined,
        hasAttachments: att,
        deduplicate,
        docSource: docSource.trim() || undefined,
      });
    } else {
      if (!q && tgt === "doc") return;
      if (
        !q &&
        !snd &&
        !recipient.trim() &&
        !mailbox.trim() &&
        !folder.trim() &&
        !dateFrom.trim() &&
        !dateTo.trim() &&
        att === undefined
      ) {
        return;
      }
      singleSearch.mutate({
        target: tgt,
        query: q,
        ranking,
        limit,
        sender: snd || undefined,
        recipient: recipient.trim() || undefined,
        mailbox: mailbox.trim() || undefined,
        folder: folder.trim() || undefined,
        dateFrom: dateFrom.trim() || undefined,
        dateTo: dateTo.trim() || undefined,
        hasAttachments: att,
        deduplicate,
        docSource: docSource.trim() || undefined,
      });
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    executeSearch();
  };

  const handlePreset = (preset: PresetQuery) => {
    setQuery(preset.query);
    setTarget(preset.target);
    setSender(preset.sender ?? "");
    setHasAttachments(preset.hasAttachments ? "true" : "any");
    executeSearch(preset);
  };

  // Compute overlap sets for Arena comparison
  const arenaSets = useMemo(() => {
    const data = arenaSearch.data;
    if (!data) return null;
    const bm25Ids = new Set(data.bm25.hits.map((h) => h.id));
    const semIds = new Set(data.semantic.hits.map((h) => h.id));
    const hybIds = new Set(data.hybrid.hits.map((h) => h.id));

    let overlapBm25Sem = 0;
    for (const id of bm25Ids) {
      if (semIds.has(id)) overlapBm25Sem += 1;
    }
    let hybFromBoth = 0;
    let hybFromSemOnly = 0;
    let hybFromBm25Only = 0;
    for (const id of hybIds) {
      const inB = bm25Ids.has(id);
      const inS = semIds.has(id);
      if (inB && inS) hybFromBoth += 1;
      else if (inS) hybFromSemOnly += 1;
      else if (inB) hybFromBm25Only += 1;
    }

    return {
      bm25Ids,
      semIds,
      hybIds,
      overlapBm25Sem,
      hybFromBoth,
      hybFromSemOnly,
      hybFromBm25Only,
    };
  }, [arenaSearch.data]);

  const info = mounted ? infoQuery.data : undefined;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl space-y-6">
          {/* Header & Live Vespa Quantization Telemetry */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                  Vespa Hybrid Search Explorer
                </h1>
                <Badge tone={info?.status === "up" ? "success" : "neutral"}>
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      info?.status === "up" ? "bg-emerald-400" : "bg-muted-foreground"
                    )}
                  />
                  {info?.status === "up" ? "Vespa Live" : "Checking..."}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Benchmark lexical BM25, 384-dim quantized HNSW vectors, and Global-Phase Reciprocal
                Rank Fusion directly against your Vespa cluster.
              </p>
            </div>

            {/* Mode Switcher + 1-Click Golden Eval */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => goldenEval.mutate({ useReranker: true })}
                disabled={goldenEval.isPending}
                className="gap-1.5"
              >
                {goldenEval.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="h-3.5 w-3.5 text-emerald-400" />
                )}
                Run 12-Case Eval
              </Button>
              <div className="inline-flex items-center rounded-xl border border-border bg-surface p-1">
              <button
                type="button"
                onClick={() => setViewMode("arena")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  viewMode === "arena"
                    ? "bg-surface-elevated text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Columns3 className="h-3.5 w-3.5" />
                3-Mode Arena
              </button>
              <button
                type="button"
                onClick={() => setViewMode("single")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  viewMode === "single"
                    ? "bg-surface-elevated text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Search className="h-3.5 w-3.5" />
                Single Inspector
              </button>
              </div>
            </div>
          </div>

          {/* Live Index & Vector Quantization Strip */}
          {info ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Indexed in Vespa</span>
                  <Database className="h-3.5 w-3.5 text-emerald-400" />
                </div>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {info.vespaEmailCount.toLocaleString()}{" "}
                  <span className="text-xs font-normal text-muted-foreground">emails</span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  + {info.vespaDocCount.toLocaleString()} enterprise docs
                </p>
              </div>

              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Vector Quantization</span>
                  <Binary className="h-3.5 w-3.5 text-sky-400" />
                </div>
                <p className="mt-1 font-mono text-lg font-semibold text-foreground">
                  {info.vectorCellType}{" "}
                  <span className="text-xs font-normal text-emerald-400">(-50% RAM)</span>
                </p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {info.vectorDimensions}-dim · {info.distanceMetric}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Query & Ingest Embedder</span>
                  <Cpu className="h-3.5 w-3.5 text-indigo-400" />
                </div>
                <p className="mt-1 truncate font-mono text-sm font-semibold text-foreground">
                  {info.embeddingModel}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  FastEmbed ONNX + Vespa HNSW
                </p>
              </div>

              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Disk-Paged Attributes</span>
                  <Layers className="h-3.5 w-3.5 text-amber-400" />
                </div>
                <p className="mt-1 font-mono text-sm font-semibold text-foreground">
                  {info.pagedAttributes.length} cold fields paged
                </p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {info.pagedAttributes.join(", ")}
                </p>
              </div>
            </div>
          ) : null}

          {/* Search & Filter Form */}
          <form
            onSubmit={handleSubmit}
            className="space-y-3 rounded-2xl border border-border bg-surface p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row">
              {/* Target Selector */}
              <div className="inline-flex shrink-0 items-center rounded-xl border border-border bg-background p-1">
                <button
                  type="button"
                  onClick={() => setTarget("email")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                    target === "email"
                      ? "bg-surface-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Mail className="h-3.5 w-3.5" />
                  Emails
                </button>
                <button
                  type="button"
                  onClick={() => setTarget("doc")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                    target === "doc"
                      ? "bg-surface-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Docs
                </button>
              </div>

              {/* Query Input */}
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  id="vespa-explorer-query"
                  name="query"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    target === "email"
                      ? "Search emails by meaning, keyword, or attachment text..."
                      : "Search OneDrive & Laserfiche enterprise documents..."
                  }
                  className="h-10 w-full rounded-xl border border-border bg-background pr-3 pl-10 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={() => setShowFilters((v) => !v)}
                  className="gap-1.5"
                >
                  <Filter className="h-3.5 w-3.5" />
                  Filters
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={isRunning}
                  className="gap-1.5 px-4"
                >
                  {isRunning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Zap className="h-4 w-4" />
                  )}
                  {viewMode === "arena" ? "Run 3-Mode Arena" : "Search Vespa"}
                </Button>
              </div>
            </div>

            {/* Preset Test Queries */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Try test query:</span>
              {PRESET_QUERIES.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className="rounded-full border border-border bg-background/70 px-2.5 py-0.5 text-[11px] text-secondary-foreground transition-colors hover:border-accent/50 hover:text-foreground cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Expandable Filter Toolbar */}
            {showFilters || viewMode === "single" ? (
              <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-5">
                {viewMode === "single" ? (
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    <span>Rank Profile</span>
                    <select
                      name="ranking"
                      value={ranking}
                      onChange={(e) => setRanking(e.target.value as EmailRankingMode)}
                      className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="hybrid">Hybrid (BM25 + HNSW RRF)</option>
                      <option value="semantic">Semantic (HNSW bfloat16)</option>
                      <option value="bm25">BM25 (Lexical)</option>
                      {target === "email" ? (
                        <option value="recency_bm25">Recency BM25</option>
                      ) : null}
                    </select>
                  </label>
                ) : null}

                {target === "email" ? (
                  <>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Sender filter (regex)</span>
                      <input
                        name="sender"
                        type="text"
                        value={sender}
                        onChange={(e) => setSender(e.target.value)}
                        placeholder="e.g. Gokul, Muthu, Allen"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Recipient filter</span>
                      <input
                        name="recipient"
                        type="text"
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        placeholder="e.g. Priya, Arora, Meera"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Date From</span>
                      <input
                        name="dateFrom"
                        type="date"
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Date To</span>
                      <input
                        name="dateTo"
                        type="date"
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Mailbox</span>
                      <input
                        name="mailbox"
                        type="text"
                        value={mailbox}
                        onChange={(e) => setMailbox(e.target.value)}
                        placeholder="e.g. gokul.nair, allen-p"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Folder</span>
                      <input
                        name="folder"
                        type="text"
                        value={folder}
                        onChange={(e) => setFolder(e.target.value)}
                        placeholder="e.g. inbox, sent_items"
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Attachments</span>
                      <select
                        name="hasAttachments"
                        value={hasAttachments}
                        onChange={(e) =>
                          setHasAttachments(e.target.value as "any" | "true" | "false")
                        }
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                      >
                        <option value="any">Any</option>
                        <option value="true">With attachments only</option>
                        <option value="false">Without attachments</option>
                      </select>
                    </label>
                    <div className="flex items-end gap-3">
                      <label className="space-y-1 text-[11px] text-muted-foreground">
                        <span>Top-K</span>
                        <select
                          name="limit"
                          value={limit}
                          onChange={(e) => setLimit(Number(e.target.value))}
                          className="h-9 w-20 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value={5}>5</option>
                          <option value={10}>10</option>
                          <option value={20}>20</option>
                        </select>
                      </label>
                      <label className="inline-flex h-9 items-center gap-2 text-xs text-secondary-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deduplicate}
                          onChange={(e) => setDeduplicate(e.target.checked)}
                          className="h-3.5 w-3.5 accent-sky-400"
                        />
                        Dedup folders
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Connector Source</span>
                      <select
                        name="docSource"
                        value={docSource}
                        onChange={(e) => setDocSource(e.target.value)}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                      >
                        <option value="">All connectors</option>
                        <option value="onedrive">OneDrive</option>
                        <option value="laserfiche">Laserfiche</option>
                        <option value="manual">Manual</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[11px] text-muted-foreground">
                      <span>Top-K</span>
                      <select
                        name="limit"
                        value={limit}
                        onChange={(e) => setLimit(Number(e.target.value))}
                        className="h-9 w-24 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                      >
                        <option value={5}>5</option>
                        <option value={10}>10</option>
                        <option value={20}>20</option>
                      </select>
                    </label>
                  </>
                )}
              </div>
            ) : null}
          </form>

          {/* Error Banner */}
          {activeError ? (
            <ErrorBanner
              title="Vespa search error"
              message={activeError.message}
              requestId={activeError.requestId}
              onRetry={() => executeSearch()}
            />
          ) : null}

          {/* 12-Case Golden Evaluation Scorecard */}
          {goldenEval.data ? (
            <div className="space-y-4 rounded-2xl border border-emerald-500/30 bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FlaskConical className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-foreground">
                    12-Case Golden Evaluation Scorecard
                  </h2>
                  <Badge tone="accent" className="font-mono">
                    {goldenEval.data.embedding_model} ({goldenEval.data.vector_dimensions}d{" "}
                    {goldenEval.data.vector_cell_type})
                  </Badge>
                  <Badge tone="neutral" className="font-mono">
                    {goldenEval.data.reranker_model}
                  </Badge>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Total eval: {formatLatency(goldenEval.data.total_duration_ms)}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {(["bm25", "semantic", "hybrid"] as const).map((m) => {
                  const s = goldenEval.data.summary[m];
                  if (!s) return null;
                  return (
                    <div
                      key={m}
                      className="rounded-xl border border-border bg-background/60 px-4 py-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase text-foreground">
                          {m}
                        </span>
                        <Badge tone={s.recall_at_5_pct >= 90 ? "success" : "warning"}>
                          {s.passed}/{s.total} ({s.recall_at_5_pct}%)
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                        <span>MRR: {s.mrr.toFixed(4)}</span>
                        <span>p95: {formatLatency(s.p95_latency_ms)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="max-h-56 overflow-y-auto rounded-xl border border-border bg-background/50">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-border bg-surface text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Case</th>
                      <th className="px-3 py-2 font-medium">Category</th>
                      <th className="px-3 py-2 font-medium">Expected</th>
                      <th className="px-3 py-2 font-medium">Hybrid Top Hit</th>
                      <th className="px-3 py-2 text-right font-medium">Rank / ms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {(goldenEval.data.cases.hybrid ?? []).map((row) => (
                      <tr key={row.case_id}>
                        <td className="px-3 py-1.5 font-mono">
                          <span className="inline-flex items-center gap-1">
                            {row.passed ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 text-amber-400" />
                            )}
                            {row.case_id}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 font-mono text-muted-foreground">
                          {row.category}
                        </td>
                        <td className="px-3 py-1.5 text-secondary-foreground">{row.expected}</td>
                        <td className="max-w-[260px] truncate px-3 py-1.5 text-foreground">
                          {row.top_hit ?? "<0 hits>"}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                          {row.rank_found ? `#${row.rank_found}` : "0"} ·{" "}
                          {formatLatency(row.latency_ms)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* ARENA VIEW */}
          {viewMode === "arena" && arenaSearch.data && arenaSets ? (
            <div className="space-y-4">
              {/* Arena Overlap Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="h-4 w-4 text-accent" />
                  <span className="font-medium text-foreground">
                    RRF Fusion Breakdown for &ldquo;{arenaSearch.data.query}&rdquo;:
                  </span>
                  <Badge tone="success">{arenaSets.hybFromBoth} in BM25 + Semantic</Badge>
                  <Badge tone="accent">{arenaSets.hybFromSemOnly} semantic-rescued</Badge>
                  <Badge tone="neutral">{arenaSets.hybFromBm25Only} keyword-only</Badge>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Click any result card to open full PostgreSQL record &amp; attachments
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                <ArenaColumn
                  title="BM25 (Lexical)"
                  subtitle="Exact keyword + subject/attachment weights"
                  accentClass="text-sky-400"
                  result={arenaSearch.data.bm25}
                  otherSets={[
                    { label: "Semantic", ids: arenaSets.semIds },
                    { label: "Hybrid", ids: arenaSets.hybIds },
                  ]}
                  onSelectCitation={setSelectedCitation}
                />
                <ArenaColumn
                  title="Semantic (HNSW bfloat16)"
                  subtitle="384-dim BGE vector nearest-neighbor closeness"
                  accentClass="text-indigo-400"
                  result={arenaSearch.data.semantic}
                  otherSets={[
                    { label: "BM25", ids: arenaSets.bm25Ids },
                    { label: "Hybrid", ids: arenaSets.hybIds },
                  ]}
                  onSelectCitation={setSelectedCitation}
                />
                <ArenaColumn
                  title="Hybrid (Global-Phase RRF)"
                  subtitle="Reciprocal Rank Fusion of BM25 + HNSW"
                  accentClass="text-emerald-400"
                  result={arenaSearch.data.hybrid}
                  otherSets={[
                    { label: "BM25", ids: arenaSets.bm25Ids },
                    { label: "Semantic", ids: arenaSets.semIds },
                  ]}
                  onSelectCitation={setSelectedCitation}
                />
              </div>
            </div>
          ) : null}

          {/* SINGLE INSPECTOR VIEW */}
          {viewMode === "single" && singleSearch.data ? (
            <div className="space-y-3">
              {singleSearch.data.emailResult ? (
                <ArenaColumn
                  title={`Email Results (${singleSearch.data.emailResult.ranking.toUpperCase()})`}
                  subtitle={
                    singleSearch.data.emailResult.deduplicated
                      ? "Cross-folder deduplication enabled"
                      : "Raw hits (deduplication disabled)"
                  }
                  accentClass="text-accent"
                  result={singleSearch.data.emailResult}
                  otherSets={[]}
                  onSelectCitation={setSelectedCitation}
                />
              ) : singleSearch.data.docResult ? (
                <ArenaColumn
                  title={`Document Results (${singleSearch.data.docResult.ranking.toUpperCase()})`}
                  subtitle="OneDrive, Laserfiche & uploaded documents"
                  accentClass="text-accent"
                  result={singleSearch.data.docResult}
                  otherSets={[]}
                  onSelectCitation={setSelectedCitation}
                />
              ) : null}
            </div>
          ) : null}

          {/* Initial Empty State */}
          {!arenaSearch.data && !singleSearch.data && !isRunning ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface/50 px-6 py-12 text-center">
              <Columns3 className="mx-auto mb-3 h-8 w-8 text-accent/80" />
              <h2 className="text-sm font-semibold text-foreground">
                Ready to benchmark Vespa live
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-xs text-muted-foreground">
                Click <strong>Run 3-Mode Arena</strong> or pick a preset query above to compare
                BM25, quantized <code className="font-mono">bfloat16</code> Semantic HNSW, and
                Hybrid Reciprocal Rank Fusion side-by-side.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {/* Full PostgreSQL Evidence Drawer */}
      <EvidenceDrawer
        citation={selectedCitation}
        onClose={() => setSelectedCitation(null)}
      />
    </div>
  );
}
