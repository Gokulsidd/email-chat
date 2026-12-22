"use client";

import { useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Loader2,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";

import { useConfirmProposalMutation, useRejectProposalMutation } from "@/hooks/use-tasks";
import type { ProposalData, TaskPriority, TaskStatus } from "@/services/domains/tasks.api";
import { useUiStore } from "@/store/ui-store";

interface ActionApprovalCardProps {
  data: Record<string, unknown>;
}

interface DiffEntry {
  field: string;
  before: string;
  after: string;
}

interface SubtaskDraft {
  title: string;
  team: string;
  assignee_name?: string;
  priority: string;
}

export function ActionApprovalCard({ data }: ActionApprovalCardProps) {
  const proposal = data as unknown as ProposalData;
  const payload = (proposal?.payload ?? {}) as Record<string, unknown>;
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);

  const [localStatus, setLocalStatus] = useState<"pending" | "approved" | "rejected">(
    proposal?.status ?? "pending"
  );
  const [resultMsg, setResultMsg] = useState<string | null>(
    (proposal?.executed_result?.message as string) ?? null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable inline overrides for update/handoff/escalate
  const [statusOverride, setStatusOverride] = useState<string>(String(payload.status ?? ""));
  const [priorityOverride, setPriorityOverride] = useState<string>(String(payload.priority ?? ""));
  const [noteOverride, setNoteOverride] = useState<string>(
    String(payload.comment ?? payload.ai_handoff_summary ?? "")
  );

  const confirmMutation = useConfirmProposalMutation();
  const rejectMutation = useRejectProposalMutation();

  if (!proposal?.id) return null;

  const taskKey = String(payload.task_key ?? payload.parent_task_key ?? "");
  const taskTitle = String(payload.task_title ?? payload.parent_title ?? "");
  const diffs = Array.isArray(payload.diffs) ? (payload.diffs as DiffEntry[]) : [];
  const subtasks = Array.isArray(payload.subtasks) ? (payload.subtasks as SubtaskDraft[]) : [];
  const canEditFields = ["update", "handoff", "escalate"].includes(proposal.proposal_type);

  const handleApprove = async () => {
    setErrorMsg(null);
    const overrides: Record<string, unknown> = {};
    if (canEditFields) {
      if (statusOverride) overrides.status = statusOverride as TaskStatus;
      if (priorityOverride) overrides.priority = priorityOverride as TaskPriority;
      if (noteOverride.trim()) {
        overrides.comment = noteOverride.trim();
        if (proposal.proposal_type === "handoff") {
          overrides.ai_handoff_summary = noteOverride.trim();
        }
      }
    }
    try {
      const res = await confirmMutation.mutateAsync({ proposalId: proposal.id, overrides });
      setLocalStatus("approved");
      setResultMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to apply action.");
    }
  };

  const handleReject = async () => {
    setErrorMsg(null);
    try {
      await rejectMutation.mutateAsync(proposal.id);
      setLocalStatus("rejected");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to discard proposal.");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated/80 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="truncate text-xs font-semibold text-foreground">{proposal.summary}</span>
        </div>
        <span className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {localStatus === "pending"
            ? "Awaiting Approval"
            : localStatus === "approved"
              ? "Applied"
              : "Discarded"}
        </span>
      </div>

      <div className="space-y-3 p-4">
        {taskKey ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <span className="font-mono font-semibold text-foreground">{taskKey}</span>
              {taskTitle ? (
                <span className="ml-2 text-secondary-foreground">{taskTitle}</span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => openTaskInspector(taskKey)}
              className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <ExternalLink className="h-3 w-3" />
              Inspect
            </button>
          </div>
        ) : null}

        {/* Before -> After Diff Table */}
        {diffs.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border bg-background/70">
            <div className="divide-y divide-border/70">
              {diffs.map((d, i) => (
                <div
                  key={`${d.field}-${i}`}
                  className="grid grid-cols-[110px_1fr_auto_1fr] items-center gap-2 px-3 py-2 text-xs"
                >
                  <span className="font-mono text-[11px] text-muted-foreground">{d.field}</span>
                  <span className="truncate rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground line-through">
                    {d.before}
                  </span>
                  <ArrowRight className="h-3 w-3 text-muted-foreground" />
                  <span className="truncate rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-400">
                    {d.after}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Sub-tasks preview list */}
        {subtasks.length > 0 ? (
          <div className="space-y-1.5 rounded-lg border border-border bg-background/70 p-3">
            <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <GitBranch className="h-3 w-3" />
              Proposed Sub-Tasks ({subtasks.length})
            </p>
            <div className="divide-y divide-border/60">
              {subtasks.map((st, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                  <span className="text-foreground">{st.title}</span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {st.team} · {st.assignee_name || "Unassigned"} · {st.priority}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Editable inline overrides while pending */}
        {localStatus === "pending" && canEditFields ? (
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-background/50 p-3 sm:grid-cols-2">
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>Status override</span>
              <select
                value={statusOverride}
                onChange={(e) => setStatusOverride(e.target.value)}
                className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground focus:border-border-strong focus:outline-none"
              >
                <option value="">Keep proposed</option>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="waiting_confirmation">Waiting For Confirmation</option>
                <option value="completed">Completed</option>
              </select>
            </label>
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>Priority override</span>
              <select
                value={priorityOverride}
                onChange={(e) => setPriorityOverride(e.target.value)}
                className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs text-foreground focus:border-border-strong focus:outline-none"
              >
                <option value="">Keep proposed</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
            <label className="space-y-1 text-[11px] text-muted-foreground sm:col-span-2">
              <span>Activity / Handoff Note (editable before commit)</span>
              <textarea
                rows={2}
                value={noteOverride}
                onChange={(e) => setNoteOverride(e.target.value)}
                className="w-full resize-none rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
              />
            </label>
          </div>
        ) : null}

        {errorMsg ? (
          <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400">
            {errorMsg}
          </p>
        ) : null}

        {/* Action Footer */}
        {localStatus === "pending" ? (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleReject()}
              disabled={confirmMutation.isPending || rejectMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              Discard
            </button>
            <button
              type="button"
              onClick={() => void handleApprove()}
              disabled={confirmMutation.isPending || rejectMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {confirmMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Approve &amp; Apply
            </button>
          </div>
        ) : localStatus === "approved" ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {resultMsg || "Changes applied and logged to Task Activity."}
            </span>
            {taskKey ? (
              <button
                type="button"
                onClick={() => openTaskInspector(taskKey)}
                className="shrink-0 font-mono text-[11px] underline underline-offset-2 hover:opacity-80 cursor-pointer"
              >
                View Audit Trail
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <XCircle className="h-3.5 w-3.5" />
            Proposal discarded — no database changes were made.
          </div>
        )}
      </div>
    </div>
  );
}
