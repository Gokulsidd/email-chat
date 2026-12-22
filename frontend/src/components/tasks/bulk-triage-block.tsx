"use client";

import { useState } from "react";
import { Check, CheckCircle2, Loader2, Sparkles, UserCheck, X, XCircle } from "lucide-react";

import { TaskPriorityBadge } from "@/components/tasks/task-badges";
import { useConfirmProposalMutation, useRejectProposalMutation } from "@/hooks/use-tasks";
import type { ProposalData, TaskPriority } from "@/services/domains/tasks.api";
import { useUiStore } from "@/store/ui-store";

interface TriageItem {
  task_id: string;
  task_key: string;
  title: string;
  client_org: string;
  department: string;
  current_priority: TaskPriority;
  recommended_team: string;
  recommended_priority: TaskPriority;
  recommended_assignee_username: string;
  recommended_assignee_name: string;
  assignee_active_load: number;
  rationale: string;
  selected: boolean;
}

export function BulkTriageBlock({ data }: { data: Record<string, unknown> }) {
  const proposal = data as unknown as ProposalData;
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const initialItems = Array.isArray(proposal?.payload?.items)
    ? (proposal.payload.items as TriageItem[])
    : [];

  const [items, setItems] = useState<TriageItem[]>(initialItems);
  const [localStatus, setLocalStatus] = useState<"pending" | "approved" | "rejected">(
    proposal?.status ?? "pending"
  );
  const [resultMsg, setResultMsg] = useState<string | null>(
    (proposal?.executed_result?.message as string) ?? null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const confirmMutation = useConfirmProposalMutation();
  const rejectMutation = useRejectProposalMutation();

  if (!proposal?.id) return null;

  const selectedCount = items.filter((i) => i.selected).length;

  const toggleItem = (key: string) => {
    setItems((prev) => prev.map((it) => (it.task_key === key ? { ...it, selected: !it.selected } : it)));
  };

  const toggleAll = (checked: boolean) => {
    setItems((prev) => prev.map((it) => ({ ...it, selected: checked })));
  };

  const handleApprove = async () => {
    if (selectedCount === 0) return;
    setErrorMsg(null);
    try {
      const res = await confirmMutation.mutateAsync({
        proposalId: proposal.id,
        overrides: { items },
      });
      setLocalStatus("approved");
      setResultMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Bulk triage failed.");
    }
  };

  const handleReject = async () => {
    setErrorMsg(null);
    try {
      await rejectMutation.mutateAsync(proposal.id);
      setLocalStatus("rejected");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to discard triage.");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-sky-400" />
          <span className="text-xs font-semibold text-foreground">{proposal.summary}</span>
        </div>
        {localStatus === "pending" ? (
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <button
              type="button"
              onClick={() => toggleAll(true)}
              className="hover:text-foreground cursor-pointer"
            >
              All
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => toggleAll(false)}
              className="hover:text-foreground cursor-pointer"
            >
              None
            </button>
          </div>
        ) : null}
      </div>

      <div className="divide-y divide-border/70">
        {items.map((item) => (
          <div
            key={item.task_key}
            className="flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover/40"
          >
            <input
              type="checkbox"
              aria-label={`Select ${item.task_key}`}
              checked={item.selected}
              disabled={localStatus !== "pending"}
              onChange={() => toggleItem(item.task_key)}
              className="mt-1 h-3.5 w-3.5 rounded border-border accent-foreground cursor-pointer"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openTaskInspector(item.task_key)}
                  className="font-mono text-[11px] font-semibold text-foreground hover:underline cursor-pointer"
                >
                  {item.task_key}
                </button>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {item.department} · {item.client_org}
                </span>
                <TaskPriorityBadge priority={item.recommended_priority} />
              </div>
              <p className="text-xs font-medium text-foreground">{item.title}</p>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-400">
                  <UserCheck className="h-3 w-3" />
                  {item.recommended_assignee_name} ({item.recommended_team})
                </span>
                <span className="text-muted-foreground">{item.rationale}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-border bg-surface-elevated/40 px-4 py-3">
        {errorMsg ? (
          <p className="mb-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400">
            {errorMsg}
          </p>
        ) : null}

        {localStatus === "pending" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              {selectedCount} of {items.length} selected for automated assignment
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleReject()}
                disabled={confirmMutation.isPending || rejectMutation.isPending}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleApprove()}
                disabled={selectedCount === 0 || confirmMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {confirmMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve Selected ({selectedCount})
              </button>
            </div>
          </div>
        ) : localStatus === "approved" ? (
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{resultMsg || "Selected tasks routed and logged."}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <XCircle className="h-3.5 w-3.5" />
            Bulk triage cancelled — queue unchanged.
          </div>
        )}
      </div>
    </div>
  );
}
