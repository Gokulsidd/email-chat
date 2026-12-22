"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUp,
  AtSign,
  Calendar,
  Check,
  Database,
  FileText,
  FolderOpen,
  Loader2,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Terminal,
  User,
  X,
} from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SearchMode } from "@/config/constants";
import { useQuickUploadMutation } from "@/hooks/use-rag-chat";
import { useAccessibleCollections } from "@/hooks/use-security";
import { cn } from "@/lib/utils";
import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import { useChatStore } from "@/store/chat-store";
import { useSecurityStore } from "@/store/security-store";
import { useUiStore } from "@/store/ui-store";

export interface ChatFilterOverrides {
  sender?: string;
  recipient?: string;
  dateFrom?: string;
  dateTo?: string;
  docSource?: string;
}

interface ChatComposerProps {
  onSend: (question: string, filters: ChatFilterOverrides) => void;
  onStop: () => void;
  isPending: boolean;
  externalDraft?: string | null;
  onExternalDraftConsumed?: () => void;
  corpusCountLabel?: string;
  disabledReason?: string | null;
}

interface SlashCommandItem {
  id: string;
  command: string;
  hint: string;
  description: string;
  icon: "user" | "calendar" | "paperclip" | "mail" | "doc" | "mode" | "nav" | "terminal";
}

const TASK_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { id: "briefing", command: "/briefing", hint: "", description: "Executive daily cockpit: My Open Tasks + SLA risks", icon: "terminal" },
  { id: "dashboard", command: "/dashboard", hint: "", description: "Render interactive Task KPIs & charts inline", icon: "terminal" },
  { id: "my-tasks", command: "/my-tasks", hint: "", description: "List tasks assigned to current user", icon: "user" },
  { id: "overdue", command: "/overdue", hint: "", description: "Show SLA-breached & overdue tasks by age", icon: "calendar" },
  { id: "unassigned", command: "/unassigned", hint: "", description: "View unassigned email task queue", icon: "mail" },
  { id: "triage", command: "/triage", hint: "", description: "AI bulk-triage unassigned tasks with load balancing", icon: "mode" },
  { id: "handoff", command: "/handoff", hint: "<TSK-id>", description: "Smart handoff a task with AI summary & approval diff", icon: "user" },
  { id: "escalate", command: "/escalate", hint: "", description: "Find critical SLA breaches & propose escalation", icon: "terminal" },
  { id: "tasks-page", command: "/tasks", hint: "", description: "Open full visual Executive Task Dashboard", icon: "nav" },
];

const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { id: "sender", command: "/sender", hint: "<name>", description: "Filter emails by sender", icon: "user" },
  { id: "to", command: "/to", hint: "<name>", description: "Filter emails by recipient", icon: "user" },
  { id: "date", command: "/date", hint: "2026-12", description: "Filter by date or month", icon: "calendar" },
  { id: "attachments", command: "/attachments", hint: "", description: "Toggle attachments-only filter", icon: "paperclip" },
  { id: "emails", command: "/emails", hint: "", description: "Scope search to Emails only", icon: "mail" },
  { id: "docs", command: "/docs", hint: "", description: "Scope search to Enterprise Docs", icon: "doc" },
  { id: "all", command: "/all", hint: "", description: "Search all sources (Emails + Docs)", icon: "terminal" },
  { id: "hybrid", command: "/hybrid", hint: "", description: "Use Hybrid RRF ranking", icon: "mode" },
  { id: "semantic", command: "/semantic", hint: "", description: "Use Semantic 768d HNSW ranking", icon: "mode" },
  { id: "bm25", command: "/bm25", hint: "", description: "Use Lexical BM25 ranking", icon: "mode" },
  { id: "stats", command: "/stats", hint: "", description: "Ask live corpus inventory counts", icon: "terminal" },
  { id: "explorer", command: "/explorer", hint: "", description: "Open Hybrid Search Explorer", icon: "nav" },
  { id: "sync", command: "/sync", hint: "", description: "Open Sync Manager", icon: "nav" },
  { id: "hardware", command: "/hardware", hint: "", description: "Open Hardware & Resource Usage", icon: "nav" },
  { id: "connectors", command: "/connectors", hint: "", description: "Open Enterprise Connectors & Upload Hub", icon: "nav" },
  { id: "monitor", command: "/monitor", hint: "", description: "Open Backend Observability & Logs", icon: "nav" },
  { id: "new", command: "/new", hint: "", description: "Start a new conversation", icon: "terminal" },
];

interface MentionItem {
  id: string;
  label: string;
  detail: string;
  kind: "source" | "connector" | "contact" | "flag" | "insert";
  value: string;
}

const TASK_MENTION_ITEMS: readonly MentionItem[] = [
  { id: "dept-accounting", label: "@Accounting", detail: "Department: Accounting & Billing", kind: "insert", value: "Accounting department " },
  { id: "dept-payments", label: "@PaymentTeams", detail: "Department: Payment Teams & Treasury", kind: "insert", value: "Payment Teams department " },
  { id: "dept-issuespc", label: "@IssuesPC", detail: "Department: Production Incidents", kind: "insert", value: "IssuesPC department " },
  { id: "dept-issuescr", label: "@Issues_CR", detail: "Department: Change Requests", kind: "insert", value: "Issues_CR department " },
  { id: "team-uidev", label: "@UIDev", detail: "Team: UI Dev Team", kind: "insert", value: "UI Dev Team " },
  { id: "team-qa", label: "@QATeam", detail: "Team: QA Testing Team", kind: "insert", value: "QA Testing Team " },
  { id: "team-devops", label: "@DevOps", detail: "Team: DevOps & SRE", kind: "insert", value: "DevOps team " },
  { id: "tsk-1001", label: "@TSK-1001", detail: "Critical: $485k Wire Batch #WR-4491 Cutoff", kind: "insert", value: "TSK-1001 " },
  { id: "tsk-1003", label: "@TSK-1003", detail: "Kavitha Accounting Reply Sync Audit", kind: "insert", value: "TSK-1003 " },
  { id: "tsk-1004", label: "@TSK-1004", detail: "Corient $62.4k Fee Variance Discrepancy", kind: "insert", value: "TSK-1004 " },
  { id: "tsk-1005", label: "@TSK-1005", detail: "Meridian Bank Change & MSA Compliance", kind: "insert", value: "TSK-1005 " },
  { id: "tsk-1006", label: "@TSK-1006", detail: "CR-412 Vanguardia Automated Document Pack", kind: "insert", value: "TSK-1006 " },
];

const MENTION_ITEMS: readonly MentionItem[] = [
  { id: "emails", label: "@emails", detail: "Scope to all indexed emails", kind: "source", value: "email" },
  { id: "docs", label: "@docs", detail: "Scope to enterprise documents", kind: "source", value: "doc" },
  { id: "onedrive", label: "@onedrive", detail: "OneDrive policies & files", kind: "connector", value: "onedrive" },
  { id: "laserfiche", label: "@laserfiche", detail: "Laserfiche ECM contracts", kind: "connector", value: "laserfiche" },
  { id: "attachments", label: "@attachments", detail: "Only emails with attachments", kind: "flag", value: "attachments" },
  { id: "gokul", label: "@Gokul", detail: "Filter sender: Gokul Nair", kind: "contact", value: "Gokul" },
  { id: "priya", label: "@Priya", detail: "Filter sender: Priya Menon", kind: "contact", value: "Priya" },
  { id: "muthu", label: "@Muthu", detail: "Filter sender: Muthu Krishnan", kind: "contact", value: "Muthu" },
  { id: "arjun", label: "@Arjun", detail: "Filter sender: Arjun Rao", kind: "contact", value: "Arjun" },
  { id: "ananya", label: "@Ananya", detail: "Filter sender: Ananya Iyer", kind: "contact", value: "Ananya" },
  { id: "karthik", label: "@Karthik", detail: "Filter sender: Karthik Subramanian", kind: "contact", value: "Karthik" },
  { id: "meera", label: "@Meera", detail: "Filter sender: Meera Krishnan", kind: "contact", value: "Meera" },
];

function SlashIcon({ kind }: { kind: SlashCommandItem["icon"] }) {
  const cls = "h-3.5 w-3.5 text-muted-foreground";
  switch (kind) {
    case "user":
      return <User className={cls} />;
    case "calendar":
      return <Calendar className={cls} />;
    case "paperclip":
      return <Paperclip className={cls} />;
    case "mail":
      return <Mail className={cls} />;
    case "doc":
      return <FileText className={cls} />;
    case "nav":
      return <RefreshCw className={cls} />;
    case "mode":
      return <Search className={cls} />;
    default:
      return <Terminal className={cls} />;
  }
}

export function ChatComposer({
  onSend,
  onStop,
  isPending,
  externalDraft,
  onExternalDraftConsumed,
  corpusCountLabel,
  disabledReason,
}: ChatComposerProps) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [sender, setSender] = useState("");
  const [recipient, setRecipient] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [docSource, setDocSource] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const searchMode = useUiStore((s) => s.searchMode);
  const setSearchMode = useUiStore((s) => s.setSearchMode);
  const selectedSources = useUiStore((s) => s.selectedSources);
  const setSelectedSources = useUiStore((s) => s.setSelectedSources);
  const attachmentsOnly = useUiStore((s) => s.attachmentsOnly);
  const setAttachmentsOnly = useUiStore((s) => s.setAttachmentsOnly);
  const taskOsEnabled = useUiStore((s) => s.taskOsEnabled);
  const createSession = useChatStore((s) => s.createSession);

  const accessibleCollections = useAccessibleCollections();
  const selectedUploadCollectionSlug = useSecurityStore((s) => s.selectedUploadCollectionSlug);
  const setSelectedUploadCollectionSlug = useSecurityStore(
    (s) => s.setSelectedUploadCollectionSlug
  );
  const effectiveUploadCollection = useMemo(() => {
    if (
      selectedUploadCollectionSlug &&
      accessibleCollections.some((c) => c.slug === selectedUploadCollectionSlug)
    ) {
      return selectedUploadCollectionSlug;
    }
    return accessibleCollections[0]?.slug ?? "";
  }, [accessibleCollections, selectedUploadCollectionSlug]);

  const uploadMutation = useQuickUploadMutation();

  const adjustHeight = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  useEffect(() => {
    if (externalDraft) {
      setText(externalDraft);
      onExternalDraftConsumed?.();
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          adjustHeight(textareaRef.current);
        }
      });
    }
  }, [externalDraft, onExternalDraftConsumed]);

  // Detect active "/" slash command menu or "@" context mention menu
  const slashQuery = useMemo(() => {
    if (!text.startsWith("/")) return null;
    if (text.includes(" ")) return null;
    return text.slice(1).toLowerCase();
  }, [text]);

  const mentionMatch = useMemo(() => {
    if (slashQuery !== null) return null;
    const m = text.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [text, slashQuery]);

  const availableSlashCommands = useMemo(
    () => (taskOsEnabled ? [...TASK_SLASH_COMMANDS, ...SLASH_COMMANDS] : [...SLASH_COMMANDS]),
    [taskOsEnabled]
  );

  const availableMentionItems = useMemo(
    () => (taskOsEnabled ? [...TASK_MENTION_ITEMS, ...MENTION_ITEMS] : [...MENTION_ITEMS]),
    [taskOsEnabled]
  );

  const filteredSlash = useMemo(() => {
    if (slashQuery === null) return [];
    return availableSlashCommands.filter(
      (c) =>
        c.command.slice(1).includes(slashQuery) ||
        c.description.toLowerCase().includes(slashQuery)
    );
  }, [slashQuery, availableSlashCommands]);

  const filteredMentions = useMemo(() => {
    if (mentionMatch === null) return [];
    return availableMentionItems.filter(
      (m) =>
        m.label.slice(1).toLowerCase().includes(mentionMatch) ||
        m.detail.toLowerCase().includes(mentionMatch)
    );
  }, [mentionMatch, availableMentionItems]);

  const activeMenu: "slash" | "mention" | null =
    filteredSlash.length > 0 ? "slash" : filteredMentions.length > 0 ? "mention" : null;

  useEffect(() => {
    setMenuIndex(0);
  }, [slashQuery, mentionMatch]);

  const activeFilterCount =
    (sender.trim() ? 1 : 0) +
    (recipient.trim() ? 1 : 0) +
    (dateFrom.trim() || dateTo.trim() ? 1 : 0) +
    (docSource.trim() ? 1 : 0) +
    (attachmentsOnly ? 1 : 0);

  const sourceScopeLabel =
    selectedSources.length === 2
      ? "All sources"
      : selectedSources[0] === "email"
        ? "Emails"
        : "Docs";

  const cycleSourceScope = () => {
    if (selectedSources.length === 2) {
      setSelectedSources(["email"]);
    } else if (selectedSources[0] === "email") {
      setSelectedSources(["doc"]);
    } else {
      setSelectedSources(["email", "doc"]);
    }
  };

  const cycleSearchMode = () => {
    const order: SearchMode[] = ["hybrid", "semantic", "bm25"];
    const next = order[(order.indexOf(searchMode) + 1) % order.length];
    setSearchMode(next);
  };

  const applySlashCommand = (item: SlashCommandItem) => {
    setText("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    switch (item.id) {
      case "sender":
      case "to":
      case "date":
        setFiltersOpen(true);
        break;
      case "attachments":
        setAttachmentsOnly(!attachmentsOnly);
        break;
      case "emails":
        setSelectedSources(["email"]);
        break;
      case "docs":
        setSelectedSources(["doc"]);
        break;
      case "all":
        setSelectedSources(["email", "doc"]);
        setDocSource("");
        break;
      case "hybrid":
      case "semantic":
      case "bm25":
        setSearchMode(item.id);
        break;
      case "briefing":
        onSend("Give me my executive daily task briefing: show the task analytics overview and my open / SLA-breached tasks.", {});
        break;
      case "dashboard":
        onSend("Show me the live Task Management overview dashboard with KPIs and charts across all departments.", {});
        break;
      case "my-tasks":
        onSend("Show my open tasks assigned to me with priority and SLA status.", {});
        break;
      case "overdue":
        onSend("Show all overdue and SLA-breached tasks grouped by urgency.", {});
        break;
      case "unassigned":
        onSend("List all unassigned email tasks waiting to be routed.", {});
        break;
      case "triage":
        onSend("Run AI bulk triage on the unassigned email tasks and recommend workload-balanced assignees and priorities.", {});
        break;
      case "handoff":
        setText("Hand off TSK-1003 to Gokul on UI Dev Team with status waiting_confirmation and summarize what was completed.");
        break;
      case "escalate":
        onSend("Find all Critical or High-priority SLA-breached tasks and propose an escalation update for the most urgent one.", {});
        break;
      case "tasks-page":
        router.push("/tasks");
        break;
      case "stats":
        onSend("How many emails, attachments, and documents are currently indexed?", {});
        break;
      case "explorer":
        router.push("/explorer");
        break;
      case "sync":
        router.push("/sync");
        break;
      case "hardware":
        router.push("/hardware");
        break;
      case "connectors":
        router.push("/connectors");
        break;
      case "monitor":
        router.push("/monitor");
        break;
      case "new":
        createSession();
        break;
    }
    textareaRef.current?.focus();
  };

  const applyMention = (item: MentionItem) => {
    const stripped = text.replace(/(?:^|\s)@[a-zA-Z0-9_-]*$/, (match) =>
      match.startsWith(" ") ? " " : ""
    );
    setText(stripped);
    if (item.kind === "insert") {
      setText(stripped + item.value);
    } else if (item.kind === "source") {
      setSelectedSources([item.value as "email" | "doc"]);
    } else if (item.kind === "connector") {
      setDocSource(item.value);
      setSelectedSources(["doc"]);
    } else if (item.kind === "flag") {
      setAttachmentsOnly(true);
    } else if (item.kind === "contact") {
      setSender(item.value);
      setSelectedSources(["email"]);
    }
    textareaRef.current?.focus();
  };

  const handleInlineSlashWithArg = (trimmed: string): boolean => {
    const mSender = trimmed.match(/^\/sender\s+(.+)$/i);
    if (mSender) {
      setSender(mSender[1].trim());
      setText("");
      return true;
    }
    const mTo = trimmed.match(/^\/to\s+(.+)$/i);
    if (mTo) {
      setRecipient(mTo[1].trim());
      setText("");
      return true;
    }
    const mDate = trimmed.match(/^\/date\s+(\d{4}(?:-\d{2}(?:-\d{2})?)?)(?:\s+(\d{4}(?:-\d{2}(?:-\d{2})?)?))?$/i);
    if (mDate) {
      setDateFrom(mDate[1]);
      setDateTo(mDate[2] || mDate[1]);
      setText("");
      return true;
    }
    return false;
  };

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || isPending || disabledReason) return;

    if (trimmed.startsWith("/")) {
      if (handleInlineSlashWithArg(trimmed)) {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
        return;
      }
      const exact = availableSlashCommands.find((c) => c.command === trimmed.toLowerCase());
      if (exact) {
        applySlashCommand(exact);
        return;
      }
    }

    onSend(trimmed, {
      sender: sender.trim() || undefined,
      recipient: recipient.trim() || undefined,
      dateFrom: dateFrom.trim() || undefined,
      dateTo: dateTo.trim() || undefined,
      docSource: docSource.trim() || undefined,
    });
    setText("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (activeMenu) {
      const len = activeMenu === "slash" ? filteredSlash.length : filteredMentions.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenuIndex((i) => (i + 1) % len);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMenuIndex((i) => (i - 1 + len) % len);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        if (activeMenu === "slash" && filteredSlash[menuIndex]) {
          applySlashCommand(filteredSlash[menuIndex]);
        } else if (activeMenu === "mention" && filteredMentions[menuIndex]) {
          applyMention(filteredMentions[menuIndex]);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setText((prev) => prev.replace(/(?:^|\s)[/@][a-zA-Z0-9_-]*$/, ""));
        return;
      }
    }

    if (e.key === "Escape" && isPending) {
      e.preventDefault();
      onStop();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const uploadFile = async (file: File) => {
    setUploadNotice(null);
    if (!effectiveUploadCollection) {
      setUploadNotice({
        text: "Select at least one Security Group before uploading files.",
        isError: true,
      });
      return;
    }
    const targetColName =
      accessibleCollections.find((c) => c.slug === effectiveUploadCollection)?.name ??
      effectiveUploadCollection;
    try {
      await uploadMutation.mutateAsync({
        sourceSystem: "onedrive",
        file,
        collectionIds: [effectiveUploadCollection],
      });
      setUploadNotice({
        text: `Indexed "${file.name}" into "${targetColName}" (PostgreSQL & Vespa)`,
      });
      setTimeout(() => setUploadNotice(null), 5000);
    } catch (err) {
      const normalized = err as NormalizedApiError;
      setUploadNotice({ text: `Upload failed: ${normalized.message}`, isError: true });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void uploadFile(file);
  };

  const clearAllFilters = () => {
    setSender("");
    setRecipient("");
    setDateFrom("");
    setDateTo("");
    setDocSource("");
    setAttachmentsOnly(false);
  };

  return (
    <div className="shrink-0 bg-background px-4 pb-3 pt-2 sm:px-6">
      <div className="relative mx-auto max-w-[780px]">
        {/* Fail-Closed Security Group Warning */}
        {disabledReason ? (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
            <span>{disabledReason}</span>
          </div>
        ) : null}

        {/* Upload Toast */}
        {uploadNotice ? (
          <div
            className={cn(
              "mb-2 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs",
              uploadNotice.isError
                ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
            )}
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Check className="h-3.5 w-3.5 shrink-0" />
              {uploadNotice.text}
            </span>
            <button
              type="button"
              onClick={() => setUploadNotice(null)}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        {/* Floating Slash Command or @ Context Mention Popover */}
        {activeMenu ? (
          <div
            role="listbox"
            className="animate-enter absolute right-0 bottom-full left-0 z-30 mb-1.5 max-h-60 overflow-y-auto rounded-xl border border-border-strong bg-surface-elevated p-1 shadow-xl"
          >
            <div className="flex items-center justify-between px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              <span>{activeMenu === "slash" ? "Commands" : "Context Mentions"}</span>
              <span className="font-mono">↑↓ · Enter · Esc</span>
            </div>
            {activeMenu === "slash"
              ? filteredSlash.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySlashCommand(item);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer",
                      idx === menuIndex
                        ? "bg-surface-hover text-foreground"
                        : "text-secondary-foreground hover:bg-surface-hover/60"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <SlashIcon kind={item.icon} />
                      <span className="font-mono font-medium text-foreground">{item.command}</span>
                      {item.hint ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.hint}
                        </span>
                      ) : null}
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {item.description}
                    </span>
                  </button>
                ))
              : filteredMentions.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyMention(item);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer",
                      idx === menuIndex
                        ? "bg-surface-hover text-foreground"
                        : "text-secondary-foreground hover:bg-surface-hover/60"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      {item.kind === "contact" ? (
                        <User className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : item.kind === "connector" ? (
                        <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <Database className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                      <span className="font-mono font-medium text-foreground">{item.label}</span>
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {item.detail}
                    </span>
                  </button>
                ))}
          </div>
        ) : null}

        {/* Main Antigravity-Style Minimal IDE Chatbox */}
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void uploadFile(file);
          }}
          className={cn(
            "relative overflow-hidden rounded-xl border bg-surface transition-colors",
            dragActive
              ? "border-dashed border-foreground bg-surface-elevated"
              : "border-border-strong focus-within:border-foreground/40"
          )}
        >
          {/* Active Inline Filter Chips (Hidden when empty for ultra-clean default) */}
          {activeFilterCount > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
              {sender.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-foreground">
                  from:{sender}
                  <button
                    type="button"
                    aria-label="Clear sender filter"
                    onClick={() => setSender("")}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}
              {recipient.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-foreground">
                  to:{recipient}
                  <button
                    type="button"
                    aria-label="Clear recipient filter"
                    onClick={() => setRecipient("")}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}
              {dateFrom.trim() || dateTo.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-foreground">
                  {dateFrom || "..."} → {dateTo || "..."}
                  <button
                    type="button"
                    aria-label="Clear date filter"
                    onClick={() => {
                      setDateFrom("");
                      setDateTo("");
                    }}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}
              {docSource.trim() ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-foreground">
                  connector:{docSource}
                  <button
                    type="button"
                    aria-label="Clear connector filter"
                    onClick={() => setDocSource("")}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}
              {attachmentsOnly ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2 py-0.5 font-mono text-[11px] text-foreground">
                  has:attachments
                  <button
                    type="button"
                    aria-label="Clear attachments filter"
                    onClick={() => setAttachmentsOnly(false)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}
              <button
                type="button"
                onClick={clearAllFilters}
                className="ml-auto text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Clear
              </button>
            </div>
          ) : null}

          {/* Collapsible Structured Filter Bar */}
          {filtersOpen ? (
            <div className="grid gap-2 border-b border-border bg-background/50 px-3 py-2.5 sm:grid-cols-6">
              <input
                name="filterSender"
                type="text"
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                placeholder="From (e.g. Gokul)"
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
              <input
                name="filterRecipient"
                type="text"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="To (e.g. Priya)"
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-border-strong focus:outline-none"
              />
              <input
                name="filterDateFrom"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Date from"
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
              />
              <input
                name="filterDateTo"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Date to"
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
              />
              <select
                name="filterDocSource"
                value={docSource}
                onChange={(e) => setDocSource(e.target.value)}
                aria-label="Connector filter"
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
              >
                <option value="">Any connector</option>
                <option value="onedrive">OneDrive</option>
                <option value="laserfiche">Laserfiche</option>
                <option value="manual">Manual upload</option>
              </select>
              <select
                name="uploadCollection"
                value={effectiveUploadCollection}
                onChange={(e) => setSelectedUploadCollectionSlug(e.target.value)}
                aria-label="Target collection for uploads"
                title="Target Collection for uploaded files"
                disabled={accessibleCollections.length === 0}
                className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:border-border-strong focus:outline-none disabled:opacity-40"
              >
                {accessibleCollections.length === 0 ? (
                  <option value="">No upload collection</option>
                ) : (
                  accessibleCollections.map((col) => (
                    <option key={col.id} value={col.slug}>
                      Upload → {col.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          ) : null}

          {/* Prompt Textarea */}
          <div className="px-3.5 pt-3 pb-2">
            <textarea
              id="chat-question-input"
              name="question"
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                adjustHeight(e.target);
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                dragActive
                  ? "Drop PDF, DOCX, XLSX, EML, or TXT to index..."
                  : `Ask anything across ${corpusCountLabel || "workspace"} — type / for commands, @ for context`
              }
              aria-label="Ask workspace assistant"
              className="max-h-44 w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          {/* Minimal IDE Bottom Action Bar */}
          <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1">
              <input
                id="chat-quick-upload"
                name="file"
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.eml"
                onChange={handleFileChange}
                className="hidden"
              />

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadMutation.isPending}
                    aria-label="Upload file into Vespa"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-40 cursor-pointer"
                  >
                    {uploadMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>Upload PDF, DOCX, XLSX, EML, TXT (or drag &amp; drop)</TooltipContent>
              </Tooltip>

              <button
                type="button"
                onClick={() => {
                  setText((prev) => (prev.endsWith(" ") || !prev ? `${prev}@` : `${prev} @`));
                  textareaRef.current?.focus();
                }}
                aria-label="Add context mention"
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground cursor-pointer"
              >
                <AtSign className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Context</span>
              </button>

              <button
                type="button"
                onClick={cycleSourceScope}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-secondary-foreground transition-colors hover:bg-surface-hover hover:text-foreground cursor-pointer"
                title="Click to cycle source scope"
              >
                <Database className="h-3 w-3 text-muted-foreground" />
                <span>{sourceScopeLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors cursor-pointer",
                  filtersOpen || activeFilterCount > 0
                    ? "bg-surface-hover text-foreground"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                )}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span className="hidden sm:inline">Filters</span>
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-foreground px-1.5 font-mono text-[10px] font-semibold text-background">
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                onClick={cycleSearchMode}
                className="inline-flex h-7 items-center rounded-md px-2 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground cursor-pointer"
                title="Click to cycle ranking mode (Hybrid / Semantic / BM25)"
              >
                {searchMode === "hybrid"
                  ? "Hybrid RRF"
                  : searchMode === "semantic"
                    ? "Semantic 768d"
                    : "BM25"}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden font-mono text-[10px] text-muted-foreground md:inline">
                {isPending ? "Esc to stop" : "Enter ↵"}
              </span>

              {isPending ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generation"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated text-foreground transition-colors hover:bg-surface-hover cursor-pointer"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!text.trim() || Boolean(disabledReason)}
                  aria-label="Send message"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
