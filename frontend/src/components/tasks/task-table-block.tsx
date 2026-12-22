"use client";

import {
  ArrowRightLeft,
  Building2,
  ExternalLink,
  FileText,
  GitBranch,
  Mail,
  Paperclip,
  User,
} from "lucide-react";

import {
  DepartmentPill,
  TaskPriorityBadge,
  TaskSlaBadge,
  TaskStatusBadge,
} from "@/components/tasks/task-badges";
import type { TaskDetail, TaskSummary } from "@/services/domains/tasks.api";
import { useUiStore } from "@/store/ui-store";

interface TaskTableBlockProps {
  title: string;
  data: Record<string, unknown>;
  onAskFollowUp: (prompt: string) => void;
}

export function TaskTableBlock({ title, data, onAskFollowUp }: TaskTableBlockProps) {
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const items = Array.isArray(data.items) ? (data.items as TaskSummary[]) : [];
  const total = typeof data.total === "number" ? data.total : items.length;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate text-xs font-semibold text-foreground">{title}</span>
          <span className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            {total} total
          </span>
        </div>
        {items.some((i) => i.status === "unassigned") ? (
          <button
            type="button"
            onClick={() => onAskFollowUp("/triage unassigned tasks")}
            className="rounded-md border border-border-strong bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-hover cursor-pointer"
          >
            AI Auto-Triage
          </button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-muted-foreground">
          No tasks matched these filters under your active Security Groups.
        </div>
      ) : (
        <div className="divide-y divide-border/70">
          {items.map((task) => (
            <div
              key={task.id}
              className="group flex flex-col gap-2 px-3.5 py-2.5 transition-colors hover:bg-surface-hover/50 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openTaskInspector(task.task_key)}
                    className="font-mono text-[11px] font-semibold text-foreground underline-offset-2 hover:underline cursor-pointer"
                  >
                    {task.task_key}
                  </button>
                  <TaskStatusBadge status={task.status} />
                  <TaskPriorityBadge priority={task.priority} />
                  <TaskSlaBadge slaStatus={task.sla_status} overdueDays={task.overdue_days} />
                </div>

                <button
                  type="button"
                  onClick={() => openTaskInspector(task.task_key)}
                  className="block truncate text-left text-[13px] font-medium text-foreground hover:underline cursor-pointer max-w-full"
                >
                  {task.title}
                </button>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <DepartmentPill department={task.department} />
                  <span>{task.team}</span>
                  <span className="inline-flex items-center gap-1">
                    <User className="h-3 w-3" />
                    {task.assignee_name || "Unassigned"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="h-3 w-3" />
                    {task.client_org}
                  </span>
                  {task.subtask_count > 0 ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                      <GitBranch className="h-3 w-3" />
                      {task.subtask_completed_count}/{task.subtask_count}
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

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => openTaskInspector(task.task_key)}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
                >
                  <ExternalLink className="h-3 w-3" />
                  Inspect
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskFollowUp(
                      `Propose a smart handoff for ${task.task_key} to the most appropriate next owner and draft a brief handoff summary.`
                    )
                  }
                  title="Smart Handoff"
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
                >
                  <ArrowRightLeft className="h-3 w-3" />
                  Handoff
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskFollowUp(`Draft a professional status reply for ${task.task_key}.`)
                  }
                  title="Draft Reply"
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-secondary-foreground transition-colors hover:border-border-strong hover:text-foreground cursor-pointer"
                >
                  <Mail className="h-3 w-3" />
                  Reply
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TaskDetailCard({
  data,
  onAskFollowUp,
}: {
  data: Record<string, unknown>;
  onAskFollowUp: (prompt: string) => void;
}) {
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const task = data as unknown as TaskDetail;
  if (!task?.task_key) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated/60 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-foreground">{task.task_key}</span>
          <TaskStatusBadge status={task.status} />
          <TaskPriorityBadge priority={task.priority} />
          <TaskSlaBadge slaStatus={task.sla_status} overdueDays={task.overdue_days} />
        </div>
        <button
          type="button"
          onClick={() => openTaskInspector(task.task_key)}
          className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground transition-opacity hover:opacity-90 cursor-pointer"
        >
          <ExternalLink className="h-3 w-3" />
          Open Split Inspector
        </button>
      </div>

      <div className="space-y-3 p-4">
        <div>
          <h4 className="text-sm font-semibold text-foreground">{task.title}</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            {task.client_org} · From {task.sender_name} ({task.sender_email}) · {task.department} /{" "}
            {task.team} · Assignee:{" "}
            <span className="font-medium text-foreground">{task.assignee_name || "Unassigned"}</span>
          </p>
        </div>

        {task.ai_handoff_summary ? (
          <div className="rounded-lg border border-border bg-background/80 p-3 text-xs text-secondary-foreground">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              AI Handoff Context
            </span>
            <p className="mt-1 leading-relaxed">{task.ai_handoff_summary}</p>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() =>
              onAskFollowUp(`Draft a grounded email reply for ${task.task_key} and move to Waiting Confirmation.`)
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
          >
            <Mail className="h-3 w-3" />
            Draft Reply
          </button>
          <button
            type="button"
            onClick={() =>
              onAskFollowUp(
                `Decompose ${task.task_key} into actionable sub-tasks across the relevant teams.`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
          >
            <GitBranch className="h-3 w-3" />
            Create Sub-Tasks
          </button>
          <button
            type="button"
            onClick={() =>
              onAskFollowUp(
                `Find the most relevant internal policy or compliance document and link it to ${task.task_key}.`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] text-secondary-foreground hover:border-border-strong hover:text-foreground cursor-pointer"
          >
            <FileText className="h-3 w-3" />
            Link Document Pack
          </button>
        </div>
      </div>
    </div>
  );
}
