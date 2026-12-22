"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Compass,
  Copy,
  FileText,
  Mail,
  Paperclip,
  Pencil,
  RotateCcw,
  Terminal,
} from "lucide-react";

import { AgentTracePanel } from "@/components/chat/agent-trace-panel";
import { ChatComposer, type ChatFilterOverrides } from "@/components/chat/chat-composer";
import { CitationMarkdown } from "@/components/chat/citation-markdown";
import { EvidenceDrawer } from "@/components/chat/evidence-drawer";
import { ErrorBanner } from "@/components/shared/error-banner";
import { GenerativeUiRenderer } from "@/components/tasks/generative-ui-renderer";
import { useEmailStats } from "@/hooks/use-health-summary";
import { useSecurityMe } from "@/hooks/use-security";
import { copyTextSafely } from "@/lib/security-utils";
import { cn, formatLatency, formatNumber } from "@/lib/utils";
import { ragApi } from "@/services/domains/rag.api";
import { EMPTY_MESSAGES, useChatStore } from "@/store/chat-store";
import { useSecurityStore } from "@/store/security-store";
import { useUiStore } from "@/store/ui-store";

const TASK_OS_QUICK_PROMPTS = [
  {
    tag: "Dashboard",
    prompt: "Show me the live Task Management overview dashboard with KPIs, team workload, and overdue bottlenecks.",
  },
  {
    tag: "AI Triage",
    prompt: "Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees.",
  },
  {
    tag: "Smart Handoff",
    prompt: "Inspect TSK-1003 and propose a smart handoff to Gokul on UI Dev Team with Waiting For Confirmation status.",
  },
  {
    tag: "SLA & Reply",
    prompt: "Show all SLA-breached Critical & High priority tasks and draft an urgent update reply for TSK-1001.",
  },
] as const;

const QUICK_PROMPTS = [
  {
    tag: "Filter + Date",
    prompt: "Show me emails Gokul sent to Priya in December 2026",
  },
  {
    tag: "Cross-Source",
    prompt:
      "Does the Apex Cloud renewal meet our procurement policy discount target, and what is the uptime SLA?",
  },
  {
    tag: "Semantic",
    prompt: "Who did we approve to hire for the AI team and what is their compensation?",
  },
  {
    tag: "Attachments",
    prompt: "Show me emails with budget, quote, or benchmark attachments",
  },
] as const;

export function ChatWorkspace() {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const searchMode = useUiStore((s) => s.searchMode);
  const selectedSources = useUiStore((s) => s.selectedSources);
  const attachmentsOnly = useUiStore((s) => s.attachmentsOnly);
  const taskOsEnabled = useUiStore((s) => s.taskOsEnabled);
  const pendingTaskPrompt = useUiStore((s) => s.pendingTaskPrompt);
  const setPendingTaskPrompt = useUiStore((s) => s.setPendingTaskPrompt);

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const selectedCitation = useChatStore((s) => s.selectedCitation);
  const appendUserMessage = useChatStore((s) => s.appendUserMessage);
  const startAssistantStream = useChatStore((s) => s.startAssistantStream);
  const updateStreamStatus = useChatStore((s) => s.updateStreamStatus);
  const appendStreamTrace = useChatStore((s) => s.appendStreamTrace);
  const setStreamCitations = useChatStore((s) => s.setStreamCitations);
  const appendStreamUiBlock = useChatStore((s) => s.appendStreamUiBlock);
  const appendStreamToken = useChatStore((s) => s.appendStreamToken);
  const finalizeAssistantStream = useChatStore((s) => s.finalizeAssistantStream);
  const abortAssistantStream = useChatStore((s) => s.abortAssistantStream);
  const failAssistantStream = useChatStore((s) => s.failAssistantStream);
  const openCitation = useChatStore((s) => s.openCitation);
  const closeCitation = useChatStore((s) => s.closeCitation);

  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const selectedSgSlugs = useSecurityStore((s) => s.selectedSgSlugs);
  const meQuery = useSecurityMe();

  const activeSession =
    sessions.find((s) => s.id === activeSessionId && s.ownerUsername === activeMockUser) ?? null;
  const messages = activeSession?.messages ?? EMPTY_MESSAGES;
  const lastMsg = messages[messages.length - 1];

  const statsQuery = useEmailStats();

  const sgDisabledReason =
    mounted && !meQuery.isPending && selectedSgSlugs.length === 0
      ? "Select at least one Security Group above to search or chat (fail-closed)."
      : null;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [
    messages.length,
    lastMsg?.content.length,
    lastMsg?.agentTrace?.length,
    lastMsg?.liveStatus,
    isStreaming,
  ]);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const handleSend = async (question: string, filters: ChatFilterOverrides = {}) => {
    if (selectedSgSlugs.length === 0) {
      return;
    }
    const priorHistory = messages
      .filter((m) => !m.error && !m.isStreaming && m.content.trim().length > 0)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    const lastAssistantWithCitations = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && m.citations && m.citations.length > 0);

    const priorCitations = (lastAssistantWithCitations?.citations ?? []).map((c) => ({
      citationId: c.citationId,
      sourceType: c.sourceType,
      documentId: c.documentId,
      title: c.title,
      sender: c.sender,
    }));

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const startedAt = performance.now();
    const sessionId = appendUserMessage(question, searchMode);
    const assistantMsgId = startAssistantStream(sessionId, searchMode);
    setIsStreaming(true);

    let finalized = false;
    try {
      const finalResult = await ragApi.chatStream(
        {
          question,
          mode: searchMode,
          sources: [...selectedSources],
          topK: 5,
          sender: filters.sender,
          recipient: filters.recipient,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          docSource: filters.docSource,
          hasAttachments: attachmentsOnly ? true : undefined,
          securityGroupIds: selectedSgSlugs,
          history: priorHistory,
          previousCitations: priorCitations,
          enableTaskTools: taskOsEnabled,
        },
        {
          onStatus: (st) => updateStreamStatus(sessionId, assistantMsgId, st.label),
          onTrace: (step) => appendStreamTrace(sessionId, assistantMsgId, step),
          onCitations: (cits) => setStreamCitations(sessionId, assistantMsgId, cits),
          onUiBlock: (block) => appendStreamUiBlock(sessionId, assistantMsgId, block),
          onToken: (delta) => appendStreamToken(sessionId, assistantMsgId, delta),
          onDone: (res) => {
            finalized = true;
            finalizeAssistantStream(sessionId, assistantMsgId, res);
          },
        },
        controller.signal
      );

      if (!finalized && finalResult) {
        finalizeAssistantStream(sessionId, assistantMsgId, finalResult);
      } else if (!finalized) {
        abortAssistantStream(sessionId, assistantMsgId, performance.now() - startedAt);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        abortAssistantStream(sessionId, assistantMsgId, performance.now() - startedAt);
        return;
      }
      const message = err instanceof Error ? err.message : "Agentic RAG stream failed.";
      failAssistantStream(sessionId, assistantMsgId, question, message);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsStreaming(false);
    }
  };

  const handleCopy = async (id: string, content: string) => {
    const ok = await copyTextSafely(content);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const totalEmailsLabel =
    mounted && statsQuery.data ? `${formatNumber(statsQuery.data.totalEmails)} emails` : "workspace";

  // Auto-dispatch prompts sent from the /tasks Executive Dashboard or Split Inspector
  useEffect(() => {
    if (mounted && pendingTaskPrompt && !isStreaming && selectedSgSlugs.length > 0) {
      const q = pendingTaskPrompt;
      setPendingTaskPrompt(null);
      void handleSend(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, pendingTaskPrompt, isStreaming, selectedSgSlugs.length]);

  const activeQuickPrompts = mounted && taskOsEnabled ? TASK_OS_QUICK_PROMPTS : QUICK_PROMPTS;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Scrollable Thread / Empty Viewport */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
        {messages.length === 0 ? (
          <div className="mx-auto flex min-h-full max-w-[780px] flex-col justify-center py-10">
            <div className="animate-enter space-y-6">
              <div className="space-y-1.5">
                <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                  {mounted && taskOsEnabled
                    ? "Enterprise Knowledge & AI Task OS"
                    : "Enterprise Knowledge Assistant"}
                </h1>
                <p className="font-mono text-xs tabular-nums text-muted-foreground">
                  {!mounted || statsQuery.isPending
                    ? "Connecting to Vespa + PostgreSQL..."
                    : `${formatNumber(statsQuery.data?.totalEmails ?? 0)} emails · ${formatNumber(statsQuery.data?.vespaSynced ?? 0)} synced · ${formatNumber(statsQuery.data?.totalAttachments ?? 0)} attachments · 768d bfloat16${taskOsEnabled ? " · Task OS Active" : ""}`}
                </p>
              </div>

              {/* Minimal 1-Line Prompt Rows (IDE Style) */}
              <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                {activeQuickPrompts.map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => void handleSend(item.prompt)}
                    disabled={isStreaming || Boolean(sgDisabledReason)}
                    className="group flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="w-24 shrink-0 font-mono text-[11px] text-muted-foreground">
                        {item.tag}
                      </span>
                      <span className="truncate text-[13px] text-secondary-foreground group-hover:text-foreground">
                        {item.prompt}
                      </span>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
                <p>
                  Tips: type <span className="text-foreground">/</span> for commands (
                  <span className="text-foreground">
                    {mounted && taskOsEnabled ? "/triage, /dashboard, /handoff" : "/sender, /to, /date"}
                  </span>
                  ), <span className="text-foreground">@</span> for context, or{" "}
                  <span className="text-foreground">Ctrl+K</span> to jump anywhere.
                </p>
                {mounted && taskOsEnabled ? (
                  <Link
                    href="/tasks?tour=1"
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 font-sans text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover"
                  >
                    <Compass className="h-3 w-3 text-sky-400" />
                    60-sec Task OS Tour
                  </Link>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-[780px] space-y-6 py-5 pb-8">
            {messages.map((msg, idx) =>
              msg.role === "user" ? (
                <div
                  key={msg.id}
                  className="group relative rounded-xl border border-border bg-surface px-4 py-3"
                >
                  <p className="pr-14 text-[13.5px] leading-relaxed text-foreground whitespace-pre-wrap">
                    {msg.content}
                  </p>
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      onClick={() => setDraftText(msg.content)}
                      aria-label="Edit prompt"
                      title="Edit in chatbox"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg.id, msg.content)}
                      aria-label="Copy prompt"
                      title="Copy"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="animate-enter flex items-start gap-3">
                  <div
                    className={cn(
                      "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-secondary-foreground",
                      msg.isStreaming && "animate-pulse border-border-strong text-foreground"
                    )}
                  >
                    <Terminal className="h-3 w-3" aria-hidden="true" />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2.5">
                    {msg.error ? (
                      <ErrorBanner
                        title="Request interrupted"
                        message={msg.error.message}
                        requestId={msg.error.requestId}
                        onRetry={() => void handleSend(msg.error!.retryQuestion)}
                      />
                    ) : (
                      <>
                        {msg.isStreaming || (msg.agentTrace && msg.agentTrace.length > 0) ? (
                          <AgentTracePanel
                            trace={msg.agentTrace ?? []}
                            totalLatencyMs={msg.totalLatencyMs}
                            mode={msg.mode}
                            citationsCount={msg.citations?.length}
                            isStreaming={Boolean(msg.isStreaming)}
                            liveStatus={msg.liveStatus}
                            hasContent={msg.content.trim().length > 0}
                          />
                        ) : null}

                        {msg.content ? (
                          <div>
                            <CitationMarkdown
                              content={msg.content}
                              citations={msg.citations ?? []}
                              onSelectCitation={openCitation}
                            />
                            {msg.isStreaming ? (
                              <span
                                aria-label="Streaming response"
                                className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-foreground align-middle"
                              />
                            ) : null}
                          </div>
                        ) : msg.stoppedByUser ? (
                          <p className="font-mono text-xs text-muted-foreground">
                            Generation stopped before answer started.
                          </p>
                        ) : null}

                        {/* Inline Generative UI Widgets (Analytics, Task Tables, Approval Diffs, Triage, Replies) */}
                        {msg.uiBlocks && msg.uiBlocks.length > 0 ? (
                          <GenerativeUiRenderer
                            blocks={msg.uiBlocks}
                            onAskFollowUp={(q) => void handleSend(q)}
                          />
                        ) : null}

                        {/* Compact Horizontal Source Pills Strip */}
                        {msg.citations && msg.citations.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {msg.citations.map((cit) => (
                              <button
                                key={`${msg.id}-${cit.citationId}-${cit.documentId}`}
                                type="button"
                                onClick={() => openCitation(cit)}
                                title={`Inspect ${cit.title}${cit.sender ? ` (${cit.sender})` : ""}`}
                                className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-left text-[11px] transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
                              >
                                <span className="font-mono font-semibold text-foreground">
                                  {cit.citationId}
                                </span>
                                {cit.sourceType === "email" ? (
                                  <Mail className="h-3 w-3 shrink-0 text-muted-foreground" />
                                ) : (
                                  <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                                )}
                                <span className="truncate text-secondary-foreground">
                                  {cit.title}
                                </span>
                                {cit.attachmentNames.length > 0 ? (
                                  <Paperclip className="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                                ) : null}
                              </button>
                            ))}
                          </div>
                        ) : null}

                        {/* Minimal Footer (shown once stream finishes or stops) */}
                        {!msg.isStreaming ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              {msg.stoppedByUser
                                ? `Stopped · ${formatLatency(msg.totalLatencyMs)}`
                                : `${msg.modelUsed || msg.providerUsed} · ${formatLatency(msg.totalLatencyMs)}`}
                            </span>

                            <div className="flex items-center gap-1">
                              {idx > 0 && messages[idx - 1]?.role === "user" ? (
                                <button
                                  type="button"
                                  onClick={() => void handleSend(messages[idx - 1].content)}
                                  disabled={isStreaming}
                                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40 cursor-pointer"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Retry
                                </button>
                              ) : null}
                              {msg.content ? (
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(msg.id, msg.content)}
                                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-foreground cursor-pointer"
                                >
                                  {copiedId === msg.id ? (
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
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              )
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Pinned Antigravity-Style Command Chatbox */}
      <ChatComposer
        onSend={(q, filters) => void handleSend(q, filters)}
        onStop={handleStop}
        isPending={isStreaming}
        externalDraft={draftText}
        onExternalDraftConsumed={() => setDraftText(null)}
        corpusCountLabel={totalEmailsLabel}
        disabledReason={sgDisabledReason}
      />

      {/* Full PostgreSQL Evidence Drawer */}
      <EvidenceDrawer citation={selectedCitation} onClose={closeCitation} />
    </div>
  );
}
