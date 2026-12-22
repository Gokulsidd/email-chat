"use client";

import { AlertTriangle, CheckCircle2, Clock, Flame, Layers, ShieldAlert } from "lucide-react";

import { cn } from "@/lib/utils";
import type { SlaStatus, TaskPriority, TaskStatus } from "@/services/domains/tasks.api";

export const STATUS_META: Record<
  TaskStatus,
  { label: string; badgeClass: string; dotClass: string; chartColor: string }
> = {
  unassigned: {
    label: "Unassigned",
    badgeClass: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
    dotClass: "bg-zinc-400",
    chartColor: "#71717a",
  },
  open: {
    label: "Open",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-400",
    dotClass: "bg-sky-400",
    chartColor: "#38bdf8",
  },
  in_progress: {
    label: "In Progress",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-400",
    dotClass: "bg-indigo-400",
    chartColor: "#818cf8",
  },
  waiting_confirmation: {
    label: "Waiting Confirmation",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-400",
    dotClass: "bg-amber-400",
    chartColor: "#f59e0b",
  },
  completed: {
    label: "Completed",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    dotClass: "bg-emerald-400",
    chartColor: "#10b981",
  },
};

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; badgeClass: string; chartColor: string }
> = {
  critical: {
    label: "Critical",
    badgeClass: "border-rose-500/35 bg-rose-500/15 text-rose-400",
    chartColor: "#f43f5e",
  },
  high: {
    label: "High",
    badgeClass: "border-amber-500/35 bg-amber-500/12 text-amber-400",
    chartColor: "#f59e0b",
  },
  medium: {
    label: "Medium",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-400",
    chartColor: "#38bdf8",
  },
  low: {
    label: "Low",
    badgeClass: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
    chartColor: "#71717a",
  },
};

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.open;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        meta.badgeClass,
        className
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", meta.dotClass)} />
      {meta.label}
    </span>
  );
}

export function TaskPriorityBadge({
  priority,
  className,
}: {
  priority: TaskPriority;
  className?: string;
}) {
  const meta = PRIORITY_META[priority] ?? PRIORITY_META.medium;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide whitespace-nowrap",
        meta.badgeClass,
        className
      )}
    >
      {priority === "critical" ? <Flame className="h-2.5 w-2.5" /> : null}
      {meta.label}
    </span>
  );
}

export function TaskSlaBadge({
  slaStatus,
  overdueDays,
  className,
}: {
  slaStatus: SlaStatus;
  overdueDays?: number;
  className?: string;
}) {
  if (slaStatus === "completed") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400 whitespace-nowrap",
          className
        )}
      >
        <CheckCircle2 className="h-3 w-3" />
        Closed
      </span>
    );
  }
  if (slaStatus === "breached") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-rose-400 whitespace-nowrap",
          className
        )}
      >
        <ShieldAlert className="h-3 w-3" />
        {overdueDays && overdueDays > 0 ? `Overdue ${overdueDays}d` : "SLA Breached"}
      </span>
    );
  }
  if (slaStatus === "at_risk") {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-400 whitespace-nowrap",
          className
        )}
      >
        <AlertTriangle className="h-3 w-3" />
        SLA At Risk
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground whitespace-nowrap",
        className
      )}
    >
      <Clock className="h-3 w-3" />
      On Track
    </span>
  );
}

export function DepartmentPill({ department }: { department: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground whitespace-nowrap">
      <Layers className="h-2.5 w-2.5 text-muted-foreground" />
      {department}
    </span>
  );
}

export function formatDwellMinutes(minutes: number | null | undefined): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}
