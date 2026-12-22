"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  GitBranch,
  Inbox,
  Lightbulb,
  Mail,
  Paperclip,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  User,
  Users,
  Wand2,
  X,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import {
  DepartmentPill,
  PRIORITY_META,
  STATUS_META,
  TaskPriorityBadge,
  TaskSlaBadge,
  TaskStatusBadge,
} from "@/components/tasks/task-badges";
import {
  TaskWalkthroughModal,
  type TasksSubTab,
} from "@/components/tasks/task-walkthrough-modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useTaskAnalytics, useTaskCapabilities, useTaskList } from "@/hooks/use-tasks";
import { cn } from "@/lib/utils";
import type { TaskPriority, TaskStatus } from "@/services/domains/tasks.api";
import { useSecurityStore } from "@/store/security-store";
import { useUiStore } from "@/store/ui-store";

const TEAM_COLORS = ["#818cf8", "#38bdf8", "#f59e0b", "#10b981", "#f43f5e", "#a78bfa", "#71717a"];
const AGE_COLORS = ["#38bdf8", "#f59e0b", "#f43f5e", "#be123c"];

const TOOLTIP_STYLE = {
  backgroundColor: "var(--surface-elevated)",
  border: "1px solid var(--border-strong)",
  borderRadius: "8px",
  fontSize: "11px",
  color: "var(--foreground)",
};

const AI_PLAYBOOKS = [
  {
    id: "triage",
    title: "AI Bulk Triage Unassigned Queue",
    legacy: "Legacy: 45 min reading emails & picking assignees 1-by-1",
    impact: "AI: 10 sec load-balanced matrix with 1-click approval",
    description:
      "Classifies unassigned Accounting, Payment & IssuesPC emails by urgency, matches teams, and picks the least-loaded specialist.",
    prompt:
      "Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees and priorities.",
    icon: Sparkles,
    accent: "text-amber-400",
  },
  {
    id: "handoff",
    title: "One-Sentence Smart Handoff",
    legacy: "Legacy: Edit 5 dropdowns + next person rereads whole thread",
    impact: "AI: Before/After Diff Card + auto-written Handoff Brief",
    description:
      "Hands off Kavitha's Accounting reply testing task (TSK-1003) to Gokul on UI Dev Team with an instant context summary.",
    prompt:
      "Inspect TSK-1003 and propose a smart handoff to Gokul on UI Dev Team with waiting_confirmation status and a concise handoff summary.",
    icon: ArrowRightLeft,
    accent: "text-sky-400",
  },
  {
    id: "sla",
    title: "SLA Breach Escalation & Urgent Reply",
    legacy: "Legacy: Missed 4 PM wire cutoffs buried in inbox",
    impact: "AI: Instant breach detection + grounded client reply draft",
    description:
      "Surfaces critical SLA-breached tasks and drafts an editable client update for the $485k Apex Custody wire cutoff (TSK-1001).",
    prompt:
      "Show all Critical and High priority SLA-breached tasks, then draft a professional status update reply for TSK-1001.",
    icon: ShieldAlert,
    accent: "text-rose-400",
  },
  {
    id: "subtasks",
    title: "Multi-Team Change Request Decomposition",
    legacy: "Legacy: Single flat ticket bounced across 3 departments",
    impact: "AI: Parallel UI, API & QA sub-tasks in one approval",
    description:
      "Breaks down complex client Change Requests into coordinated parallel sub-tasks with team owners while keeping one email thread.",
    prompt:
      "Inspect TSK-1023 (Blackrock Ops Desk onboarding) and propose parallel sub-tasks across DevOps, Support Team, and QA Testing Team.",
    icon: GitBranch,
    accent: "text-indigo-400",
  },
  {
    id: "docpack",
    title: "Document Pack & Policy Verification",
    legacy: "Legacy: Switch to Laserfiche/OneDrive, download, re-upload",
    impact: "AI: Finds & links internal policy doc directly to the task",
    description:
      "Searches authorized OneDrive & Laserfiche policies and proposes linking the matching compliance document to Meridian's bank change (TSK-1005).",
    prompt:
      "Find the most relevant internal procurement or compliance policy document and propose linking it to TSK-1005.",
    icon: FileText,
    accent: "text-emerald-400",
  },
  {
    id: "stalled",
    title: "Nudge Stalled 'Waiting Confirmation' Clients",
    legacy: "Legacy: Tasks sit forgotten for weeks waiting on sign-off",
    impact: "AI: Spots 5+ day stalls & drafts polite follow-up email",
    description:
      "Finds tasks waiting for client confirmation (like Helios W-8BEN-E tax update TSK-1007) and drafts a ready-to-send nudge.",
    prompt:
      "Show all tasks in waiting_confirmation status and draft a polite follow-up email for TSK-1007.",
    icon: Mail,
    accent: "text-sky-300",
  },
] as const;

export function TasksDashboard() {
  const router = useRouter();
  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const setPendingTaskPrompt = useUiStore((s) => s.setPendingTaskPrompt);

  // Clean 3-tab IA: My Queue | Analytics | AI Workflows
  const [activeTab, setActiveTab] = useState<TasksSubTab>("queue");
  const [tourOpen, setTourOpen] = useState(false);

  // AI Workflows prompt input
  const [aiPrompt, setAiPrompt] = useState("");

  // Shared filters (Analytics clicks seamlessly apply here & jump to Queue!)
  const [dateWindow, setDateWindow] = useState<number | undefined>(30);
  const [department, setDepartment] = useState<string>("");
  const [team, setTeam] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [priorityFilter, setPriorityFilter] = useState<string>("");
  const [agingBucket, setAgingBucket] = useState<string>("");
  const [mineOnly, setMineOnly] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [searchText, setSearchText] = useState("");

  // Show gentle 1-time guided tour for first-time visitors (or if triggered via ?tour=1)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tour") === "1") {
        setTourOpen(true);
        return;
      }
      const seen = window.localStorage.getItem("vespa-task-tour-seen");
      if (!seen) {
        setTourOpen(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const capsQuery = useTaskCapabilities();
  const analyticsQuery = useTaskAnalytics({
    date_window_days: dateWindow,
    department: department || undefined,
    team: team || undefined,
  });

  const listQuery = useTaskList({
    date_window_days: dateWindow,
    department: department || undefined,
    team: team || undefined,
    status: statusFilter || undefined,
    priority: priorityFilter || undefined,
    aging_bucket: agingBucket || undefined,
    mine_only: mineOnly || undefined,
    overdue_only: overdueOnly || undefined,
    search: searchText.trim() || undefined,
    limit: 60,
  });

  const dispatchAiPrompt = (prompt: string) => {
    const clean = prompt.trim();
    if (!clean) return;
    setPendingTaskPrompt(clean);
    router.push("/");
  };

  const clearQueueFilters = () => {
    setDepartment("");
    setTeam("");
    setStatusFilter("");
    setPriorityFilter("");
    setAgingBucket("");
    setMineOnly(false);
    setOverdueOnly(false);
    setSearchText("");
  };

  /** Drill down from any Analytics chart/KPI straight into the filtered Queue tab. */
  const drillToQueue = (applyFilter: () => void) => {
    clearQueueFilters();
    applyFilter();
    setActiveTab("queue");
  };

  const activeFilters = useMemo(() => {
    const chips: { label: string; clear: () => void }[] = [];
    if (mineOnly) chips.push({ label: "My Open Tasks", clear: () => setMineOnly(false) });
    if (overdueOnly) chips.push({ label: "SLA Breached / Overdue", clear: () => setOverdueOnly(false) });
    if (statusFilter) chips.push({ label: `Status: ${statusFilter.replace("_", " ")}`, clear: () => setStatusFilter("") });
    if (priorityFilter) chips.push({ label: `Priority: ${priorityFilter}`, clear: () => setPriorityFilter("") });
    if (department) chips.push({ label: `Dept: ${department}`, clear: () => setDepartment("") });
    if (team) chips.push({ label: `Team: ${team}`, clear: () => setTeam("") });
    if (agingBucket) chips.push({ label: `Age: ${agingBucket}`, clear: () => setAgingBucket("") });
    if (searchText.trim()) chips.push({ label: `Query: "${searchText.trim()}"`, clear: () => setSearchText("") });
    return chips;
  }, [mineOnly, overdueOnly, statusFilter, priorityFilter, department, team, agingBucket, searchText]);

  const analytics = analyticsQuery.data;
  const kpis = analytics?.kpis;
  const tasks = listQuery.data?.items ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Guided Interactive Walkthrough Modal */}
      <TaskWalkthroughModal
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        onSelectTab={(tab) => setActiveTab(tab)}
      />

      {/* Minimal, Breathable Sticky Sub-Header with 3 Focused Sub-Tabs */}
      <div className="shrink-0 border-b border-border bg-surface/60 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3">
          {/* Left: Clean Identity */}
          <div className="flex items-center gap-2.5">
            <h1 className="text-sm font-semibold tracking-tight text-foreground sm:text-base">
              Task Management
            </h1>
            <span className="hidden rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
              {analytics?.active_user_name || activeMockUser} · {kpis?.total_tasks ?? "—"} tasks
            </span>
          </div>

          {/* Center: 3 Calm Sub-Tabs */}
          <div
            role="tablist"
            aria-label="Task Management sections"
            className="inline-flex items-center rounded-xl border border-border bg-background p-0.5 text-xs"
          >
            {[
              {
                id: "queue" as const,
                label: "My Queue",
                icon: Inbox,
                badge: kpis ? kpis.total_tasks - kpis.completed_tasks : undefined,
              },
              {
                id: "analytics" as const,
                label: "Analytics",
                icon: BarChart3,
              },
              {
                id: "workflows" as const,
                label: "AI Workflows",
                icon: Wand2,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer",
                    active
                      ? "bg-surface-elevated text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                  {typeof tab.badge === "number" ? (
                    <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-secondary-foreground">
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Right: Guided Tour + Refresh */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTourOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover cursor-pointer"
            >
              <Compass className="h-3.5 w-3.5 text-sky-400" />
              <span>Guided Tour</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void analyticsQuery.refetch();
                void listQuery.refetch();
              }}
              aria-label="Refresh tasks"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  (analyticsQuery.isFetching || listQuery.isFetching) && "animate-spin"
                )}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Main Scrollable Viewport for Active Sub-Tab */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-[1320px] space-y-5 pb-10">
          {analyticsQuery.isError ? (
            <ErrorBanner
              title="Could not load Task Management data"
              message={
                analyticsQuery.error instanceof Error
                  ? analyticsQuery.error.message
                  : "Make sure Task Management is enabled and seeded."
              }
              onRetry={() => void analyticsQuery.refetch()}
            />
          ) : null}

          {/* ================================================================= */}
          {/* SUB-TAB 1: MY QUEUE (Calm, Action-First Operational Inbox)        */}
          {/* ================================================================= */}
          {activeTab === "queue" ? (
            <div className="animate-enter space-y-5">
              {/* 4 Focused Action Cards (Zero Overload) */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  {
                    label: "My Open Tasks",
                    value: kpis?.my_open_tasks ?? 0,
                    hint: `Assigned to ${activeMockUser}`,
                    icon: User,
                    color: "text-sky-400",
                    active: mineOnly,
                    onClick: () => {
                      clearQueueFilters();
                      setMineOnly(true);
                    },
                  },
                  {
                    label: "Unassigned Queue",
                    value: kpis?.unassigned_tasks ?? 0,
                    hint: "Needs routing",
                    icon: Inbox,
                    color: "text-amber-400",
                    active: statusFilter === "unassigned",
                    cta: {
                      label: "AI Triage",
                      onClick: () =>
                        dispatchAiPrompt(
                          "Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees."
                        ),
                    },
                    onClick: () => {
                      clearQueueFilters();
                      setStatusFilter("unassigned");
                    },
                  },
                  {
                    label: "SLA Breached",
                    value: kpis?.sla_breached_tasks ?? 0,
                    hint: "Past due window",
                    icon: AlertTriangle,
                    color: "text-rose-400",
                    active: overdueOnly,
                    onClick: () => {
                      clearQueueFilters();
                      setOverdueOnly(true);
                    },
                  },
                  {
                    label: "Waiting Sign-Off",
                    value: kpis?.waiting_confirmation_tasks ?? 0,
                    hint: "Client / UAT confirmation",
                    icon: Clock,
                    color: "text-indigo-400",
                    active: statusFilter === "waiting_confirmation",
                    onClick: () => {
                      clearQueueFilters();
                      setStatusFilter("waiting_confirmation");
                    },
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.label}
                      onClick={card.onClick}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === "Enter" && card.onClick()}
                      className={cn(
                        "flex flex-col justify-between rounded-xl border p-4 transition-all cursor-pointer",
                        card.active
                          ? "border-foreground bg-surface-elevated"
                          : "border-border bg-surface hover:border-border-strong hover:bg-surface-hover/40"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          {card.label}
                        </span>
                        <Icon className={cn("h-4 w-4", card.color)} />
                      </div>
                      <div className="mt-2.5 flex items-end justify-between gap-2">
                        <div>
                          {analyticsQuery.isLoading ? (
                            <Skeleton className="h-7 w-10" />
                          ) : (
                            <p className={cn("font-mono text-2xl font-semibold tabular-nums", card.color)}>
                              {card.value}
                            </p>
                          )}
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{card.hint}</p>
                        </div>
                        {card.cta ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              card.cta.onClick();
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover cursor-pointer"
                          >
                            <Sparkles className="h-3 w-3 text-amber-400" />
                            {card.cta.label}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Clean Single-Line Filter & Search Bar */}
              <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-surface p-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search tasks by meaning, client, or key (e.g. 'wire cutoff', 'invoice', 'TSK-1006')..."
                    className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by department"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="">All Departments</option>
                    {(capsQuery.data?.departments ?? ["Accounting", "Payment Teams", "IssuesPC", "Issues_CR"]).map(
                      (d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      )
                    )}
                  </select>
                  <select
                    aria-label="Filter by team"
                    value={team}
                    onChange={(e) => setTeam(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="">All Teams</option>
                    {(capsQuery.data?.teams ?? []).map((tm) => (
                      <option key={tm} value={tm}>
                        {tm}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="">All Statuses</option>
                    <option value="unassigned">Unassigned</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="waiting_confirmation">Waiting Confirmation</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              {/* Active Filter Chips */}
              {activeFilters.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-mono text-[10px] uppercase text-muted-foreground">
                    Showing ({listQuery.data?.total ?? 0}):
                  </span>
                  {activeFilters.map((chip) => (
                    <span
                      key={chip.label}
                      className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface px-2 py-0.5 text-foreground"
                    >
                      {chip.label}
                      <button
                        type="button"
                        onClick={chip.clear}
                        aria-label={`Remove ${chip.label}`}
                        className="text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={clearQueueFilters}
                    className="ml-1 font-mono text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              ) : null}

              {/* Breathable Operational Task List */}
              <div className="overflow-hidden rounded-2xl border border-border bg-surface">
                {listQuery.isLoading ? (
                  <div className="space-y-2 p-4">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <Skeleton key={i} className="h-14 w-full" />
                    ))}
                  </div>
                ) : tasks.length === 0 ? (
                  <div className="px-6 py-12 text-center text-xs text-muted-foreground">
                    No tasks match these filters under your active Security Groups.
                  </div>
                ) : (
                  <div className="divide-y divide-border/70">
                    {tasks.map((task) => (
                      <div
                        key={task.id}
                        onClick={() => openTaskInspector(task.task_key)}
                        className="group flex flex-col gap-2.5 px-4 py-3.5 transition-colors hover:bg-surface-hover/40 lg:flex-row lg:items-center lg:justify-between cursor-pointer"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {task.task_key}
                            </span>
                            <TaskStatusBadge status={task.status} />
                            <TaskPriorityBadge priority={task.priority} />
                            <TaskSlaBadge
                              slaStatus={task.sla_status}
                              overdueDays={task.overdue_days}
                            />
                            <DepartmentPill department={task.department} />
                          </div>
                          <p className="truncate text-[13.5px] font-medium text-foreground group-hover:underline">
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="h-3 w-3" />
                              {task.client_org}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <User className="h-3 w-3" />
                              {task.assignee_name || "Unassigned"} · {task.team}
                            </span>
                            {task.subtask_count > 0 ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                                <GitBranch className="h-3 w-3" />
                                {task.subtask_completed_count}/{task.subtask_count} subtasks
                              </span>
                            ) : null}
                            {task.attachment_count > 0 ? (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[10px]">
                                <Paperclip className="h-3 w-3" />
                                {task.attachment_count}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openTaskInspector(task.task_key)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface-hover cursor-pointer"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              dispatchAiPrompt(
                                `Inspect ${task.task_key} (${task.title}) and propose the best next handoff or grounded reply.`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
                          >
                            <Sparkles className="h-3 w-3 text-sky-400" />
                            Ask AI
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {/* ================================================================= */}
          {/* SUB-TAB 2: ANALYTICS (Pure Executive Dashboard — Click to Act)    */}
          {/* ================================================================= */}
          {activeTab === "analytics" ? (
            <div className="animate-enter space-y-5">
              {/* Calm Analytics Scope Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Click any KPI card, chart bar, or donut slice to jump directly into those tasks in{" "}
                  <span className="font-medium text-foreground">My Queue</span>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-[11px]">
                    {[
                      { label: "7D", val: 7 },
                      { label: "30D", val: 30 },
                      { label: "90D", val: 90 },
                      { label: "All", val: undefined },
                    ].map((w) => (
                      <button
                        key={w.label}
                        type="button"
                        onClick={() => setDateWindow(w.val)}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-mono transition-colors cursor-pointer",
                          dateWindow === w.val
                            ? "bg-surface-elevated font-semibold text-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="Analytics department filter"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="h-8 rounded-lg border border-border bg-surface px-2.5 text-xs text-foreground"
                  >
                    <option value="">All Departments</option>
                    {(capsQuery.data?.departments ?? ["Accounting", "Payment Teams", "IssuesPC", "Issues_CR"]).map(
                      (d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              {/* 6-Card Executive KPI Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {[
                  {
                    label: "My Open",
                    value: kpis?.my_open_tasks ?? 0,
                    icon: User,
                    color: "text-sky-400",
                    action: () => drillToQueue(() => setMineOnly(true)),
                  },
                  {
                    label: "All Open",
                    value: kpis?.all_open_tasks ?? 0,
                    icon: Users,
                    color: "text-indigo-400",
                    action: () => drillToQueue(() => setStatusFilter("all_open")),
                  },
                  {
                    label: "Unassigned",
                    value: kpis?.unassigned_tasks ?? 0,
                    icon: Inbox,
                    color: "text-amber-400",
                    action: () => drillToQueue(() => setStatusFilter("unassigned")),
                  },
                  {
                    label: "Waiting Sign-Off",
                    value: kpis?.waiting_confirmation_tasks ?? 0,
                    icon: Clock,
                    color: "text-amber-300",
                    action: () => drillToQueue(() => setStatusFilter("waiting_confirmation")),
                  },
                  {
                    label: "SLA Breached",
                    value: kpis?.sla_breached_tasks ?? 0,
                    icon: AlertTriangle,
                    color: "text-rose-400",
                    action: () => drillToQueue(() => setOverdueOnly(true)),
                  },
                  {
                    label: "Completed",
                    value: kpis?.completed_tasks ?? 0,
                    icon: CheckCircle2,
                    color: "text-emerald-400",
                    action: () => drillToQueue(() => setStatusFilter("completed")),
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.label}
                      type="button"
                      onClick={card.action}
                      className="flex flex-col justify-between rounded-xl border border-border bg-surface p-3.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover/40 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-muted-foreground">{card.label}</span>
                        <Icon className={cn("h-3.5 w-3.5", card.color)} />
                      </div>
                      <p className={cn("mt-2 font-mono text-2xl font-semibold tabular-nums", card.color)}>
                        {analyticsQuery.isLoading ? "—" : card.value}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Concise AI Operational Insights */}
              {analytics?.ai_insights?.length ? (
                <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5 text-xs">
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div className="space-y-0.5 text-secondary-foreground">
                      {analytics.ai_insights.map((ins, i) => (
                        <p key={i}>{ins}</p>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      dispatchAiPrompt(
                        "Give me an executive daily briefing across all active tasks, highlighting top SLA breaches and unassigned bottlenecks."
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                    AI Briefing
                  </button>
                </div>
              ) : null}

              {/* 6-Chart Bento Grid */}
              {analyticsQuery.isLoading ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-[250px] w-full rounded-xl" />
                  ))}
                </div>
              ) : analytics ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {/* Chart 1: Tasks by Status */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Tasks Status</h2>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {analytics.kpis.total_tasks} total
                      </span>
                    </div>
                    <div className="flex h-[200px] items-center gap-3">
                      <div className="h-[180px] w-[165px] shrink-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={analytics.by_status}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={48}
                              outerRadius={72}
                              paddingAngle={2}
                              onClick={(entry) => {
                                if (entry?.key) drillToQueue(() => setStatusFilter(String(entry.key)));
                              }}
                            >
                              {analytics.by_status.map((item) => {
                                const k = (item.key as TaskStatus) || "open";
                                return (
                                  <Cell
                                    key={item.name}
                                    fill={STATUS_META[k]?.chartColor ?? "#38bdf8"}
                                    className="cursor-pointer outline-none"
                                  />
                                );
                              })}
                            </Pie>
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                        {analytics.by_status.map((item) => {
                          const k = (item.key as TaskStatus) || "open";
                          return (
                            <button
                              key={item.name}
                              type="button"
                              onClick={() => drillToQueue(() => setStatusFilter(k))}
                              className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-surface-hover cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5 truncate text-secondary-foreground">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: STATUS_META[k]?.chartColor ?? "#38bdf8" }}
                                />
                                <span className="truncate">{item.name}</span>
                              </span>
                              <span className="font-mono tabular-nums text-foreground">
                                {item.value}{" "}
                                <span className="text-muted-foreground">({item.percentage}%)</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Chart 2: Tasks by Teams */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Active Workload by Team</h2>
                      <span className="font-mono text-[10px] text-muted-foreground">click bar to view</span>
                    </div>
                    <div className="h-[200px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={analytics.by_team}
                          layout="vertical"
                          margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                          <XAxis type="number" tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={108}
                            tick={{ fontSize: 10.5, fill: "var(--muted-foreground)" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Bar
                            dataKey="value"
                            name="Active Tasks"
                            radius={[0, 4, 4, 0]}
                            barSize={14}
                            onClick={(entry) => {
                              if (entry?.name) drillToQueue(() => setTeam(String(entry.name)));
                            }}
                          >
                            {analytics.by_team.map((item, idx) => (
                              <Cell
                                key={item.name}
                                fill={TEAM_COLORS[idx % TEAM_COLORS.length]}
                                className="cursor-pointer"
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Chart 3: Overdue Tasks by Age */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Overdue Tasks by Age</h2>
                      <span className="font-mono text-[10px] text-rose-400">
                        {analytics.kpis.overdue_tasks} overdue
                      </span>
                    </div>
                    <div className="h-[200px] w-full">
                      {analytics.overdue_by_age.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-xs text-emerald-400">
                          Zero overdue tasks in this scope.
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={analytics.overdue_by_age}
                            margin={{ top: 8, right: 12, left: -16, bottom: 4 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                            <XAxis
                              dataKey="name"
                              tick={{ fontSize: 10.5, fill: "var(--muted-foreground)" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              allowDecimals={false}
                              tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                            <Bar
                              dataKey="value"
                              name="Overdue"
                              radius={[4, 4, 0, 0]}
                              barSize={34}
                              onClick={(entry) => {
                                if (entry?.name) {
                                  drillToQueue(() => {
                                    setOverdueOnly(true);
                                    setAgingBucket(String(entry.name));
                                  });
                                }
                              }}
                            >
                              {analytics.overdue_by_age.map((item, idx) => (
                                <Cell
                                  key={item.name}
                                  fill={AGE_COLORS[idx % AGE_COLORS.length]}
                                  className="cursor-pointer"
                                />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* Chart 4: Open vs Completed Velocity */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Open vs Completed Velocity</h2>
                      <span className="font-mono text-[10px] text-muted-foreground">14-day trend</span>
                    </div>
                    <div className="h-[200px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={analytics.open_vs_closed}
                          margin={{ top: 8, right: 10, left: -20, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                          <XAxis
                            dataKey="date"
                            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Legend wrapperStyle={{ fontSize: "10px" }} />
                          <Area
                            type="monotone"
                            dataKey="open"
                            name="Opened"
                            stroke="#38bdf8"
                            fill="#38bdf8"
                            fillOpacity={0.14}
                            strokeWidth={2}
                          />
                          <Area
                            type="monotone"
                            dataKey="completed"
                            name="Completed"
                            stroke="#10b981"
                            fill="#10b981"
                            fillOpacity={0.16}
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Chart 5: Tasks by Department */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Tasks by Department</h2>
                      <span className="font-mono text-[10px] text-muted-foreground">stacked status</span>
                    </div>
                    <div className="h-[200px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={analytics.by_department}
                          margin={{ top: 8, right: 10, left: -16, bottom: 4 }}
                          onClick={(state) => {
                            if (state?.activeLabel) {
                              drillToQueue(() => setDepartment(String(state.activeLabel)));
                            }
                          }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                          <XAxis
                            dataKey="department"
                            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            allowDecimals={false}
                            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Legend wrapperStyle={{ fontSize: "10px" }} />
                          <Bar dataKey="completed" name="Completed" stackId="a" fill="#10b981" />
                          <Bar dataKey="waiting_confirmation" name="Waiting" stackId="a" fill="#f59e0b" />
                          <Bar dataKey="in_progress" name="In Progress" stackId="a" fill="#818cf8" />
                          <Bar dataKey="open" name="Open" stackId="a" fill="#38bdf8" />
                          <Bar dataKey="unassigned" name="Unassigned" stackId="a" fill="#71717a" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Chart 6: Tasks by Priority */}
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-foreground">Tasks by Priority</h2>
                      <span className="font-mono text-[10px] text-muted-foreground">SLA tiers</span>
                    </div>
                    <div className="flex h-[200px] items-center gap-3">
                      <div className="h-[180px] w-[165px] shrink-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={analytics.by_priority}
                              dataKey="value"
                              nameKey="name"
                              innerRadius={44}
                              outerRadius={72}
                              paddingAngle={2}
                              onClick={(entry) => {
                                if (entry?.key) drillToQueue(() => setPriorityFilter(String(entry.key)));
                              }}
                            >
                              {analytics.by_priority.map((item) => {
                                const p = (item.key as TaskPriority) || "medium";
                                return (
                                  <Cell
                                    key={item.name}
                                    fill={PRIORITY_META[p]?.chartColor ?? "#38bdf8"}
                                    className="cursor-pointer outline-none"
                                  />
                                );
                              })}
                            </Pie>
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                        {analytics.by_priority.map((item) => {
                          const p = (item.key as TaskPriority) || "medium";
                          return (
                            <button
                              key={item.name}
                              type="button"
                              onClick={() => drillToQueue(() => setPriorityFilter(p))}
                              className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-surface-hover cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5 text-secondary-foreground">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: PRIORITY_META[p]?.chartColor ?? "#38bdf8" }}
                                />
                                {item.name}
                              </span>
                              <span className="font-mono tabular-nums text-foreground">
                                {item.value}{" "}
                                <span className="text-muted-foreground">({item.percentage}%)</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* ================================================================= */}
          {/* SUB-TAB 3: AI WORKFLOWS (Command Center + Legacy vs AI Playbooks) */}
          {/* ================================================================= */}
          {activeTab === "workflows" ? (
            <div className="animate-enter space-y-6">
              {/* Centered Calm AI Command Box */}
              <div className="rounded-2xl border border-border-strong bg-surface p-5 sm:p-6">
                <div className="mx-auto max-w-[760px] space-y-3 text-center">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-sky-400">
                    <Sparkles className="h-3 w-3" />
                    Prompt-First Enterprise Workflows · Human-in-the-Loop Safe
                  </div>
                  <h2 className="text-lg font-semibold tracking-tight text-foreground">
                    Ask AI to analyze, route, hand off, or reply to any email task
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Every write action generates an editable Before → After Approval Card before touching the database.
                  </p>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      dispatchAiPrompt(aiPrompt);
                    }}
                    className="relative pt-1"
                  >
                    <Sparkles className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-sky-400" />
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="Try: 'Hand off TSK-1003 to Gokul on UI Dev Team' or 'Triage unassigned IssuesPC tasks'..."
                      className="h-11 w-full rounded-xl border border-border-strong bg-background pr-28 pl-10 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!aiPrompt.trim()}
                      className="absolute top-1/2 right-1.5 inline-flex h-8 -translate-y-1/2 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      Run in Chat
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </form>

                  {/* Quick Slash Command Cheat-Sheet */}
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[11px]">
                    <span className="font-mono text-[10px] text-muted-foreground">Slash commands:</span>
                    {[
                      { cmd: "/briefing", prompt: "Give me my executive daily task briefing with analytics and my open tasks." },
                      { cmd: "/dashboard", prompt: "Show me the live Task Management overview dashboard with KPIs and charts." },
                      { cmd: "/triage", prompt: "Run AI bulk triage on the unassigned email tasks and recommend assignees." },
                      { cmd: "/overdue", prompt: "Show all overdue and SLA-breached tasks grouped by urgency." },
                      { cmd: "/my-tasks", prompt: "Show my open tasks assigned to me with priority and SLA status." },
                    ].map((s) => (
                      <button
                        key={s.cmd}
                        type="button"
                        onClick={() => dispatchAiPrompt(s.prompt)}
                        className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
                      >
                        {s.cmd}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 6 Interactive "Legacy vs New AI" Workflow Playbooks */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      One-Click Enterprise Playbooks — See the Workflow Impact
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Each playbook compares the legacy production steps against the new AI-native workflow. Click any card to run it live.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                  {AI_PLAYBOOKS.map((pb) => {
                    const Icon = pb.icon;
                    return (
                      <div
                        key={pb.id}
                        className="flex flex-col justify-between rounded-xl border border-border bg-surface p-4 transition-colors hover:border-border-strong"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background">
                              <Icon className={cn("h-3.5 w-3.5", pb.accent)} />
                            </div>
                            <h4 className="text-[13px] font-semibold text-foreground">{pb.title}</h4>
                          </div>

                          <p className="text-xs leading-relaxed text-secondary-foreground">
                            {pb.description}
                          </p>

                          <div className="space-y-1 rounded-lg border border-border bg-background/70 p-2.5 text-[11px]">
                            <p className="text-muted-foreground">{pb.legacy}</p>
                            <p className="font-medium text-emerald-400">{pb.impact}</p>
                          </div>
                        </div>

                        <div className="mt-4 flex justify-end">
                          <button
                            type="button"
                            onClick={() => dispatchAiPrompt(pb.prompt)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90 cursor-pointer"
                          >
                            Try Live
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
