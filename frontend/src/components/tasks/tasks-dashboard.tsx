"use client";

import { useMemo, useState } from "react";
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
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  Inbox,
  Layers,
  Lightbulb,
  Paperclip,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  User,
  Users,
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

export function TasksDashboard() {
  const router = useRouter();
  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const setPendingTaskPrompt = useUiStore((s) => s.setPendingTaskPrompt);

  // Command bar AI input
  const [aiPrompt, setAiPrompt] = useState("");

  // Dashboard filters
  const [dateWindow, setDateWindow] = useState<number | undefined>(30);
  const [department, setDepartment] = useState<string>("");
  const [team, setTeam] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [priorityFilter, setPriorityFilter] = useState<string>("");
  const [agingBucket, setAgingBucket] = useState<string>("");
  const [mineOnly, setMineOnly] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [searchText, setSearchText] = useState("");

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

  const activeFilters = useMemo(() => {
    const chips: { label: string; clear: () => void }[] = [];
    if (mineOnly) chips.push({ label: "My Open Tasks", clear: () => setMineOnly(false) });
    if (overdueOnly) chips.push({ label: "Overdue / SLA Breached", clear: () => setOverdueOnly(false) });
    if (statusFilter) chips.push({ label: `Status: ${statusFilter}`, clear: () => setStatusFilter("") });
    if (priorityFilter) chips.push({ label: `Priority: ${priorityFilter}`, clear: () => setPriorityFilter("") });
    if (department) chips.push({ label: `Dept: ${department}`, clear: () => setDepartment("") });
    if (team) chips.push({ label: `Team: ${team}`, clear: () => setTeam("") });
    if (agingBucket) chips.push({ label: `Overdue Age: ${agingBucket}`, clear: () => setAgingBucket("") });
    if (searchText.trim()) chips.push({ label: `Query: "${searchText.trim()}"`, clear: () => setSearchText("") });
    return chips;
  }, [mineOnly, overdueOnly, statusFilter, priorityFilter, department, team, agingBucket, searchText]);

  const analytics = analyticsQuery.data;
  const kpis = analytics?.kpis;
  const tasks = listQuery.data?.items ?? [];

  const handleAnalyzeActiveSlice = () => {
    const desc = activeFilters.map((c) => c.label).join(", ");
    dispatchAiPrompt(
      desc
        ? `Analyze the tasks matching (${desc}): summarize SLA risks, bottlenecks, and suggest concrete next actions or handoffs.`
        : "Give me an executive briefing across all active tasks, highlighting top SLA risks and unassigned workload."
    );
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-5 sm:px-6">
      <div className="mx-auto max-w-[1380px] space-y-5 pb-10">
        {/* Top Executive Header + Embedded AI Command Bar */}
        <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                  Task Management Command Center
                </h1>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-400">
                  ACL-Scoped · {analytics?.active_user_name || activeMockUser}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Real-time email-to-task analytics, SLA aging radar, and one-click AI handoffs &amp; triage.
              </p>
            </div>

            {/* Global Scope Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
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

              <button
                type="button"
                onClick={() => {
                  void analyticsQuery.refetch();
                  void listQuery.refetch();
                }}
                aria-label="Refresh task analytics"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", (analyticsQuery.isFetching || listQuery.isFetching) && "animate-spin")}
                />
              </button>
            </div>
          </div>

          {/* Embedded AI Quick-Ask Prompt Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              dispatchAiPrompt(aiPrompt);
            }}
            className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <Sparkles className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-sky-400" />
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Ask AI Task OS: 'Triage unassigned IssuesPC tasks', 'Hand off TSK-1003 to Gokul', or 'Draft urgent reply for TSK-1001'..."
                className="h-9 w-full rounded-xl border border-border-strong bg-background pr-24 pl-9 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
              />
              <button
                type="submit"
                disabled={!aiPrompt.trim()}
                className="absolute top-1 right-1 inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-[11px] font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                Ask AI
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  dispatchAiPrompt(
                    "Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees."
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                AI Bulk Triage
              </button>
              <button
                type="button"
                onClick={() =>
                  dispatchAiPrompt(
                    "Find all Critical or High-priority SLA-breached tasks and propose an escalation update."
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-medium text-rose-400 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 cursor-pointer"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                SLA Escalations
              </button>
            </div>
          </form>
        </div>

        {analyticsQuery.isError ? (
          <ErrorBanner
            title="Could not load Task Management analytics"
            message={
              analyticsQuery.error instanceof Error
                ? analyticsQuery.error.message
                : "Make sure Task Management is enabled and seeded."
            }
            onRetry={() => void analyticsQuery.refetch()}
          />
        ) : null}

        {/* 6-Card Clickable Executive KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {[
            {
              label: "My Open Tasks",
              value: kpis?.my_open_tasks ?? 0,
              sub: `Assigned to ${activeMockUser}`,
              icon: User,
              color: "text-sky-400",
              active: mineOnly,
              onClick: () => {
                clearQueueFilters();
                setMineOnly(true);
              },
            },
            {
              label: "All Open Tasks",
              value: kpis?.all_open_tasks ?? 0,
              sub: "Open & In Progress",
              icon: Users,
              color: "text-indigo-400",
              active: statusFilter === "all_open",
              onClick: () => {
                clearQueueFilters();
                setStatusFilter("all_open");
              },
            },
            {
              label: "Unassigned Queue",
              value: kpis?.unassigned_tasks ?? 0,
              sub: "Ready for AI Triage",
              icon: Inbox,
              color: "text-amber-400",
              active: statusFilter === "unassigned",
              onClick: () => {
                clearQueueFilters();
                setStatusFilter("unassigned");
              },
            },
            {
              label: "Waiting Confirmation",
              value: kpis?.waiting_confirmation_tasks ?? 0,
              sub: "Client / UAT Sign-off",
              icon: Clock,
              color: "text-amber-300",
              active: statusFilter === "waiting_confirmation",
              onClick: () => {
                clearQueueFilters();
                setStatusFilter("waiting_confirmation");
              },
            },
            {
              label: "SLA Breached",
              value: kpis?.sla_breached_tasks ?? 0,
              sub: `${kpis?.overdue_tasks ?? 0} past due date`,
              icon: AlertTriangle,
              color: "text-rose-400",
              active: overdueOnly,
              onClick: () => {
                clearQueueFilters();
                setOverdueOnly(true);
              },
            },
            {
              label: "Completed",
              value: kpis?.completed_tasks ?? 0,
              sub: `of ${kpis?.total_tasks ?? 0} total`,
              icon: CheckCircle2,
              color: "text-emerald-400",
              active: statusFilter === "completed",
              onClick: () => {
                clearQueueFilters();
                setStatusFilter("completed");
              },
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className={cn(
                  "flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer",
                  card.active
                    ? "border-foreground bg-surface-elevated"
                    : "border-border bg-surface hover:border-border-strong hover:bg-surface-hover/50"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">{card.label}</span>
                  <Icon className={cn("h-4 w-4 shrink-0", card.color)} />
                </div>
                <div className="mt-2">
                  {analyticsQuery.isLoading ? (
                    <Skeleton className="h-7 w-12" />
                  ) : (
                    <p className={cn("font-mono text-2xl font-semibold tabular-nums", card.color)}>
                      {card.value}
                    </p>
                  )}
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{card.sub}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* AI Executive Insights Strip */}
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
              onClick={handleAnalyzeActiveSlice}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-sky-400" />
              Executive AI Briefing
            </button>
          </div>
        ) : null}

        {/* 6-Chart Interactive Recharts Bento Grid */}
        {analyticsQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[260px] w-full rounded-xl" />
            ))}
          </div>
        ) : analytics ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* Chart 1: Tasks by Status (Donut) */}
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-foreground">Tasks Status</h2>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {analytics.kpis.total_tasks} total · click to filter
                </span>
              </div>
              <div className="flex h-[200px] items-center gap-3">
                <div className="h-[180px] w-[170px] shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analytics.by_status}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={48}
                        outerRadius={74}
                        paddingAngle={2}
                        onClick={(entry) => {
                          if (entry?.key) setStatusFilter(String(entry.key));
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
                        onClick={() => setStatusFilter(k)}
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

            {/* Chart 2: Active Workload by Teams */}
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-foreground">Tasks by Teams</h2>
                <span className="font-mono text-[10px] text-muted-foreground">active load</span>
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
                        if (entry?.name) setTeam(String(entry.name));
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
                        name="Overdue Tasks"
                        radius={[4, 4, 0, 0]}
                        barSize={34}
                        onClick={(entry) => {
                          if (entry?.name) {
                            setOverdueOnly(true);
                            setAgingBucket(String(entry.name));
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

            {/* Chart 4: Open vs Closed Velocity (14d) */}
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-foreground">Open vs Completed Velocity</h2>
                <span className="font-mono text-[10px] text-muted-foreground">last 14 days</span>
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

            {/* Chart 5: Tasks by Department (Stacked Bar) */}
            <div className="rounded-xl border border-border bg-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-foreground">Tasks by Department</h2>
                <span className="font-mono text-[10px] text-muted-foreground">stacked by status</span>
              </div>
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={analytics.by_department}
                    margin={{ top: 8, right: 10, left: -16, bottom: 4 }}
                    onClick={(state) => {
                      if (state?.activeLabel) setDepartment(String(state.activeLabel));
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
                <span className="font-mono text-[10px] text-muted-foreground">SLA exposure</span>
              </div>
              <div className="flex h-[200px] items-center gap-3">
                <div className="h-[180px] w-[170px] shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analytics.by_priority}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={44}
                        outerRadius={74}
                        paddingAngle={2}
                        onClick={(entry) => {
                          if (entry?.key) setPriorityFilter(String(entry.key));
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
                        onClick={() => setPriorityFilter(p)}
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

        {/* Interactive Operational Task Queue */}
        <div className="overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="flex flex-col gap-3 border-b border-border bg-surface-elevated/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold text-foreground">Live Task Queue</h2>
              <span className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                {listQuery.data?.total ?? 0} tasks
              </span>
              {activeFilters.length > 0 ? (
                <button
                  type="button"
                  onClick={handleAnalyzeActiveSlice}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-400 hover:bg-sky-500/20 cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" />
                  Analyze Filtered Slice
                </button>
              ) : null}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Semantic / keyword filter (e.g. wire, 502, invoice)..."
                className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
            </div>
          </div>

          {/* Active Drill-Down Filter Chips */}
          {activeFilters.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-background/40 px-4 py-2 text-[11px]">
              <span className="font-mono text-[10px] uppercase text-muted-foreground">Active filters:</span>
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
                className="ml-auto font-mono text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Clear all
              </button>
            </div>
          ) : null}

          {listQuery.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : tasks.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-muted-foreground">
              No tasks match the current filters under your active Security Groups.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  onClick={() => openTaskInspector(task.task_key)}
                  className="group flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-surface-hover/50 lg:flex-row lg:items-center lg:justify-between cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {task.task_key}
                      </span>
                      <TaskStatusBadge status={task.status} />
                      <TaskPriorityBadge priority={task.priority} />
                      <TaskSlaBadge slaStatus={task.sla_status} overdueDays={task.overdue_days} />
                      <DepartmentPill department={task.department} />
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {task.team}
                      </span>
                    </div>
                    <p className="truncate text-[13px] font-medium text-foreground group-hover:underline">
                      {task.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3 w-3" />
                        {task.client_org}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3 w-3" />
                        {task.assignee_name || "Unassigned"}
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
                      <span className="font-mono text-[10px]">
                        {task.dwell_hours}h in stage
                      </span>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openTaskInspector(task.task_key)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:border-border-strong hover:bg-surface-hover cursor-pointer"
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
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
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
    </div>
  );
}
