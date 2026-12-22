"use client";

import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRight, Lightbulb, Sparkles } from "lucide-react";

import { STATUS_META } from "@/components/tasks/task-badges";
import type { TaskAnalyticsResponse, TaskStatus } from "@/services/domains/tasks.api";

interface AnalyticsDashboardBlockProps {
  title: string;
  data: Record<string, unknown>;
  onAskFollowUp: (prompt: string) => void;
}

const TEAM_COLORS = ["#818cf8", "#38bdf8", "#f59e0b", "#10b981", "#f43f5e", "#a78bfa", "#71717a"];

export function AnalyticsDashboardBlock({
  title,
  data,
  onAskFollowUp,
}: AnalyticsDashboardBlockProps) {
  const analytics = data as unknown as TaskAnalyticsResponse;
  if (!analytics?.kpis) return null;

  const { kpis } = analytics;

  const kpiCards = [
    {
      label: "My Open",
      value: kpis.my_open_tasks,
      accent: "text-sky-400",
      prompt: "/my-tasks show my active tasks",
    },
    {
      label: "All Open",
      value: kpis.all_open_tasks,
      accent: "text-foreground",
      prompt: "Show all open and in-progress tasks",
    },
    {
      label: "Unassigned",
      value: kpis.unassigned_tasks,
      accent: "text-amber-400",
      prompt: "/triage unassigned tasks",
    },
    {
      label: "Waiting Conf.",
      value: kpis.waiting_confirmation_tasks,
      accent: "text-indigo-400",
      prompt: "Show all tasks waiting for confirmation",
    },
    {
      label: "SLA Breached",
      value: kpis.sla_breached_tasks,
      accent: "text-rose-400",
      prompt: "/overdue show all SLA breached tasks",
    },
    {
      label: "Completed",
      value: kpis.completed_tasks,
      accent: "text-emerald-400",
      prompt: "Show recently completed tasks",
    },
  ];

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated/70 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
          <span className="text-xs font-semibold text-foreground">{title}</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            · {analytics.active_user_name} · {kpis.total_tasks} total
          </span>
        </div>
        <Link
          href="/tasks"
          className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover"
        >
          Full Dashboard
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      <div className="space-y-4 p-4">
        {/* Clickable KPI Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {kpiCards.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => onAskFollowUp(c.prompt)}
              className="rounded-lg border border-border bg-background/70 px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-surface-hover/50 cursor-pointer"
            >
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{c.label}</p>
              <p className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${c.accent}`}>
                {c.value}
              </p>
            </button>
          ))}
        </div>

        {/* Compact 2-Chart Visual Row */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Status Donut */}
          <div className="rounded-lg border border-border bg-background/60 p-3">
            <p className="mb-2 text-[11px] font-medium text-secondary-foreground">
              Tasks by Status
            </p>
            <div className="flex items-center gap-3">
              <div className="h-[140px] w-[140px] shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.by_status}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={38}
                      outerRadius={58}
                      paddingAngle={2}
                      onClick={(entry) => {
                        if (entry?.key) {
                          onAskFollowUp(`Show all tasks with status ${String(entry.key)}`);
                        }
                      }}
                    >
                      {analytics.by_status.map((item) => {
                        const key = (item.key as TaskStatus) || "open";
                        return (
                          <Cell
                            key={item.name}
                            fill={STATUS_META[key]?.chartColor ?? "#38bdf8"}
                            className="cursor-pointer outline-none"
                          />
                        );
                      })}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--surface-elevated)",
                        border: "1px solid var(--border-strong)",
                        borderRadius: "8px",
                        fontSize: "11px",
                        color: "var(--foreground)",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                {analytics.by_status.map((st) => {
                  const key = (st.key as TaskStatus) || "open";
                  return (
                    <button
                      key={st.name}
                      type="button"
                      onClick={() => onAskFollowUp(`Show all tasks with status ${key}`)}
                      className="flex w-full items-center justify-between gap-2 rounded px-1 py-0.5 text-left hover:bg-surface-hover cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 truncate text-secondary-foreground">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: STATUS_META[key]?.chartColor ?? "#38bdf8" }}
                        />
                        <span className="truncate">{st.name}</span>
                      </span>
                      <span className="font-mono tabular-nums text-foreground">
                        {st.value} <span className="text-muted-foreground">({st.percentage}%)</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Workload by Team */}
          <div className="rounded-lg border border-border bg-background/60 p-3">
            <p className="mb-2 text-[11px] font-medium text-secondary-foreground">
              Active Workload by Team
            </p>
            <div className="h-[140px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.by_team.slice(0, 6)}
                  layout="vertical"
                  margin={{ top: 2, right: 14, left: 4, bottom: 2 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={106}
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--surface-elevated)",
                      border: "1px solid var(--border-strong)",
                      borderRadius: "8px",
                      fontSize: "11px",
                      color: "var(--foreground)",
                    }}
                  />
                  <Bar
                    dataKey="value"
                    radius={[0, 4, 4, 0]}
                    barSize={12}
                    onClick={(entry) => {
                      if (entry?.name) {
                        onAskFollowUp(`Show active tasks assigned to ${String(entry.name)}`);
                      }
                    }}
                  >
                    {analytics.by_team.slice(0, 6).map((item, idx) => (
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
        </div>

        {/* AI Consultant Insights */}
        {analytics.ai_insights?.length > 0 ? (
          <div className="space-y-1 rounded-lg border border-border bg-background/70 px-3 py-2.5">
            <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-400">
              <Lightbulb className="h-3 w-3" />
              Operational Insights
            </p>
            <ul className="space-y-1 text-xs text-secondary-foreground">
              {analytics.ai_insights.map((ins, i) => (
                <li key={i} className="leading-relaxed">
                  · {ins}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
