"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Activity,
  Cpu,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";

import { ROUTE_MANIFEST } from "@/config/route-manifest";
import { cn } from "@/lib/utils";
import { useChatStore } from "@/store/chat-store";
import { useUiStore } from "@/store/ui-store";

interface PaletteItem {
  id: string;
  group: "Actions" | "Navigation" | "Recent Threads";
  label: string;
  hint?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export function CommandPalette() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const taskOsEnabled = useUiStore((s) => s.taskOsEnabled);
  const toggleTaskOs = useUiStore((s) => s.toggleTaskOs);

  const sessions = useChatStore((s) => s.sessions);
  const createSession = useChatStore((s) => s.createSession);
  const selectSession = useChatStore((s) => s.selectSession);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIdx(0);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: "new-chat",
        group: "Actions",
        label: "New conversation",
        hint: "Chat",
        icon: <Plus className="h-3.5 w-3.5" />,
        onSelect: () => {
          createSession();
          router.push("/");
          setOpen(false);
        },
      },
      {
        id: "toggle-theme",
        group: "Actions",
        label: `Switch to ${theme === "dark" ? "light" : "dark"} theme`,
        hint: "Appearance",
        icon: theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />,
        onSelect: () => {
          toggleTheme();
          setOpen(false);
        },
      },
      {
        id: "toggle-task-os",
        group: "Actions",
        label: taskOsEnabled ? "Switch to RAG Only mode" : "Enable AI Task OS mode",
        hint: "Workspace",
        icon: <Sparkles className="h-3.5 w-3.5" />,
        onSelect: () => {
          toggleTaskOs();
          setOpen(false);
        },
      },
      ...ROUTE_MANIFEST.filter((r) => !r.requiresTaskOs || taskOsEnabled).map((r) => ({
        id: `nav-${r.path}`,
        group: "Navigation" as const,
        label: r.label,
        hint: r.path,
        icon:
          r.icon === "sparkles" ? (
            <Sparkles className="h-3.5 w-3.5" />
          ) : r.icon === "tasks" ? (
            <LayoutDashboard className="h-3.5 w-3.5" />
          ) : r.icon === "search" ? (
            <Search className="h-3.5 w-3.5" />
          ) : r.icon === "refresh" ? (
            <RefreshCw className="h-3.5 w-3.5" />
          ) : r.icon === "cpu" ? (
            <Cpu className="h-3.5 w-3.5" />
          ) : r.icon === "plug" ? (
            <Plug className="h-3.5 w-3.5" />
          ) : (
            <Activity className="h-3.5 w-3.5" />
          ),
        onSelect: () => {
          router.push(r.path);
          setOpen(false);
        },
      })),
      ...sessions.slice(0, 8).map((s) => ({
        id: `chat-${s.id}`,
        group: "Recent Threads" as const,
        label: s.title,
        hint: `${s.messages.length} msgs`,
        icon: <MessageSquare className="h-3.5 w-3.5" />,
        onSelect: () => {
          selectSession(s.id);
          router.push("/");
          setOpen(false);
        },
      })),
    ];

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false)
    );
  }, [
    query,
    theme,
    sessions,
    createSession,
    selectSession,
    toggleTheme,
    taskOsEnabled,
    toggleTaskOs,
    router,
    setOpen,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          aria-label="Command palette"
          className="fixed top-[16vh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Workspace Command Palette</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Jump to screens, threads, or workspace actions.
          </DialogPrimitive.Description>

          <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && items.length > 0) {
                  e.preventDefault();
                  setActiveIdx((i) => (i + 1) % items.length);
                } else if (e.key === "ArrowUp" && items.length > 0) {
                  e.preventDefault();
                  setActiveIdx((i) => (i - 1 + items.length) % items.length);
                } else if (e.key === "Enter" && items[activeIdx]) {
                  e.preventDefault();
                  items[activeIdx].onSelect();
                }
              }}
              placeholder="Jump to view, thread, or action..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <kbd className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              ESC
            </kbd>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5">
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                No matching commands or threads.
              </p>
            ) : (
              items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onSelect}
                  onMouseEnter={() => setActiveIdx(idx)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer",
                    idx === activeIdx
                      ? "bg-surface-hover text-foreground"
                      : "text-secondary-foreground"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="text-muted-foreground">{item.icon}</span>
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {item.hint || item.group}
                  </span>
                </button>
              ))
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
