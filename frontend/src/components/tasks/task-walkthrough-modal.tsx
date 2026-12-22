"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Inbox,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/ui-store";

export type TasksSubTab = "queue" | "analytics" | "workflows";

interface WalkthroughStep {
  id: string;
  eyebrow: string;
  title: string;
  summary: string;
  tabTarget: TasksSubTab;
  legacyWay: string;
  newAiWay: string;
  impactMetric: string;
  highlights: string[];
  icon: typeof Sparkles;
  accent: string;
}

const TOUR_STEPS: readonly WalkthroughStep[] = [
  {
    id: "welcome",
    eyebrow: "Welcome · 1 of 5",
    title: "Meet Your AI-Native Task Management OS",
    summary:
      "Every incoming department email (Accounting, Payment Teams, IssuesPC, Issues_CR) becomes a live, ACL-protected task — now split into 3 focused tabs so you only see what you need, when you need it.",
    tabTarget: "queue",
    legacyWay: "Bounce across static dashboards, status tables, edit forms, and separate email windows.",
    newAiWay: "Calm 3-tab workspace (My Queue · Analytics · AI Workflows) + a universal Prompt Box.",
    impactMetric: "Zero clutter · Instant RAG Only / Task OS switch in top bar",
    highlights: [
      "Switch cleanly between 'RAG Only' and 'Task OS' in the top header at any time.",
      "Every task & metric automatically respects your Security Group ACLs and active user role.",
      "Click any task row to open the 4-tab Split Inspector without losing your place.",
    ],
    icon: Sparkles,
    accent: "text-sky-400",
  },
  {
    id: "queue",
    eyebrow: "Tab 1 · 2 of 5",
    title: "My Queue — Your Calm Operational Inbox",
    summary:
      "Start your day here without chart overload. Four clickable priority cards highlight exactly what needs action now: My Open, Unassigned, SLA Breached, and Waiting Sign-Off.",
    tabTarget: "queue",
    legacyWay: "Open multiple status tabs and manually click into every email just to check urgency.",
    newAiWay: "Auto-computed SLA status (4h Critical / 24h High), dwell timers, and 1-click Split Inspector.",
    impactMetric: "Find critical wire cutoffs & 502 outages in <3 seconds",
    highlights: [
      "Click any row to view the full Email Thread, edit Task Details, manage Sub-Tasks, link Laserfiche/OneDrive docs, and audit Activity.",
      "Semantic + keyword search finds tasks by meaning (e.g. 'wire cutoff' or 'invoice variance').",
      "Clean canonical statuses eliminate legacy drift like 'Unassigned' vs 'Unassinged'.",
    ],
    icon: Inbox,
    accent: "text-indigo-400",
  },
  {
    id: "analytics",
    eyebrow: "Tab 2 · 3 of 5",
    title: "Analytics — Click Any Chart to Act",
    summary:
      "All 6 executive charts live cleanly in their own dedicated tab. Unlike static reports, every KPI card, donut slice, and team bar is interactive.",
    tabTarget: "analytics",
    legacyWay: "Read-only dashboard charts that force you to manually recreate filters in another screen.",
    newAiWay: "Click any bar or slice (e.g. '2-5 Weeks Overdue' or 'UI Dev Team') to jump straight into that filtered queue.",
    impactMetric: "1 click from executive chart → actionable task list",
    highlights: [
      "Persona-aware 'My Open Tasks' updates immediately when switching users.",
      "Live AI Executive Insights highlight overloaded teams and SLA bottlenecks automatically.",
      "Filter by 7D / 30D / 90D / All, Department, or Team in one bar.",
    ],
    icon: BarChart3,
    accent: "text-emerald-400",
  },
  {
    id: "workflows",
    eyebrow: "Tab 3 · 4 of 5",
    title: "AI Workflows & Universal Prompt Box",
    summary:
      "Instead of clicking 8 dropdowns per ticket, use the AI Workflows tab — or type /, @, or plain English in Agentic Chat — to triage queues, hand off tasks, split sub-tasks, attach Document Pack files, and draft replies.",
    tabTarget: "workflows",
    legacyWay: "45+ minutes manually routing unassigned emails and rewriting context for the next team.",
    newAiWay: "10-second AI Bulk Triage, auto-written Smart Handoff briefs, and policy-grounded replies.",
    impactMetric: "Up to 80% less manual routing & handoff overhead",
    highlights: [
      "Type /triage, /dashboard, /my-tasks, /overdue, or /handoff right inside the chat prompt box.",
      "Mention @Accounting, @IssuesPC, @UIDev, or @TSK-1001 directly in natural language.",
      "One-click workflow playbooks in the AI Workflows tab let new users run real tasks immediately.",
    ],
    icon: Wand2,
    accent: "text-amber-400",
  },
  {
    id: "safety",
    eyebrow: "Enterprise Safety · 5 of 5",
    title: "Human-in-the-Loop Approvals & Full Audit Trail",
    summary:
      "AI never silently edits a task, reassigns ownership, or sends an external email. Every proposed change renders a transparent Before → After Approval Card.",
    tabTarget: "workflows",
    legacyWay: "Basic flat text history with no handoff context or dwell-time visibility.",
    newAiWay: "Editable Approval Diff Cards + rich Activity Timeline logging dwell time & AI-assisted badges.",
    impactMetric: "100% human control · Immutable audit compliance",
    highlights: [
      "Review exact Before → After diffs and tweak status, priority, or handoff notes before clicking 'Approve & Apply'.",
      "Click 'Discard' anytime to cancel with zero database writes.",
      "Every approved handoff, sub-task, linked doc, and reply is recorded in the Task Activity Timeline.",
    ],
    icon: ShieldCheck,
    accent: "text-emerald-400",
  },
];

interface TaskWalkthroughModalProps {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: TasksSubTab) => void;
}

export function TaskWalkthroughModal({
  open,
  onClose,
  onSelectTab,
}: TaskWalkthroughModalProps) {
  const router = useRouter();
  const setPendingTaskPrompt = useUiStore((s) => s.setPendingTaskPrompt);
  const [stepIdx, setStepIdx] = useState(0);

  if (!open) return null;

  const step = TOUR_STEPS[stepIdx];
  const Icon = step.icon;
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  const goToStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIdx));
    setStepIdx(clamped);
    onSelectTab(TOUR_STEPS[clamped].tabTarget);
  };

  const handleFinish = () => {
    try {
      window.localStorage.setItem("vespa-task-tour-seen", "1");
    } catch {
      // ignore
    }
    onClose();
  };

  const handleTryLiveTriage = () => {
    handleFinish();
    setPendingTaskPrompt(
      "Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees."
    );
    router.push("/");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI Task Management OS Guided Walkthrough"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[3px]"
    >
      <div className="animate-enter w-full max-w-[640px] overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl">
        {/* Top Progress Strip */}
        <div className="flex items-center justify-between border-b border-border bg-surface-elevated/80 px-5 py-3">
          <div className="flex items-center gap-2">
            <Icon className={cn("h-4 w-4", step.accent)} />
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {step.eyebrow}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {/* Progress dots */}
            <div className="flex items-center gap-1.5">
              {TOUR_STEPS.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  aria-label={`Go to step ${idx + 1}`}
                  onClick={() => goToStep(idx)}
                  className={cn(
                    "h-1.5 rounded-full transition-all cursor-pointer",
                    idx === stepIdx
                      ? "w-5 bg-foreground"
                      : idx < stepIdx
                        ? "w-1.5 bg-emerald-400"
                        : "w-1.5 bg-border-strong"
                  )}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={handleFinish}
              aria-label="Close guided tour"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              {step.title}
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-secondary-foreground">
              {step.summary}
            </p>
          </div>

          {/* Workflow Impact Comparison Card (Legacy vs New AI Way) */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/60 p-3.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Legacy Workflow
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {step.legacyWay}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                New AI Task OS
              </p>
              <p className="mt-1 text-xs leading-relaxed text-foreground">
                {step.newAiWay}
              </p>
            </div>
          </div>

          {/* Impact Pill */}
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-elevated/60 px-3 py-2 text-xs">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="font-medium text-foreground">Workflow Impact:</span>
            <span className="text-secondary-foreground">{step.impactMetric}</span>
          </div>

          {/* Key Highlights */}
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            {step.highlights.map((h) => (
              <li key={h} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="leading-relaxed">{h}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-elevated/50 px-5 py-3.5">
          <button
            type="button"
            onClick={handleFinish}
            className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
          >
            Skip tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirst ? (
              <button
                type="button"
                onClick={() => goToStep(stepIdx - 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
            ) : null}

            {!isLast ? (
              <button
                type="button"
                onClick={() => goToStep(stepIdx + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 cursor-pointer"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleFinish}
                  className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover cursor-pointer"
                >
                  Explore Workspace
                </button>
                <button
                  type="button"
                  onClick={handleTryLiveTriage}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Try Live AI Triage
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
