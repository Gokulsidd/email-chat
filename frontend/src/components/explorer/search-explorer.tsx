"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Binary,
  BookOpen,
  CheckCircle2,
  Columns3,
  Cpu,
  Database,
  FileText,
  Filter,
  FlaskConical,
  Folder,
  HardDrive,
  Layers,
  Loader2,
  Mail,
  MemoryStick,
  Paperclip,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react";

import { EvidenceDrawer } from "@/components/chat/evidence-drawer";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EmailRankingMode } from "@/config/constants";
import { useSyncStatus } from "@/hooks/use-sync-manager";
import {
  useGoldenEval,
  useVespaArenaBenchmark,
  useVespaInfo,
  useVespaSingleSearch,
} from "@/hooks/use-vespa-explorer";
import { cn, formatLatency, formatNumber, formatUnixDate } from "@/lib/utils";
import type { RagCitation } from "@/services/adapters/types";
import {
  docHitToCitation,
  emailHitToCitation,
  type VespaDocHit,
  type VespaDocSearchResult,
  type VespaEmailHit,
  type VespaEmailSearchResult,
} from "@/services/adapters/vespa-adapter";
import { useSecurityStore } from "@/store/security-store";

type ExplorerTab = "guide" | "lab" | "eval";

interface GuidedPreset {
  readonly label: string;
  readonly lesson: string;
  readonly query: string;
  readonly target: "email" | "doc";
  readonly recommendedMode: EmailRankingMode;
  readonly hasAttachments?: boolean;
  readonly sender?: string;
}

const GUIDED_PRESETS: readonly GuidedPreset[] = [
  {
    label: "Semantic Paraphrase (No Shared Words)",
    lesson: "BM25 misses because 'salary package' ≠ 'compensation'; 768d Semantic HNSW & Hybrid find the AI hiring approval.",
    query: "machine learning engineer hiring salary package",
    target: "email",
    recommendedMode: "hybrid",
  },
  {
    label: "Exact Keyword + Attachment Filter",
    lesson: "BM25 excels on exact legal phrases & filenames ('Warranty Deed'), narrowed first by YQL has_attachments=true.",
    query: "Warranty Deed",
    target: "email",
    recommendedMode: "bm25",
    hasAttachments: true,
  },
  {
    label: "Hybrid Fusion (Topic + Project Name)",
    lesson: "Combines exact project name 'Project Helios' (BM25) with conceptual 'GPU cluster budget' (768d HNSW) via RRF.",
    query: "Project Helios GPU cluster budget",
    target: "email",
    recommendedMode: "hybrid",
  },
  {
    label: "Enterprise Docs (OneDrive + Laserfiche)",
    lesson: "Searches Vespa schema/doc across OneDrive Procurement Policy & Laserfiche Apex Cloud MSA.",
    query: "Apex Cloud uptime SLA and renewal discount policy",
    target: "doc",
    recommendedMode: "hybrid",
  },
  {
    label: "Sender + Topic Filter",
    lesson: "Applies hard YQL regex filter on sender='Muthu' before scoring so zero unrelated senders leak in.",
    query: "Summer Associate Program interview",
    target: "email",
    recommendedMode: "hybrid",
    sender: "Muthu",
  },
];

interface PipelineStageSpec {
  readonly id: string;
  readonly step: string;
  readonly title: string;
  readonly shortTool: string;
  readonly whereItRuns: string;
  readonly storageTier: string;
  readonly summary: string;
  readonly modelsAndTools: readonly string[];
  readonly inputExample: string;
  readonly outputExample: string;
}

function buildPipelineStages(
  llmModel: string,
  embedModel: string,
  rerankerModel: string,
  dims: number,
  cellType: string
): readonly PipelineStageSpec[] {
  return [
    {
      id: "plan",
      step: "01",
      title: "Understand & Plan Tools",
      shortTool: "LangGraph + LLM",
      whereItRuns: "vespa-poc-api → Cloud / Local LLM",
      storageTier: "Stateless reasoning (0 disk reads)",
      summary:
        "When you ask a question in Chat, the LangGraph StateGraph sends your prompt and tool schemas to the LLM. It decides whether to reply directly or invoke structured search tools (search_emails, search_documents, get_full_records, get_corpus_stats) with extracted sender, recipient, date, and attachment filters.",
      modelsAndTools: [
        `LangGraph StateGraph (agent ↔ tools → finalize)`,
        `Active LLM: ${llmModel}`,
        "Pydantic v2 hardened tool schemas",
      ],
      inputExample: '"Show emails Gokul sent to Priya in Dec 2026 about Helios"',
      outputExample:
        'search_emails(sender="Gokul", recipient="Priya", date_from="2026-12-01", date_to="2026-12-31", query="Helios")',
    },
    {
      id: "embed",
      step: "02",
      title: "Encode Query Vector",
      shortTool: "FastEmbed ONNX",
      whereItRuns: "vespa-poc-api (CPU ONNX Runtime)",
      storageTier: "In-RAM TTLCache (512 queries, 1h) + model_cache volume",
      summary:
        "For Semantic and Hybrid searches, FastAPI converts your text query into a normalized dense vector on CPU using FastEmbed ONNX. Repeated or similar queries hit the in-memory TTLCache in <1 ms; cold queries encode in ~20–35 ms.",
      modelsAndTools: [
        `fastembed ONNX: ${embedModel}`,
        `${dims}-dimensional unit-normalized vector`,
        "cachetools TTLCache(maxsize=512, ttl=3600s)",
      ],
      inputExample: '"machine learning engineer hiring salary package"',
      outputExample: `float[${dims}] = [0.0214, -0.0481, 0.0139, ...] (L2 norm = 1.000)`,
    },
    {
      id: "filter",
      step: "03",
      title: "Hard YQL Pre-Filtering",
      shortTool: "Vespa Proton Attributes",
      whereItRuns: "vespa-poc-vespa (Proton C++ searchnode)",
      storageTier: "Fast attribute index + paged cold attributes on disk",
      summary:
        "Before ranking scores are calculated, Vespa applies strict YQL WHERE clauses (sender regex, recipient regex, sent_at epoch range, has_attachments, mailbox/folder). Non-matching emails are eliminated immediately so unrelated results cannot sneak in.",
      modelsAndTools: [
        "Vespa YQL (Yahoo Query Language)",
        "Hot attributes: sender, sent_at, has_attachments",
        "Paged cold attributes: source_file, message_id, mailbox, folder, recipients",
      ],
      inputExample: 'sender matches "Gokul" AND sent_at >= 1796083200',
      outputExample: "Search space narrowed from 73,007 → exact matching subset in ~2 ms",
    },
    {
      id: "retrieve",
      step: "04",
      title: "Dual Search (BM25 + HNSW)",
      shortTool: "Vespa 8 Search Node",
      whereItRuns: "vespa-poc-vespa (Proton C++ · RAM + Disk)",
      storageTier: `In-RAM ${cellType} HNSW graph + Disk BM25 inverted index`,
      summary:
        "Inside Vespa, lexical BM25 scores exact words across disk inverted indexes (subject 3×, body 2×, attachments 2×) while HNSW traverses the in-RAM vector graph for conceptual neighbors. Folder copies sharing the same message_id are deduplicated.",
      modelsAndTools: [
        "BM25 weighted lexical scoring (Disk)",
        `HNSW nearestNeighbor on tensor<${cellType}>(x[${dims}]) (RAM)`,
        "Message-ID collapse deduplication across folders",
      ],
      inputExample: "userInput(@query) OR nearestNeighbor(embedding, q_emb)",
      outputExample: "Top-15/20 deduplicated candidates returned in ~15–45 ms",
    },
    {
      id: "rerank",
      step: "05",
      title: "RRF Fusion + Cross-Encoder",
      shortTool: "Global RRF + BGE Reranker",
      whereItRuns: "Vespa Global Phase → vespa-poc-api ONNX",
      storageTier: "In-RAM scoring (no extra disk I/O)",
      summary:
        "Vespa merges BM25 and Semantic rankings using Reciprocal Rank Fusion (1 / (60 + rank)). In Agentic Chat, the top candidates are then read pairwise (query + candidate text) by the 278M BGE Cross-Encoder Reranker to promote the strongest evidence and drop irrelevant noise.",
      modelsAndTools: [
        "Vespa global-phase reciprocal_rank_fusion(bm25, closeness)",
        `FastEmbed Cross-Encoder: ${rerankerModel} (278M params)`,
        "Relevance abstention threshold gate (drops off-topic hits)",
      ],
      inputExample: "15 fused candidates from Vespa",
      outputExample: "Top-5 precision-ranked citations [C1]..[C5]",
    },
    {
      id: "hydrate",
      step: "06",
      title: "Postgres Hydration & Stream",
      shortTool: "PostgreSQL 16 + SSE",
      whereItRuns: "vespa-poc-db → vespa-poc-api → Next.js SSE",
      storageTier: "PostgreSQL Disk/TOAST (full bodies & attachments)",
      summary:
        "When you click any [C#] citation or ask a follow-up ('summarize these emails'), FastAPI fetches the complete un-truncated email body and extracted attachment text from PostgreSQL. The LLM streams a strictly grounded answer token-by-token via SSE.",
      modelsAndTools: [
        "PostgreSQL 16 asyncpg + SQLAlchemy",
        "Zero-buffer Next.js SSE proxy (/api/backend/.../chat/stream)",
        "Inline clickable [C#] citations → Evidence Drawer",
      ],
      inputExample: "Top-5 grounded contexts + conversation history",
      outputExample: "Live streamed Markdown answer with clickable [C1]..[C5] pills",
    },
  ];
}

interface SearchTypeCardSpec {
  readonly id: EmailRankingMode;
  readonly name: string;
  readonly badge: string;
  readonly howItWorks: string;
  readonly storageUsed: string;
  readonly bestFor: string;
  readonly limitation: string;
  readonly presetQuery: string;
}

const SEARCH_TYPE_CARDS: readonly SearchTypeCardSpec[] = [
  {
    id: "hybrid",
    name: "Hybrid (Global RRF)",
    badge: "Recommended Default",
    howItWorks:
      "Runs BM25 lexical matching AND 768d HNSW vector search simultaneously, then merges both ranked lists with Reciprocal Rank Fusion: score = 1/(60 + rank_bm25) + 1/(60 + rank_vector).",
    storageUsed: "Vespa Disk BM25 Index + In-RAM bfloat16 HNSW Graph",
    bestFor:
      "Everyday natural questions mixing exact names/projects with conceptual wording ('Project Helios GPU budget').",
    limitation: "Slightly higher compute (~25–45 ms) than pure BM25 because it runs both engines.",
    presetQuery: "Project Helios GPU cluster budget",
  },
  {
    id: "semantic",
    name: "Semantic (768d Vector HNSW)",
    badge: "Meaning Match",
    howItWorks:
      "Encodes your query with BAAI/bge-base-en-v1.5 into a 768-dim vector and finds closest documents by angular cosine similarity in Vespa's in-RAM HNSW graph.",
    storageUsed: "Vespa In-RAM tensor<bfloat16>(x[768]) HNSW Graph",
    bestFor:
      "Paraphrases, synonyms, and conceptual questions where exact words don't appear ('salary package' → 'compensation').",
    limitation: "Less exact on rare IDs, invoice codes, or literal filenames unless paired with BM25.",
    presetQuery: "machine learning engineer hiring salary package",
  },
  {
    id: "bm25",
    name: "BM25 (Lexical Keyword)",
    badge: "Exact Terms",
    howItWorks:
      "Classic TF-IDF probabilistic text ranking over tokenized inverted indexes with field boosts: subject (3×), body (2×), attachment_names (2×), attachment_text (1.5×).",
    storageUsed: "Vespa Disk Inverted Index (zero vector RAM needed)",
    bestFor:
      "Exact phrases, filenames ('helios_q4_budget.xlsx'), legal terms ('Warranty Deed'), acronyms, and error codes.",
    limitation: "Returns 0 hits if the document uses different words for the same idea.",
    presetQuery: "Warranty Deed",
  },
  {
    id: "recency_bm25",
    name: "Recency + BM25",
    badge: "Newest First",
    howItWorks:
      "Scores exact keyword matches with BM25 and adds a time-decay boost from the sent_at Unix timestamp so recent emails rank ahead of older threads.",
    storageUsed: "Vespa Disk BM25 Index + Hot sent_at Attribute",
    bestFor:
      "'Latest update on ...' or 'most recent email about ...' when fresh dates matter most.",
    limitation: "Lexical matching only (does not run semantic vector expansion).",
    presetQuery: "Apex Cloud renewal",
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
  result: VespaEmailSearchResult | VespaDocSearchResult;
  otherSets: { label: string; ids: Set<string> }[];
  onSelectCitation: (citation: RagCitation) => void;
}

function ArenaColumn({
  title,
  subtitle,
  result,
  otherSets,
  onSelectCitation,
}: ArenaColumnProps) {
  const emailMode = isEmailResult(result);
  const hits = result.hits;
  const maxScore = hits.reduce((m, h) => Math.max(m, h.relevance), 0);

  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
            <p className="text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
          <div className="text-right font-mono text-[11px] tabular-nums">
            <div className="font-semibold text-foreground">{formatLatency(result.latencyMs)}</div>
            <div className="text-muted-foreground">{formatNumber(result.totalHits)} hits</div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
          <Badge tone="neutral" className="font-mono">
            {hits.length} shown
          </Badge>
          {result.vectorSource === "explicit_vector" ? (
            <Badge tone="accent" className="font-mono">
              <Binary className="h-2.5 w-2.5" />
              768d bfloat16 HNSW
              {result.embeddingLatencyMs !== null
                ? ` · ${formatLatency(result.embeddingLatencyMs)}`
                : ""}
            </Badge>
          ) : (
            <Badge tone="neutral" className="font-mono">
              disk BM25 only
            </Badge>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-2 p-3">
        {hits.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-xs text-muted-foreground">
            0 matches returned for this mode.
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
                className="group w-full rounded-lg border border-border bg-background/60 p-3 text-left transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-foreground">
                      #{rank}
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {hit.sourceSystem}
                    </span>
                    {sharedWith.length === otherSets.length ? (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                        All 3
                      </span>
                    ) : sharedWith.length > 0 ? (
                      <span className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] text-secondary-foreground">
                        +{sharedWith.join(", ")}
                      </span>
                    ) : (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                        Only here
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-secondary-foreground">
                    {hit.relevance.toFixed(4)}
                  </span>
                </div>

                <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-foreground/75"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <p className="line-clamp-1 text-xs font-medium text-foreground">{hit.subject}</p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                  {hit.bodyPreview || "(empty body)"}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                  {hit.sender ? (
                    <span className="max-w-[160px] truncate font-mono">{hit.sender}</span>
                  ) : null}
                  {hit.sentAt ? <span>{formatUnixDate(hit.sentAt)}</span> : null}
                  {hit.attachmentNames.length > 0 ? (
                    <span className="inline-flex items-center gap-0.5 text-secondary-foreground">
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
                className="group w-full rounded-lg border border-border bg-background/60 p-3 text-left transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-foreground">
                      #{rank}
                    </span>
                    <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {hit.source}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-secondary-foreground">
                    {hit.relevance.toFixed(4)}
                  </span>
                </div>
                <div className="mb-2 h-1 w-full overflow-hidden rounded-full bg-surface-elevated">
                  <div
                    className="h-full rounded-full bg-foreground/75"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="line-clamp-1 text-xs font-medium text-foreground">{hit.title}</p>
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

  const [activeTab, setActiveTab] = useState<ExplorerTab>("guide");
  const [selectedStageId, setSelectedStageId] = useState<string>("retrieve");

  // Lab controls
  const [labMode, setLabMode] = useState<"arena" | "single">("arena");
  const [target, setTarget] = useState<"email" | "doc">("email");
  const [query, setQuery] = useState("machine learning engineer hiring salary package");
  const [ranking, setRanking] = useState<EmailRankingMode>("hybrid");
  const [limit, setLimit] = useState(5);
  const [showFilters, setShowFilters] = useState(false);
  const [activeLesson, setActiveLesson] = useState<string | null>(GUIDED_PRESETS[0].lesson);

  // Filters
  const [sender, setSender] = useState("");
  const [recipient, setRecipient] = useState("");
  const [mailbox, setMailbox] = useState("");
  const [folder, setFolder] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [hasAttachments, setHasAttachments] = useState<"any" | "true" | "false">("any");
  const [deduplicate, setDeduplicate] = useState(true);
  const [docSource, setDocSource] = useState("");

  // Evidence Drawer
  const [selectedCitation, setSelectedCitation] = useState<RagCitation | null>(null);

  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const selectedSgSlugs = useSecurityStore((s) => s.selectedSgSlugs);

  useEffect(() => {
    setSelectedCitation(null);
  }, [activeMockUser]);

  const infoQuery = useVespaInfo();
  const syncQuery = useSyncStatus();
  const singleSearch = useVespaSingleSearch();
  const arenaSearch = useVespaArenaBenchmark();
  const goldenEval = useGoldenEval();

  const info = mounted ? infoQuery.data : undefined;
  const syncInfo = mounted ? syncQuery.data : undefined;

  const pipelineStages = useMemo(
    () =>
      buildPipelineStages(
        syncInfo?.models.llmModel || "openai/gpt-oss-120b",
        info?.embeddingModel || "BAAI/bge-base-en-v1.5",
        syncInfo?.models.rerankerModel || "BAAI/bge-reranker-base",
        info?.vectorDimensions ?? 768,
        info?.vectorCellType ?? "bfloat16"
      ),
    [info, syncInfo]
  );

  const activeStage =
    pipelineStages.find((s) => s.id === selectedStageId) ?? pipelineStages[0];

  const isRunning = singleSearch.isPending || arenaSearch.isPending;
  const activeError =
    goldenEval.error || (labMode === "arena" ? arenaSearch.error : singleSearch.error);

  const hasAttachmentsBool =
    hasAttachments === "true" ? true : hasAttachments === "false" ? false : undefined;

  const executeSearch = (overrides?: {
    query?: string;
    target?: "email" | "doc";
    hasAttachments?: boolean;
    sender?: string;
    mode?: "arena" | "single";
    ranking?: EmailRankingMode;
  }) => {
    if (selectedSgSlugs.length === 0) return;

    const q = (overrides?.query ?? query).trim();
    const tgt = overrides?.target ?? target;
    const att =
      overrides?.hasAttachments !== undefined ? overrides.hasAttachments : hasAttachmentsBool;
    const snd = overrides?.sender !== undefined ? overrides.sender : sender.trim();
    const effectiveLabMode = overrides?.mode ?? labMode;
    const effectiveRanking = overrides?.ranking ?? ranking;

    if (effectiveLabMode === "arena") {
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
        securityGroupIds: selectedSgSlugs,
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
        ranking: effectiveRanking,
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
        securityGroupIds: selectedSgSlugs,
      });
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    executeSearch();
  };

  const runGuidedPreset = (preset: GuidedPreset) => {
    setActiveTab("lab");
    setLabMode("arena");
    setQuery(preset.query);
    setTarget(preset.target);
    setSender(preset.sender ?? "");
    setHasAttachments(preset.hasAttachments ? "true" : "any");
    setActiveLesson(preset.lesson);
    executeSearch({
      query: preset.query,
      target: preset.target,
      sender: preset.sender ?? "",
      hasAttachments: preset.hasAttachments,
      mode: "arena",
    });
  };

  const trySearchTypeInLab = (card: SearchTypeCardSpec) => {
    setActiveTab("lab");
    setLabMode("single");
    setTarget("email");
    setRanking(card.id);
    setQuery(card.presetQuery);
    setSender("");
    setHasAttachments("any");
    setActiveLesson(`${card.name}: ${card.howItWorks}`);
    executeSearch({
      query: card.presetQuery,
      target: "email",
      mode: "single",
      ranking: card.id,
      sender: "",
      hasAttachments: undefined,
    });
  };

  const arenaSets = useMemo(() => {
    const data = arenaSearch.data;
    if (!data) return null;
    const bm25Ids = new Set(data.bm25.hits.map((h) => h.id));
    const semIds = new Set(data.semantic.hits.map((h) => h.id));
    const hybIds = new Set(data.hybrid.hits.map((h) => h.id));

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

    return { bm25Ids, semIds, hybIds, hybFromBoth, hybFromSemOnly, hybFromBm25Only };
  }, [arenaSearch.data]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-7">
        <div className="mx-auto max-w-6xl space-y-5 pb-10">
          {/* Header & Clear 3-Tab Switcher */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  Search Explorer &amp; Internal Guide
                </h1>
                <Badge tone={info?.status === "up" ? "success" : "neutral"}>
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      info?.status === "up" ? "bg-emerald-400" : "bg-muted-foreground"
                    )}
                  />
                  {info
                    ? `${formatNumber(info.vespaEmailCount)} emails · ${info.vectorDimensions}d ${info.vectorCellType}`
                    : "Connecting..."}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Learn visually how data is stored, what each search mode does, which models/tools
                run at every stage, and test them live side-by-side.
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
              {(
                [
                  { id: "guide", label: "1. Visual Guide", icon: BookOpen },
                  { id: "lab", label: "2. Live Compare Lab", icon: Columns3 },
                  { id: "eval", label: "3. 12-Case Eval", icon: FlaskConical },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                      isActive
                        ? "bg-surface-elevated text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeError ? (
            <ErrorBanner
              title="Search request error"
              message={activeError.message}
              requestId={activeError.requestId}
            />
          ) : null}

          {/* ================================================================= */}
          {/* TAB 1: VISUALLY GUIDED LEARNING WALKTHROUGH                       */}
          {/* ================================================================= */}
          {activeTab === "guide" ? (
            <div className="space-y-5">
              {/* Section A: Interactive 6-Stage End-to-End Query Pipeline */}
              <section className="space-y-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                      Interactive Query Lifecycle — Click Any Stage to Inspect Internals
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Follow a question from your chatbox through LangGraph, FastEmbed ONNX, Vespa
                      8, Cross-Encoder Reranking, and PostgreSQL.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveTab("lab")}
                    className="h-7 gap-1.5 text-xs"
                  >
                    Open Live Lab
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                </div>

                {/* 6 Clickable Stage Pills */}
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
                  {pipelineStages.map((stage) => {
                    const selected = stage.id === activeStage.id;
                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => setSelectedStageId(stage.id)}
                        className={cn(
                          "rounded-lg border p-3 text-left transition-colors cursor-pointer",
                          selected
                            ? "border-border-strong bg-surface-elevated text-foreground"
                            : "border-border bg-background/50 text-muted-foreground hover:border-border-strong hover:text-foreground"
                        )}
                      >
                        <div className="font-mono text-[10px] text-muted-foreground">
                          STAGE {stage.step}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-foreground">
                          {stage.title}
                        </div>
                        <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">
                          {stage.shortTool}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Stage Deep-Dive Inspector */}
                <div className="rounded-xl border border-border-strong bg-background/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Stage {activeStage.step} Deep Dive
                      </span>
                      <h3 className="mt-0.5 text-sm font-semibold text-foreground">
                        {activeStage.title}
                      </h3>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span className="rounded-md border border-border bg-surface px-2 py-1 font-mono text-secondary-foreground">
                        Runs in: {activeStage.whereItRuns}
                      </span>
                      <span className="rounded-md border border-border bg-surface px-2 py-1 font-mono text-secondary-foreground">
                        Storage: {activeStage.storageTier}
                      </span>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-secondary-foreground">
                    {activeStage.summary}
                  </p>

                  <div className="mt-4 grid gap-3 lg:grid-cols-3">
                    <div className="rounded-lg border border-border bg-surface p-3">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Tools, Models &amp; Features Used
                      </div>
                      <ul className="mt-2 space-y-1 font-mono text-[11px] text-foreground">
                        {activeStage.modelsAndTools.map((m) => (
                          <li key={m} className="flex items-start gap-1.5">
                            <span className="text-muted-foreground">•</span>
                            <span>{m}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-lg border border-border bg-surface p-3">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Example Input
                      </div>
                      <p className="mt-2 break-words font-mono text-[11px] leading-relaxed text-secondary-foreground">
                        {activeStage.inputExample}
                      </p>
                    </div>

                    <div className="rounded-lg border border-border bg-surface p-3">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Result Passed to Next Stage
                      </div>
                      <p className="mt-2 break-words font-mono text-[11px] leading-relaxed text-foreground">
                        {activeStage.outputExample}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* Section B: What Each Search Type Does (4 Interactive Mode Cards) */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                      The 4 Search Modes — What Each One Does &amp; When to Use It
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Click &ldquo;Try live in Lab&rdquo; on any card to execute a tailored example
                      against your real Vespa index.
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {SEARCH_TYPE_CARDS.map((card) => (
                    <div
                      key={card.id}
                      className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-foreground">{card.name}</h3>
                          <Badge tone={card.id === "hybrid" ? "accent" : "neutral"}>
                            {card.badge}
                          </Badge>
                        </div>

                        <p className="text-xs leading-relaxed text-secondary-foreground">
                          {card.howItWorks}
                        </p>

                        <dl className="space-y-1.5 border-t border-border pt-2.5 text-[11px]">
                          <div className="flex gap-2">
                            <dt className="w-24 shrink-0 font-mono text-muted-foreground">
                              Storage:
                            </dt>
                            <dd className="font-mono text-foreground">{card.storageUsed}</dd>
                          </div>
                          <div className="flex gap-2">
                            <dt className="w-24 shrink-0 font-mono text-muted-foreground">
                              Best for:
                            </dt>
                            <dd className="text-secondary-foreground">{card.bestFor}</dd>
                          </div>
                          <div className="flex gap-2">
                            <dt className="w-24 shrink-0 font-mono text-muted-foreground">
                              Trade-off:
                            </dt>
                            <dd className="text-muted-foreground">{card.limitation}</dd>
                          </div>
                        </dl>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between border-t border-border pt-3">
                        <span className="truncate font-mono text-[10px] text-muted-foreground">
                          Demo: &ldquo;{card.presetQuery}&rdquo;
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => trySearchTypeInLab(card)}
                          className="h-7 shrink-0 gap-1 text-xs"
                        >
                          Try live in Lab
                          <ArrowRight className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Section C: Where Data Lives (PostgreSQL vs Vespa Quick Map) */}
              <section className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                      <Database className="h-4 w-4 text-muted-foreground" />
                      Where Permanent Data Lives: PostgreSQL 16
                    </span>
                    <Link
                      href="/sync"
                      className="font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Inspect in /sync →
                    </Link>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-secondary-foreground">
                    All emails, attachments, headers JSONB, and OneDrive/Laserfiche documents are
                    stored durably in Docker volume <code className="font-mono">postgres_data</code>
                    . Search queries do <strong>not</strong> full-text scan PostgreSQL—Postgres is
                    used for ACID ingestion, exact ID lookups, and full-body hydration.
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-surface p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                      <MemoryStick className="h-4 w-4 text-muted-foreground" />
                      Where Search Executes: Vespa 8 Proton
                    </span>
                    <Link
                      href="/hardware"
                      className="font-mono text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Inspect RAM/Disk →
                    </Link>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-secondary-foreground">
                    Vespa keeps <code className="font-mono">768d bfloat16</code> HNSW vectors in{" "}
                    <strong>RAM</strong>, BM25 inverted indexes on <strong>Disk</strong> (
                    <code className="font-mono">vespa_data</code>), and cold metadata attributes{" "}
                    <strong>paged</strong> to disk—giving sub-40ms hybrid search across 73k+ emails.
                  </p>
                </div>
              </section>
            </div>
          ) : null}

          {/* ================================================================= */}
          {/* TAB 2: LIVE COMPARE LAB (3-MODE ARENA + SINGLE INSPECTOR)         */}
          {/* ================================================================= */}
          {activeTab === "lab" ? (
            <div className="space-y-5">
              {/* Guided Experiments Bar */}
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Guided Experiments — Click to Run BM25 vs Semantic vs Hybrid Side-by-Side
                  </span>
                  <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                    <button
                      type="button"
                      onClick={() => setLabMode("arena")}
                      className={cn(
                        "rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                        labMode === "arena"
                          ? "bg-surface-elevated text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      3-Mode Compare
                    </button>
                    <button
                      type="button"
                      onClick={() => setLabMode("single")}
                      className={cn(
                        "rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                        labMode === "single"
                          ? "bg-surface-elevated text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Single Mode
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {GUIDED_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => runGuidedPreset(preset)}
                      disabled={isRunning}
                      className="rounded-lg border border-border bg-background/70 px-2.5 py-1.5 text-left text-xs text-secondary-foreground transition-colors hover:border-border-strong hover:bg-surface-hover hover:text-foreground disabled:opacity-50 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {activeLesson ? (
                  <div className="mt-3 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs text-secondary-foreground">
                    <strong className="text-foreground">What to watch: </strong>
                    {activeLesson}
                  </div>
                ) : null}
              </div>

              {/* Search Input & Optional Structured YQL Filters */}
              <form
                onSubmit={handleSubmit}
                className="space-y-3 rounded-xl border border-border bg-surface p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {/* Schema target toggle */}
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
                    <button
                      type="button"
                      onClick={() => setTarget("email")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer",
                        target === "email"
                          ? "bg-surface-elevated text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Mail className="h-3.5 w-3.5" />
                      schema/email
                    </button>
                    <button
                      type="button"
                      onClick={() => setTarget("doc")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer",
                        target === "doc"
                          ? "bg-surface-elevated text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      schema/doc
                    </button>
                  </div>

                  {/* Query input */}
                  <div className="relative min-w-[240px] flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Enter any query to test Vespa retrieval live..."
                      className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                    />
                  </div>

                  {labMode === "single" ? (
                    <select
                      value={ranking}
                      onChange={(e) => setRanking(e.target.value as EmailRankingMode)}
                      className="h-9 rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                    >
                      <option value="hybrid">hybrid (RRF)</option>
                      <option value="semantic">semantic (768d HNSW)</option>
                      <option value="bm25">bm25 (lexical)</option>
                      {target === "email" ? (
                        <option value="recency_bm25">recency_bm25</option>
                      ) : null}
                    </select>
                  ) : null}

                  <select
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    className="h-9 rounded-lg border border-border bg-background px-2 font-mono text-xs text-foreground"
                    aria-label="Top-K limit"
                  >
                    <option value={5}>Top 5</option>
                    <option value={10}>Top 10</option>
                    <option value={15}>Top 15</option>
                  </select>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowFilters((v) => !v)}
                    className="h-9 gap-1.5 text-xs"
                  >
                    <Filter className="h-3.5 w-3.5" />
                    YQL Filters
                  </Button>

                  <Button type="submit" variant="primary" size="sm" disabled={isRunning} className="h-9 gap-1.5">
                    {isRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {labMode === "arena" ? "Compare 3 Modes" : "Run Search"}
                  </Button>
                </div>

                {/* Collapsible YQL Filter Bar */}
                {showFilters ? (
                  <div className="grid gap-2 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-4">
                    {target === "email" ? (
                      <>
                        <input
                          type="text"
                          value={sender}
                          onChange={(e) => setSender(e.target.value)}
                          placeholder="sender (e.g. Gokul, Muthu)"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={recipient}
                          onChange={(e) => setRecipient(e.target.value)}
                          placeholder="recipient (e.g. Priya)"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={dateFrom}
                          onChange={(e) => setDateFrom(e.target.value)}
                          placeholder="date_from (YYYY-MM-DD)"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={dateTo}
                          onChange={(e) => setDateTo(e.target.value)}
                          placeholder="date_to (YYYY-MM-DD)"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={mailbox}
                          onChange={(e) => setMailbox(e.target.value)}
                          placeholder="mailbox"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <input
                          type="text"
                          value={folder}
                          onChange={(e) => setFolder(e.target.value)}
                          placeholder="folder"
                          className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                        />
                        <select
                          value={hasAttachments}
                          onChange={(e) =>
                            setHasAttachments(e.target.value as "any" | "true" | "false")
                          }
                          className="h-8 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                        >
                          <option value="any">Attachments: Any</option>
                          <option value="true">Attachments: Required</option>
                          <option value="false">Attachments: None</option>
                        </select>
                        <label className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-2.5 text-xs text-secondary-foreground">
                          <input
                            type="checkbox"
                            checked={deduplicate}
                            onChange={(e) => setDeduplicate(e.target.checked)}
                          />
                          Collapse duplicate folders
                        </label>
                      </>
                    ) : (
                      <input
                        type="text"
                        value={docSource}
                        onChange={(e) => setDocSource(e.target.value)}
                        placeholder="doc source (onedrive, laserfiche)"
                        className="h-8 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                      />
                    )}
                  </div>
                ) : null}
              </form>

              {/* Results: 3-Mode Arena */}
              {labMode === "arena" ? (
                arenaSearch.data && arenaSets ? (
                  <div className="space-y-3">
                    {/* Plain-English RRF Explanation Banner */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-2.5 text-xs">
                      <span className="text-secondary-foreground">
                        <strong className="text-foreground">How Hybrid RRF merged results:</strong>{" "}
                        {arenaSets.hybFromBoth} agreed by both BM25 &amp; Semantic ·{" "}
                        {arenaSets.hybFromSemOnly} discovered only by 768d Semantic meaning ·{" "}
                        {arenaSets.hybFromBm25Only} discovered only by exact BM25 keywords.
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Click any hit to open full PostgreSQL record
                      </span>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-3">
                      <ArenaColumn
                        title="BM25 (Lexical)"
                        subtitle="Disk inverted index · exact words"
                        result={arenaSearch.data.bm25}
                        otherSets={[
                          { label: "Sem", ids: arenaSets.semIds },
                          { label: "Hyb", ids: arenaSets.hybIds },
                        ]}
                        onSelectCitation={setSelectedCitation}
                      />
                      <ArenaColumn
                        title="Semantic (768d HNSW)"
                        subtitle="In-RAM bfloat16 vectors · meaning"
                        result={arenaSearch.data.semantic}
                        otherSets={[
                          { label: "BM25", ids: arenaSets.bm25Ids },
                          { label: "Hyb", ids: arenaSets.hybIds },
                        ]}
                        onSelectCitation={setSelectedCitation}
                      />
                      <ArenaColumn
                        title="Hybrid (Global RRF)"
                        subtitle="Fuses BM25 + Semantic ranks"
                        result={arenaSearch.data.hybrid}
                        otherSets={[
                          { label: "BM25", ids: arenaSets.bm25Ids },
                          { label: "Sem", ids: arenaSets.semIds },
                        ]}
                        onSelectCitation={setSelectedCitation}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border bg-surface/50 px-6 py-12 text-center text-xs text-muted-foreground">
                    Pick any <strong>Guided Experiment</strong> above or click{" "}
                    <strong>Compare 3 Modes</strong> to inspect live BM25 vs 768d Semantic HNSW vs
                    Hybrid RRF results side-by-side.
                  </div>
                )
              ) : singleSearch.data &&
                (singleSearch.data.emailResult || singleSearch.data.docResult) ? (
                (() => {
                  const singleRes =
                    singleSearch.data.emailResult ?? singleSearch.data.docResult!;
                  return (
                    <ArenaColumn
                      title={`${singleRes.ranking.toUpperCase()} (${singleSearch.data.target})`}
                      subtitle={`Direct Vespa query · vector_source=${singleRes.vectorSource}`}
                      result={singleRes}
                      otherSets={[]}
                      onSelectCitation={setSelectedCitation}
                    />
                  );
                })()
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-surface/50 px-6 py-12 text-center text-xs text-muted-foreground">
                  Run a single-mode search above to inspect ranked hits and click any item for its
                  full PostgreSQL record.
                </div>
              )}
            </div>
          ) : null}

          {/* ================================================================= */}
          {/* TAB 3: 12-CASE GOLDEN ACCURACY EVALUATION                         */}
          {/* ================================================================= */}
          {activeTab === "eval" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    12-Case Automated Golden Retrieval Benchmark
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Runs 12 curated test cases (exact keywords, semantic paraphrases, attachments,
                    sender/recipient/date filters, and cross-source OneDrive/Laserfiche docs) across
                    BM25, 768d Semantic HNSW, and Hybrid RRF + BGE Cross-Encoder Reranker.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => goldenEval.mutate({ useReranker: true })}
                  disabled={goldenEval.isPending}
                  className="gap-1.5"
                >
                  {goldenEval.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FlaskConical className="h-3.5 w-3.5" />
                  )}
                  {goldenEval.isPending ? "Running 12 cases..." : "Run 12-Case Eval"}
                </Button>
              </div>

              {goldenEval.data ? (
                <div className="space-y-4">
                  {/* Scorecard Summary Cards */}
                  <div className="grid gap-3 md:grid-cols-3">
                    {(["bm25", "semantic", "hybrid"] as const).map((mode) => {
                      const row = goldenEval.data.summary[mode];
                      if (!row) return null;
                      return (
                        <div
                          key={mode}
                          className="rounded-xl border border-border bg-surface p-4"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-semibold uppercase text-foreground">
                              {mode === "hybrid" ? "Hybrid RRF + Reranker" : mode}
                            </span>
                            <Badge tone={row.recall_at_5_pct === 100 ? "success" : "neutral"}>
                              {row.passed}/{row.total} passed
                            </Badge>
                          </div>
                          <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                            <div>
                              <div className="text-[10px] text-muted-foreground">Recall@5</div>
                              <div className="font-semibold text-foreground">
                                {row.recall_at_5_pct.toFixed(1)}%
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-muted-foreground">MRR</div>
                              <div className="font-semibold text-foreground">
                                {row.mrr.toFixed(4)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-muted-foreground">Avg Lat</div>
                              <div className="font-semibold text-foreground">
                                {row.avg_latency_ms.toFixed(0)} ms
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Per-Case Hybrid Breakdown */}
                  <div className="overflow-hidden rounded-xl border border-border bg-surface">
                    <div className="flex items-center justify-between border-b border-border px-4 py-2.5 text-xs">
                      <span className="font-semibold text-foreground">
                        Per-Case Breakdown (Hybrid RRF + {goldenEval.data.reranker_model})
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Total suite: {formatLatency(goldenEval.data.total_duration_ms)}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                            <th className="px-4 py-2">Status</th>
                            <th className="px-4 py-2">Category</th>
                            <th className="px-4 py-2">Query</th>
                            <th className="px-4 py-2">Top Hit</th>
                            <th className="px-4 py-2 text-right">Rank</th>
                            <th className="px-4 py-2 text-right">Latency</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {(goldenEval.data.cases.hybrid ?? []).map((c) => (
                            <tr key={c.case_id} className="hover:bg-surface-hover/40">
                              <td className="px-4 py-2">
                                {c.passed ? (
                                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                ) : (
                                  <XCircle className="h-4 w-4 text-rose-400" />
                                )}
                              </td>
                              <td className="px-4 py-2 font-mono text-[11px] text-muted-foreground">
                                {c.category}
                              </td>
                              <td className="max-w-[260px] truncate px-4 py-2 text-foreground">
                                {c.query}
                              </td>
                              <td className="max-w-[240px] truncate px-4 py-2 text-secondary-foreground">
                                {c.top_hit || "—"}
                              </td>
                              <td className="px-4 py-2 text-right font-mono tabular-nums text-foreground">
                                {c.rank_found ? `#${c.rank_found}` : "—"}
                              </td>
                              <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                                {c.latency_ms.toFixed(0)} ms
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-surface/50 px-6 py-12 text-center text-xs text-muted-foreground">
                  Click <strong>Run 12-Case Eval</strong> above to measure live Recall@5 and MRR
                  across BM25, Semantic, and Hybrid RRF + Cross-Encoder Reranking.
                </div>
              )}
            </div>
          ) : null}

          {/* Clean Bottom Telemetry Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <Cpu className="h-3 w-3" />
                {info?.embeddingModel || "BAAI/bge-base-en-v1.5"}
              </span>
              <span className="inline-flex items-center gap-1">
                <Layers className="h-3 w-3" />
                {info?.vectorDimensions ?? 768}d {info?.vectorCellType ?? "bfloat16"}
              </span>
              <span className="inline-flex items-center gap-1">
                <HardDrive className="h-3 w-3" />
                {info?.distanceMetric || "prenormalized-angular"}
              </span>
            </span>
            <span>Click any search hit to inspect full PostgreSQL evidence</span>
          </div>
        </div>
      </div>

      <EvidenceDrawer citation={selectedCitation} onClose={() => setSelectedCitation(null)} />
    </div>
  );
}
