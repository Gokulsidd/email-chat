"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  Paperclip,
  Send,
  X,
  XCircle,
} from "lucide-react";

import { useConfirmProposalMutation, useRejectProposalMutation } from "@/hooks/use-tasks";
import type { ProposalData, TaskStatus } from "@/services/domains/tasks.api";
import { useUiStore } from "@/store/ui-store";

export function DraftReplyCard({ data }: { data: Record<string, unknown> }) {
  const proposal = data as unknown as ProposalData;
  const payload = (proposal?.payload ?? {}) as Record<string, unknown>;
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);

  const taskKey = String(payload.task_key ?? "");
  const toList = Array.isArray(payload.to) ? (payload.to as string[]) : [];
  const ccList = Array.isArray(payload.cc) ? (payload.cc as string[]) : [];
  const docTitles = Array.isArray(payload.linked_doc_titles)
    ? (payload.linked_doc_titles as string[])
    : [];

  const [subject, setSubject] = useState(String(payload.subject ?? ""));
  const [body, setBody] = useState(String(payload.body ?? ""));
  const [nextStatus, setNextStatus] = useState<string>(
    String(payload.next_status ?? "waiting_confirmation")
  );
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

  const handleSend = async () => {
    if (!body.trim()) return;
    setErrorMsg(null);
    try {
      const res = await confirmMutation.mutateAsync({
        proposalId: proposal.id,
        overrides: {
          subject,
          body: body.trim(),
          next_status: nextStatus ? (nextStatus as TaskStatus) : null,
        },
      });
      setLocalStatus("approved");
      setResultMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to send reply.");
    }
  };

  const handleDiscard = async () => {
    setErrorMsg(null);
    try {
      await rejectMutation.mutateAsync(proposal.id);
      setLocalStatus("rejected");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to discard draft.");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated/80 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Mail className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="truncate text-xs font-semibold text-foreground">
            Draft Email Reply · {taskKey}
          </span>
        </div>
        {taskKey ? (
          <button
            type="button"
            onClick={() => openTaskInspector(taskKey)}
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <ExternalLink className="h-3 w-3" />
            Inspect Thread
          </button>
        ) : null}
      </div>

      <div className="space-y-3 p-4 text-xs">
        <div className="space-y-1.5 rounded-lg border border-border bg-background/70 p-3 font-mono text-[11px]">
          <div>
            <span className="text-muted-foreground">To: </span>
            <span className="text-foreground">{toList.join(", ") || "Requester"}</span>
          </div>
          {ccList.length > 0 ? (
            <div>
              <span className="text-muted-foreground">CC: </span>
              <span className="text-secondary-foreground">{ccList.join(", ")}</span>
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">Subject:</span>
            <input
              type="text"
              value={subject}
              disabled={localStatus !== "pending"}
              onChange={(e) => setSubject(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-foreground focus:outline-none"
            />
          </div>
        </div>

        {docTitles.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Referenced Docs:</span>
            {docTitles.map((title) => (
              <span
                key={title}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 font-mono text-[10px] text-secondary-foreground"
              >
                <Paperclip className="h-2.5 w-2.5" />
                {title}
              </span>
            ))}
          </div>
        ) : null}

        <textarea
          rows={5}
          value={body}
          disabled={localStatus !== "pending"}
          onChange={(e) => setBody(e.target.value)}
          className="w-full rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-foreground focus:border-border-strong focus:outline-none disabled:opacity-75"
        />

        {errorMsg ? (
          <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400">
            {errorMsg}
          </p>
        ) : null}

        {localStatus === "pending" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>After sending:</span>
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value)}
                className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              >
                <option value="waiting_confirmation">Set Waiting For Confirmation</option>
                <option value="in_progress">Keep In Progress</option>
                <option value="completed">Mark Completed</option>
                <option value="">No status change</option>
              </select>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDiscard()}
                disabled={confirmMutation.isPending || rejectMutation.isPending}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Discard
              </button>
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!body.trim() || confirmMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {confirmMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Send Reply &amp; Log
              </button>
            </div>
          </div>
        ) : localStatus === "approved" ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{resultMsg || "Reply appended to thread & logged to Activity."}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <XCircle className="h-3.5 w-3.5" />
            Draft discarded.
          </div>
        )}
      </div>
    </div>
  );
}
