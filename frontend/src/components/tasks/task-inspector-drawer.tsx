"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  Clock,
  FileText,
  GitBranch,
  History,
  Link2,
  Loader2,
  Mail,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  User,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import {
  DepartmentPill,
  formatDwellMinutes,
  TaskPriorityBadge,
  TaskSlaBadge,
  TaskStatusBadge,
} from "@/components/tasks/task-badges";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useCreateSubtaskMutation,
  useLinkableDocuments,
  useLinkDocumentMutation,
  useSendTaskReplyMutation,
  useTaskCapabilities,
  useTaskDetail,
  useUpdateTaskMutation,
} from "@/hooks/use-tasks";
import { cn } from "@/lib/utils";
import type { TaskPriority, TaskStatus } from "@/services/domains/tasks.api";
import { useUiStore } from "@/store/ui-store";

type InspectorTab = "email" | "details" | "docs" | "activity";

export function TaskInspectorDrawer() {
  const router = useRouter();
  const selectedTaskKey = useUiStore((s) => s.selectedTaskKey);
  const closeTaskInspector = useUiStore((s) => s.closeTaskInspector);
  const openTaskInspector = useUiStore((s) => s.openTaskInspector);
  const setPendingTaskPrompt = useUiStore((s) => s.setPendingTaskPrompt);

  const [activeTab, setActiveTab] = useState<InspectorTab>("email");
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Editable task state
  const [assignee, setAssignee] = useState("");
  const [team, setTeam] = useState("");
  const [department, setDepartment] = useState("");
  const [statusVal, setStatusVal] = useState<TaskStatus>("open");
  const [priorityVal, setPriorityVal] = useState<TaskPriority>("medium");
  const [comment, setComment] = useState("");

  // Quick reply state
  const [replyBody, setReplyBody] = useState("");
  const [replyNextStatus, setReplyNextStatus] = useState<string>("waiting_confirmation");

  // Quick sub-task state
  const [newSubTitle, setNewSubTitle] = useState("");
  const [newSubTeam, setNewSubTeam] = useState("UI Dev Team");
  const [newSubAssignee, setNewSubAssignee] = useState("");

  // Document link search
  const [docSearch, setDocSearch] = useState("");

  const capsQuery = useTaskCapabilities();
  const detailQuery = useTaskDetail(selectedTaskKey, Boolean(selectedTaskKey));
  const linkableDocsQuery = useLinkableDocuments(docSearch, Boolean(selectedTaskKey) && activeTab === "docs");

  const updateMutation = useUpdateTaskMutation();
  const createSubtaskMutation = useCreateSubtaskMutation();
  const linkDocMutation = useLinkDocumentMutation();
  const replyMutation = useSendTaskReplyMutation();

  const task = detailQuery.data;

  useEffect(() => {
    if (task) {
      setAssignee(task.assignee_username ?? "");
      setTeam(task.team);
      setDepartment(task.department);
      setStatusVal(task.status);
      setPriorityVal(task.priority);
      setComment("");
    }
  }, [task]);

  const flashNotice = (msg: string) => {
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 2600);
  };

  const handleSaveDetails = async () => {
    if (!task) return;
    await updateMutation.mutateAsync({
      taskRef: task.task_key,
      payload: {
        assignee_username: assignee || undefined,
        team,
        department,
        status: statusVal,
        priority: priorityVal,
        comment: comment.trim() || undefined,
      },
    });
    setComment("");
    flashNotice("Changes saved & recorded in Activity Timeline.");
  };

  const handleSendReply = async () => {
    if (!task || !replyBody.trim()) return;
    await replyMutation.mutateAsync({
      taskRef: task.task_key,
      payload: {
        body: replyBody.trim(),
        linked_doc_titles: task.linked_documents.map((d) => d.document_title),
        next_status: replyNextStatus ? (replyNextStatus as TaskStatus) : undefined,
      },
    });
    setReplyBody("");
    flashNotice("Reply appended to thread & logged.");
  };

  const handleAddSubtask = async () => {
    if (!task || !newSubTitle.trim()) return;
    await createSubtaskMutation.mutateAsync({
      taskRef: task.task_key,
      payload: {
        title: newSubTitle.trim(),
        team: newSubTeam,
        assignee_username: newSubAssignee || undefined,
        priority: task.priority,
      },
    });
    setNewSubTitle("");
    flashNotice("Sub-task created.");
  };

  const handleAskAi = (prompt: string) => {
    setPendingTaskPrompt(prompt);
    closeTaskInspector();
    router.push("/");
  };

  const tabs: { id: InspectorTab; label: string; count?: number; icon: typeof Mail }[] = [
    {
      id: "email",
      label: "Email & Reply",
      count: task?.task_email?.thread_messages.length,
      icon: Mail,
    },
    {
      id: "details",
      label: "Task & Sub-Tasks",
      count: task?.subtasks.length,
      icon: GitBranch,
    },
    {
      id: "docs",
      label: "Linked Docs",
      count: task?.linked_documents.length,
      icon: FileText,
    },
    {
      id: "activity",
      label: "Activity",
      count: task?.activities.length,
      icon: History,
    },
  ];

  return (
    <Sheet open={Boolean(selectedTaskKey)} onOpenChange={(open) => !open && closeTaskInspector()}>
      <SheetContent className="w-full sm:max-w-[700px]">
        <SheetHeader>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
                {task?.task_key || selectedTaskKey}
              </span>
              {task ? (
                <>
                  <TaskStatusBadge status={task.status} />
                  <TaskPriorityBadge priority={task.priority} />
                  <TaskSlaBadge slaStatus={task.sla_status} overdueDays={task.overdue_days} />
                </>
              ) : null}
            </div>
            {task ? (
              <button
                type="button"
                onClick={() =>
                  handleAskAi(
                    `Analyze ${task.task_key} (${task.title}): summarize the email thread, check SLA status, and propose the best next handoff or reply.`
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover cursor-pointer"
              >
                <Sparkles className="h-3 w-3 text-sky-400" />
                Ask AI
              </button>
            ) : null}
          </div>
          <SheetTitle className="text-base leading-snug">
            {task?.title || "Loading task workspace..."}
          </SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
            {task ? (
              <>
                <DepartmentPill department={task.department} />
                <span>{task.team}</span>
                <span>·</span>
                <span>{task.client_org}</span>
                <span>·</span>
                <span className="font-mono text-[11px]">
                  Assignee: {task.assignee_name || "Unassigned"}
                </span>
              </>
            ) : (
              "Retrieving live task details, email thread & audit timeline..."
            )}
          </SheetDescription>
        </SheetHeader>

        {/* Sub-navigation Tabs */}
        <div className="flex shrink-0 items-center gap-1 border-b border-border bg-surface px-6 pt-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors cursor-pointer",
                  active
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
                {typeof t.count === "number" && t.count > 0 ? (
                  <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-secondary-foreground">
                    {t.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {savedNotice ? (
          <div className="mx-6 mt-3 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
            <Check className="h-3.5 w-3.5" />
            {savedNotice}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {detailQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : detailQuery.isError ? (
            <ErrorBanner
              title="Could not load task"
              message={detailQuery.error instanceof Error ? detailQuery.error.message : "Failed to fetch task."}
              onRetry={() => void detailQuery.refetch()}
            />
          ) : task ? (
            <>
              {/* TAB 1: EMAIL THREAD & INLINE REPLY */}
              {activeTab === "email" ? (
                <div className="space-y-4">
                  {task.ai_handoff_summary ? (
                    <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3.5 text-xs">
                      <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                        <Sparkles className="h-3 w-3" />
                        AI Handoff Brief
                      </p>
                      <p className="mt-1 leading-relaxed text-secondary-foreground">
                        {task.ai_handoff_summary}
                      </p>
                    </div>
                  ) : null}

                  {/* Attachments */}
                  {task.task_email?.attachments?.length ? (
                    <div className="space-y-1.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Email Attachments ({task.task_email.attachments.length})
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        {task.task_email.attachments.map((att) => (
                          <div
                            key={att.filename}
                            className="rounded-lg border border-border bg-surface p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                                {att.filename}
                              </span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {Math.max(1, Math.round(att.size_bytes / 1024))} KB
                              </span>
                            </div>
                            {att.summary ? (
                              <p className="mt-1 text-[11px] text-muted-foreground">{att.summary}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Thread messages */}
                  <div className="space-y-3">
                    {(task.task_email?.thread_messages ?? []).map((msg) => (
                      <div
                        key={msg.id}
                        className={cn(
                          "rounded-xl border p-4 text-xs",
                          msg.direction === "outbound"
                            ? "border-sky-500/25 bg-sky-500/5"
                            : "border-border bg-surface"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                          <div className="flex items-center gap-2">
                            <User className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="font-semibold text-foreground">{msg.sender_name}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              &lt;{msg.sender_email}&gt;
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {new Date(msg.sent_at).toLocaleString()}
                          </span>
                        </div>
                        <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-[12.5px] leading-relaxed text-secondary-foreground">
                          {msg.body}
                        </pre>
                      </div>
                    ))}
                  </div>

                  {/* Inline Quick Reply Composer */}
                  <div className="space-y-2.5 rounded-xl border border-border-strong bg-surface p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">Quick Reply to Thread</span>
                      <button
                        type="button"
                        onClick={() =>
                          handleAskAi(
                            `Draft a polished, grounded email reply for ${task.task_key} referencing any linked docs and suggest moving to Waiting Confirmation.`
                          )
                        }
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-400 hover:underline cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3" />
                        AI Draft Reply
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder={`Reply to ${task.sender_name || "sender"}...`}
                      className="w-full rounded-lg border border-border bg-background p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        value={replyNextStatus}
                        onChange={(e) => setReplyNextStatus(e.target.value)}
                        className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                      >
                        <option value="waiting_confirmation">Set Waiting Confirmation</option>
                        <option value="in_progress">Keep In Progress</option>
                        <option value="completed">Mark Completed</option>
                        <option value="">No status change</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSendReply()}
                        disabled={!replyBody.trim() || replyMutation.isPending}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        {replyMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        Send Reply
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 2: EDITABLE TASK DETAILS & SUB-TASKS */}
              {activeTab === "details" ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Department</span>
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      >
                        {(capsQuery.data?.departments ?? ["Accounting", "Payment Teams", "IssuesPC", "Issues_CR"]).map(
                          (d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          )
                        )}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Team</span>
                      <select
                        value={team}
                        onChange={(e) => setTeam(e.target.value)}
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      >
                        {(capsQuery.data?.teams ?? [task.team]).map((tm) => (
                          <option key={tm} value={tm}>
                            {tm}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Assignee (Handoff Target)</span>
                      <select
                        value={assignee}
                        onChange={(e) => setAssignee(e.target.value)}
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      >
                        <option value="">Unassigned</option>
                        {(capsQuery.data?.roster ?? []).map((r) => (
                          <option key={r.username} value={r.username}>
                            {r.name} ({r.team})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Status</span>
                      <select
                        value={statusVal}
                        onChange={(e) => setStatusVal(e.target.value as TaskStatus)}
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      >
                        <option value="unassigned">Unassigned</option>
                        <option value="open">Open</option>
                        <option value="in_progress">In Progress</option>
                        <option value="waiting_confirmation">Waiting For Confirmation</option>
                        <option value="completed">Completed</option>
                      </select>
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Priority</span>
                      <select
                        value={priorityVal}
                        onChange={(e) => setPriorityVal(e.target.value as TaskPriority)}
                        className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      >
                        <option value="critical">Critical (4h SLA)</option>
                        <option value="high">High (24h SLA)</option>
                        <option value="medium">Medium (72h SLA)</option>
                        <option value="low">Low (120h SLA)</option>
                      </select>
                    </label>

                    <div className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Due Date &amp; Dwell</span>
                      <div className="flex h-[32px] items-center justify-between rounded-lg border border-border bg-background/60 px-2.5 font-mono text-[11px] text-secondary-foreground">
                        <span>{task.due_at ? new Date(task.due_at).toLocaleDateString() : "Auto SLA"}</span>
                        <span className="text-muted-foreground">{task.dwell_hours}h in stage</span>
                      </div>
                    </div>

                    <label className="space-y-1 text-xs sm:col-span-2">
                      <span className="text-muted-foreground">Handoff / Update Note (logged to Activity)</span>
                      <textarea
                        rows={2}
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder="Add context for the next owner or audit log..."
                        className="w-full rounded-lg border border-border bg-background p-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>

                    <div className="flex justify-end sm:col-span-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveDetails()}
                        disabled={updateMutation.isPending}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        {updateMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        Save &amp; Log Changes
                      </button>
                    </div>
                  </div>

                  {/* Sub-Tasks Section */}
                  <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
                    <div className="flex items-center justify-between">
                      <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
                        Sub-Tasks ({task.subtasks.length})
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          handleAskAi(
                            `Decompose ${task.task_key} into parallel multi-team sub-tasks with recommended assignees.`
                          )
                        }
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-400 hover:underline cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3" />
                        AI Decompose
                      </button>
                    </div>

                    {task.subtasks.length > 0 ? (
                      <div className="divide-y divide-border/70 rounded-lg border border-border bg-background/60">
                        {task.subtasks.map((st) => (
                          <div
                            key={st.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => openTaskInspector(st.task_key)}
                                className="font-mono text-[10px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                {st.task_key}
                              </button>
                              <p className="truncate font-medium text-foreground">{st.title}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {st.team} · {st.assignee_name || "Unassigned"}
                              </p>
                            </div>
                            <TaskStatusBadge status={st.status} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">No sub-tasks yet.</p>
                    )}

                    {/* Quick add sub-task */}
                    <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-[1fr_140px_130px_auto]">
                      <input
                        type="text"
                        value={newSubTitle}
                        onChange={(e) => setNewSubTitle(e.target.value)}
                        placeholder="Add sub-task title..."
                        className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                      />
                      <select
                        value={newSubTeam}
                        onChange={(e) => setNewSubTeam(e.target.value)}
                        className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      >
                        {(capsQuery.data?.teams ?? ["UI Dev Team", "API Developers", "QA Testing Team"]).map(
                          (tm) => (
                            <option key={tm} value={tm}>
                              {tm}
                            </option>
                          )
                        )}
                      </select>
                      <select
                        value={newSubAssignee}
                        onChange={(e) => setNewSubAssignee(e.target.value)}
                        className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                      >
                        <option value="">Unassigned</option>
                        {(capsQuery.data?.roster ?? []).map((r) => (
                          <option key={r.username} value={r.username}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleAddSubtask()}
                        disabled={!newSubTitle.trim() || createSubtaskMutation.isPending}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 3: LINKED ENTERPRISE DOCUMENTS (Document Pack / Laserfiche / OneDrive) */}
              {activeTab === "docs" ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Attached Enterprise Documents ({task.linked_documents.length})
                    </p>
                    {task.linked_documents.length === 0 ? (
                      <p className="rounded-xl border border-border bg-surface p-4 text-xs text-muted-foreground">
                        No enterprise documents linked yet. Link a Laserfiche or OneDrive document below to reference it in replies.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {task.linked_documents.map((ld) => (
                          <div
                            key={ld.id}
                            className="rounded-xl border border-border bg-surface p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                                <FileText className="h-3.5 w-3.5 text-sky-400" />
                                {ld.document_title}
                              </span>
                              <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                                {ld.document_source}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-secondary-foreground">{ld.link_reason}</p>
                            <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                              Linked by {ld.linked_by} · {new Date(ld.created_at).toLocaleDateString()}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Link from Authorized Document Repository */}
                  <div className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
                    <p className="text-xs font-semibold text-foreground">
                      Link from Enterprise Document Pack (OneDrive / Laserfiche)
                    </p>
                    <input
                      type="text"
                      value={docSearch}
                      onChange={(e) => setDocSearch(e.target.value)}
                      placeholder="Filter authorized documents by title or connector..."
                      className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground"
                    />
                    <div className="max-h-60 space-y-1.5 overflow-y-auto">
                      {(linkableDocsQuery.data ?? []).map((doc) => (
                        <div
                          key={doc.document_id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{doc.title}</p>
                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                              {doc.source} · {doc.excerpt}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void linkDocMutation
                                .mutateAsync({
                                  taskRef: task.task_key,
                                  payload: {
                                    document_id: doc.document_id,
                                    document_title: doc.title,
                                    document_source: doc.source,
                                    link_reason: "Linked from Document Pack Inspector",
                                  },
                                })
                                .then(() => flashNotice(`Linked '${doc.title}'.`))
                            }
                            disabled={linkDocMutation.isPending}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:bg-surface-hover cursor-pointer"
                          >
                            <Link2 className="h-3 w-3" />
                            Link
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 4: RICH ACTIVITY & HANDOFF TIMELINE */}
              {activeTab === "activity" ? (
                <div className="space-y-3">
                  {task.activities.map((act) => {
                    const dwell = formatDwellMinutes(act.dwell_minutes);
                    const statePairs = Object.keys(act.to_state || {});
                    return (
                      <div
                        key={act.id}
                        className="relative rounded-xl border border-border bg-surface p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-foreground">{act.actor_name}</span>
                            <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-secondary-foreground">
                              {act.action_type.replace("_", " ")}
                            </span>
                            {act.ai_assisted ? (
                              <span className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                                <Sparkles className="h-2.5 w-2.5" />
                                AI-Assisted
                              </span>
                            ) : null}
                            {dwell ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                                <Clock className="h-2.5 w-2.5" />
                                {dwell} in prev stage
                              </span>
                            ) : null}
                          </div>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {new Date(act.created_at).toLocaleString()}
                          </span>
                        </div>

                        {statePairs.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {statePairs.map((k) => {
                              const prevVal = act.from_state?.[k];
                              const nextVal = act.to_state?.[k];
                              return (
                                <span
                                  key={k}
                                  className="inline-flex items-center gap-1 rounded bg-background px-2 py-0.5 font-mono text-[10px] text-secondary-foreground"
                                >
                                  <span className="text-muted-foreground">{k}:</span>
                                  {prevVal !== undefined ? (
                                    <>
                                      <span className="line-through opacity-70">{String(prevVal)}</span>
                                      <ArrowRight className="h-2.5 w-2.5" />
                                    </>
                                  ) : null}
                                  <span className="font-medium text-foreground">
                                    {Array.isArray(nextVal) ? nextVal.join(", ") : String(nextVal)}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        ) : null}

                        {act.note ? (
                          <p className="mt-2 leading-relaxed text-secondary-foreground">{act.note}</p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
