"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleAlert, Loader2 } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn, formatLatency } from "@/lib/utils";
import type { AgentTraceStep } from "@/services/adapters/types";

interface AgentTracePanelProps {
  trace: readonly AgentTraceStep[];
  totalLatencyMs?: number;
  mode?: string;
  citationsCount?: number;
  isStreaming?: boolean;
  liveStatus?: string | null;
  hasContent?: boolean;
  onQuickAsk?: (question: string) => void;
}

function parsePlannedArgs(note?: string | null): { tool?: string; args?: Record<string, unknown> } {
  if (!note) return {};
  const m = note.match(/([a-z_]+)\((\{[\s\S]*\})\)/i);
  if (!m) return {};
  try {
    return { tool: m[1], args: JSON.parse(m[2]) as Record<string, unknown> };
  } catch {
    return { tool: m[1] };
  }
}

function stepLabel(step: AgentTraceStep, hadZeroMatches: boolean): { text: string; warn?: boolean } {
  const f = step.filters || {};

  if (step.action === "agent_plan" || step.action === "plan_query") {
    const { tool, args } = parsePlannedArgs(step.note);
    const tools = Array.isArray(f.planned_tools)
      ? (f.planned_tools as string[])
      : tool
        ? [tool]
        : [];
    const sender = args?.sender ? String(args.sender) : null;
    const query = args?.query ? String(args.query).trim() : null;

    if (tools.includes("search_emails")) {
      if (sender && query) return { text: `Planned email search from ${sender} about "${query}"` };
      if (sender) return { text: `Planned email search from ${sender}` };
      if (query) return { text: `Planned email search for "${query}"` };
      return { text: "Planned email search" };
    }
    if (tools.includes("search_documents")) {
      return { text: query ? `Planned document search for "${query}"` : "Planned document search" };
    }
    if (tools.includes("get_full_records")) {
      return { text: "Opening full text of prior sources" };
    }
    if (tools.includes("get_corpus_stats")) {
      return { text: "Checking workspace counts" };
    }
    return { text: "Analyzed your request" };
  }

  if (step.action === "embed_query") {
    return {
      text: f.cache_hit === true ? "Matched query meaning (cached)" : "Encoded query meaning for search",
    };
  }

  if (step.action === "retrieve") {
    const isDoc = step.tool.includes("doc");
    const noun = isDoc ? "document" : "email";
    const sender = f.sender ? ` from ${String(f.sender)}` : "";
    if (step.hitsReturned === 0) {
      return { text: `Searched ${noun}s${sender} — no matches`, warn: true };
    }
    return {
      text: `Found ${step.hitsReturned} matching ${noun}${step.hitsReturned === 1 ? "" : "s"}${sender}`,
    };
  }

  if (step.action === "rerank") {
    const cin = Number(f.candidates_in ?? step.hitsReturned);
    const kept = Number(f.kept ?? step.hitsReturned);
    if (cin > kept) {
      return { text: `Ranked ${cin} results and kept top ${kept}` };
    }
    return { text: `Verified relevance of ${kept} ${kept === 1 ? "result" : "results"}` };
  }

  if (step.action === "fetch_full_records") {
    return {
      text: `Loaded full text of ${step.hitsReturned} ${step.hitsReturned === 1 ? "record" : "records"}`,
    };
  }

  if (step.action === "corpus_stats") {
    const emails = typeof f.emails === "number" ? f.emails.toLocaleString() : "?";
    const docs = typeof f.documents === "number" ? f.documents.toLocaleString() : "?";
    return { text: `Checked inventory (${emails} emails, ${docs} docs)` };
  }

  if (step.action === "direct_reply") {
    return {
      text: hadZeroMatches ? "Confirmed no matching records found" : "Replied directly from conversation",
      warn: hadZeroMatches,
    };
  }

  const citCount = Number(f.citation_count ?? step.hitsReturned ?? 0);
  return {
    text:
      citCount > 0
        ? `Generated answer from ${citCount} ${citCount === 1 ? "source" : "sources"}`
        : "Generated answer",
  };
}

export function AgentTracePanel({
  trace,
  totalLatencyMs,
  citationsCount,
  isStreaming = false,
  liveStatus,
  hasContent = false,
}: AgentTracePanelProps) {
  const [open, setOpen] = useState(isStreaming);
  const [showTech, setShowTech] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const userToggledRef = useRef(false);
  const startTimeRef = useRef<number>(Date.now());

  // Live elapsed timer while streaming
  useEffect(() => {
    if (!isStreaming) return;
    startTimeRef.current = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - startTimeRef.current);
    }, 100);
    return () => window.clearInterval(id);
  }, [isStreaming]);

  // Auto-open while thinking; smoothly auto-collapse when done unless the user manually clicked
  useEffect(() => {
    if (userToggledRef.current) return;
    if (isStreaming) {
      setOpen(true);
    } else if (trace.length > 0) {
      setOpen(false);
    }
  }, [isStreaming, trace.length]);

  const handleOpenChange = (next: boolean) => {
    userToggledRef.current = true;
    setOpen(next);
  };

  const summary = useMemo(() => {
    const retrieveSteps = trace.filter((s) => s.action === "retrieve");
    const fetchSteps = trace.filter((s) => s.action === "fetch_full_records");
    const statsSteps = trace.filter((s) => s.action === "corpus_stats");
    const rerankStep = trace.find((s) => s.action === "rerank");
    const sender = retrieveSteps.find((s) => s.filters?.sender)?.filters?.sender;
    const totalHits = retrieveSteps.reduce((acc, s) => acc + s.hitsReturned, 0);
    const finalCitations =
      citationsCount ??
      (rerankStep ? rerankStep.hitsReturned : fetchSteps[0]?.hitsReturned ?? totalHits);

    const isPureChat =
      retrieveSteps.length === 0 && fetchSteps.length === 0 && statsSteps.length === 0;
    const hadZeroMatches = retrieveSteps.length > 0 && finalCitations === 0;

    let headline = `Completed in ${trace.length} steps`;
    if (isPureChat) {
      headline = "Answered directly";
    } else if (statsSteps.length > 0 && finalCitations === 0) {
      headline = "Checked workspace inventory";
    } else if (fetchSteps.length > 0) {
      headline = `Read ${finalCitations} full ${finalCitations === 1 ? "source" : "sources"}`;
    } else if (hadZeroMatches) {
      headline = sender ? `Checked emails from ${String(sender)} · No matches` : "No matching sources found";
    } else if (sender) {
      headline = `Found ${finalCitations} ${finalCitations === 1 ? "email" : "emails"} from ${String(sender)}`;
    } else if (finalCitations > 0) {
      headline = `Found ${finalCitations} relevant ${finalCitations === 1 ? "source" : "sources"}`;
    }

    const totalMs =
      totalLatencyMs && totalLatencyMs > 0
        ? totalLatencyMs
        : trace.reduce((acc, s) => acc + (s.latencyMs || 0), 0);

    return { headline, hadZeroMatches, totalMs };
  }, [trace, totalLatencyMs, citationsCount]);

  if (!isStreaming && (!trace || trace.length === 0)) return null;

  const activeHeadline = isStreaming
    ? hasContent
      ? "Writing answer"
      : liveStatus || "Thinking..."
    : summary.headline;

  const displayMs = isStreaming ? elapsedMs : summary.totalMs;

  return (
    <Collapsible open={open} onOpenChange={handleOpenChange} className="mb-2.5">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-surface hover:text-foreground cursor-pointer"
          aria-expanded={open}
        >
          {isStreaming ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground" aria-hidden="true" />
          ) : open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className={cn("font-medium", isStreaming ? "text-foreground" : "text-secondary-foreground")}>
            {activeHeadline}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            · {formatLatency(displayMs)}
          </span>
        </button>
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-1.5 ml-2 border-l border-border pl-3.5 py-1">
        <ol className="space-y-1.5">
          {trace.map((step) => {
            const info = stepLabel(step, summary.hadZeroMatches);
            return (
              <li
                key={`${step.step}-${step.action}-${step.tool}`}
                className="flex items-start justify-between gap-3 text-xs"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {info.warn ? (
                    <CircleAlert
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <span className="text-secondary-foreground">{info.text}</span>
                    {showTech ? (
                      <p className="mt-0.5 font-mono text-[10px] text-muted-foreground break-all">
                        {step.action} ({step.tool})
                        {step.note ? ` · ${step.note}` : ""}
                      </p>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {formatLatency(step.latencyMs)}
                </span>
              </li>
            );
          })}

          {isStreaming && liveStatus ? (
            <li className="flex items-start justify-between gap-3 text-xs">
              <div className="flex min-w-0 items-start gap-2">
                <Loader2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="text-foreground">{liveStatus}</span>
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                live
              </span>
            </li>
          ) : null}
        </ol>

        {trace.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowTech((v) => !v)}
            className={cn(
              "mt-2 text-[11px] text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            )}
          >
            {showTech ? "Hide technical details" : "Show technical details"}
          </button>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
