"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Command,
  Cpu,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  X,
} from "lucide-react";

import { SecurityGroupSelector } from "@/components/chat/security-group-selector";
import { CommandPalette } from "@/components/shared/command-palette";
import { MockUserSwitcher } from "@/components/shared/mock-user-switcher";
import { NetworkStatusBanner } from "@/components/shared/network-status-banner";
import { TaskInspectorDrawer } from "@/components/tasks/task-inspector-drawer";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { APP_CONFIG } from "@/config/constants";
import { ROUTE_MANIFEST, type RouteManifestEntry } from "@/config/route-manifest";
import { useBackendMetrics, useEmailStats } from "@/hooks/use-health-summary";
import { useTaskCapabilities } from "@/hooks/use-tasks";
import { cn, formatNumber } from "@/lib/utils";
import { useChatStore } from "@/store/chat-store";
import { useSecurityStore } from "@/store/security-store";
import { useUiStore } from "@/store/ui-store";

function NavIcon({ name, className }: { name: RouteManifestEntry["icon"]; className?: string }) {
  switch (name) {
    case "sparkles":
      return <Sparkles className={className} />;
    case "tasks":
      return <LayoutDashboard className={className} />;
    case "search":
      return <Search className={className} />;
    case "refresh":
      return <RefreshCw className={className} />;
    case "cpu":
      return <Cpu className={className} />;
    case "plug":
      return <Plug className={className} />;
    case "activity":
      return <Activity className={className} />;
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const theme = useUiStore((s) => s.theme);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const mobileMenuOpen = useUiStore((s) => s.mobileMenuOpen);
  const taskOsEnabled = useUiStore((s) => s.taskOsEnabled);
  const setTaskOsEnabled = useUiStore((s) => s.setTaskOsEnabled);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const setMobileMenuOpen = useUiStore((s) => s.setMobileMenuOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);

  const taskCapsQuery = useTaskCapabilities();
  const backendTaskSupported = taskCapsQuery.data?.enabled !== false;
  const effectiveTaskOs = mounted && backendTaskSupported && taskOsEnabled;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("vespa-task-os-enabled");
      if (saved === "0") setTaskOsEnabled(false);
      else if (saved === "1") setTaskOsEnabled(true);
    } catch {
      // ignore
    }
  }, [setTaskOsEnabled]);

  const handleModeSwitch = (nextTaskOs: boolean) => {
    setTaskOsEnabled(nextTaskOs);
    if (!nextTaskOs && pathname.startsWith("/tasks")) {
      router.push("/");
    }
  };

  const visibleRoutes = ROUTE_MANIFEST.filter(
    (item) => !item.requiresTaskOs || effectiveTaskOs
  );

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const createSession = useChatStore((s) => s.createSession);
  const selectSession = useChatStore((s) => s.selectSession);
  const deleteSession = useChatStore((s) => s.deleteSession);
  const activeMockUser = useSecurityStore((s) => s.activeMockUser);

  const visibleSessions = sessions.filter((sess) => sess.ownerUsername === activeMockUser);

  const metricsQuery = useBackendMetrics();
  const statsQuery = useEmailStats();

  const vespaOk = mounted && metricsQuery.data?.vespaStatus === "ok";
  const dbOk = mounted && metricsQuery.data?.postgresStatus === "ok";
  const allHealthy = vespaOk && dbOk;

  const synced = mounted ? (statsQuery.data?.vespaSynced ?? 0) : 0;
  const total = mounted ? (statsQuery.data?.totalEmails ?? 0) : 0;
  const unsynced = Math.max(0, total - synced);

  const handleNewChat = () => {
    createSession();
    setMobileMenuOpen(false);
    if (pathname !== "/") {
      router.push("/");
    }
  };

  const handleSelectSession = (id: string) => {
    selectSession(id);
    setMobileMenuOpen(false);
    if (pathname !== "/") {
      router.push("/");
    }
  };

  return (
    <div className="fixed inset-0 flex h-dvh w-screen overflow-hidden bg-background text-foreground">
      <CommandPalette />

      {/* Mobile Backdrop */}
      {mobileMenuOpen ? (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-30 bg-black/55 backdrop-blur-[2px] lg:hidden"
        />
      ) : null}

      {/* Minimal Locked Enterprise Sidebar */}
      <aside
        aria-label="Primary navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full shrink-0 flex-col overflow-hidden border-r border-border bg-rail transition-[width,transform] duration-150 lg:relative",
          sidebarCollapsed ? "lg:w-[56px]" : "lg:w-[248px]",
          mobileMenuOpen ? "w-[248px] translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Rail Header */}
        <div
          className={cn(
            "flex h-12 shrink-0 items-center border-b border-border px-2.5",
            sidebarCollapsed ? "lg:justify-center lg:px-0 justify-between" : "justify-between"
          )}
        >
          <div
            className={cn(
              "flex items-center gap-2 overflow-hidden pl-1",
              sidebarCollapsed && "lg:hidden"
            )}
          >
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-elevated text-foreground">
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">
              {APP_CONFIG.appName}
            </span>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleSidebar}
                aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="hidden h-7 w-7 shrink-0 lg:inline-flex"
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            </TooltipContent>
          </Tooltip>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close sidebar"
            className="h-7 w-7 lg:hidden"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Compact New Chat Action */}
        <div className="shrink-0 p-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Start a new chat"
                onClick={handleNewChat}
                className={cn(
                  "flex items-center gap-2 rounded-lg border border-border bg-surface text-xs font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer",
                  sidebarCollapsed ? "mx-auto h-8 w-8 justify-center p-0" : "h-8 w-full px-2.5"
                )}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                {!sidebarCollapsed ? <span>New chat</span> : null}
              </button>
            </TooltipTrigger>
            {sidebarCollapsed ? <TooltipContent side="right">New chat</TooltipContent> : null}
          </Tooltip>
        </div>

        {/* Navigation Links */}
        <nav className="shrink-0 space-y-0.5 px-2 pb-2">
          {visibleRoutes.map((item) => {
            const active =
              item.path === "/" ? pathname === "/" : pathname.startsWith(item.path);
            const showSyncBadge = item.path === "/sync" && unsynced > 0;
            const linkEl = (
              <Link
                key={item.path}
                href={item.path}
                aria-label={item.label}
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors",
                  active
                    ? "bg-surface-elevated font-medium text-foreground"
                    : "text-muted-foreground hover:bg-surface-hover/70 hover:text-foreground",
                  sidebarCollapsed && "justify-center px-0"
                )}
              >
                <NavIcon name={item.icon} className="h-3.5 w-3.5 shrink-0" />
                {!sidebarCollapsed ? (
                  <span className="flex flex-1 items-center justify-between truncate">
                    <span className="truncate">{item.label}</span>
                    {showSyncBadge ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-400">
                        {formatNumber(unsynced)}
                      </span>
                    ) : !item.ready ? (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {item.phase.replace("UI ", "")}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </Link>
            );

            return sidebarCollapsed ? (
              <Tooltip key={item.path}>
                <TooltipTrigger asChild>{linkEl}</TooltipTrigger>
                <TooltipContent side="right">{item.label}</TooltipContent>
              </Tooltip>
            ) : (
              linkEl
            );
          })}
        </nav>

        {/* Scrollable Recent Threads */}
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-border/60 px-2 py-2">
          {!sidebarCollapsed && visibleSessions.length > 0 ? (
            <div className="space-y-0.5">
              <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Threads
              </p>
              {visibleSessions.map((sess) => {
                const isSelected = pathname === "/" && activeSessionId === sess.id;
                return (
                  <div
                    key={sess.id}
                    className={cn(
                      "group flex items-center gap-1 rounded-lg pr-1 transition-colors",
                      isSelected
                        ? "bg-surface-elevated text-foreground"
                        : "text-muted-foreground hover:bg-surface-hover/60 hover:text-foreground"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSession(sess.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs cursor-pointer"
                    >
                      <MessageSquare className="h-3 w-3 shrink-0 opacity-60" />
                      <span className="truncate">{sess.title}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete chat ${sess.title}`}
                      onClick={() => deleteSession(sess.id)}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-rose-400 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Minimal Pinned Bottom Status */}
        <div className="shrink-0 border-t border-border px-3 py-2.5">
          {!sidebarCollapsed ? (
            <Link
              href="/sync"
              className="flex items-center justify-between text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    !mounted || metricsQuery.isPending
                      ? "bg-amber-400"
                      : allHealthy
                        ? "bg-emerald-400"
                        : "bg-rose-400"
                  )}
                />
                <span>Vespa + PG</span>
              </span>
              <span className="font-mono tabular-nums text-secondary-foreground">
                {!mounted || statsQuery.isPending
                  ? "..."
                  : `${formatNumber(synced)}/${formatNumber(total)}`}
              </span>
            </Link>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex justify-center py-0.5">
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full",
                      allHealthy ? "bg-emerald-400" : "bg-amber-400"
                    )}
                  />
                </div>
              </TooltipTrigger>
              <TooltipContent side="right">
                {allHealthy
                  ? `Healthy (${formatNumber(synced)} / ${formatNumber(total)} synced)`
                  : "Checking backend health"}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <NetworkStatusBanner />

        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-background px-4 lg:px-5">
          <div className="flex items-center gap-2.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="h-7 w-7 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="text-[13px] font-medium text-foreground">
              {ROUTE_MANIFEST.find((r) =>
                r.path === "/" ? pathname === "/" : pathname.startsWith(r.path)
              )?.label ?? APP_CONFIG.appName}
            </span>
            <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
              · 768d bfloat16 · RRF
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Switchable Demo-Safe Workspace Mode Toggle (Classic RAG <-> AI Task OS) */}
            {mounted && backendTaskSupported ? (
              <div
                role="group"
                aria-label="Workspace mode switch"
                className="hidden items-center rounded-lg border border-border bg-surface p-0.5 text-[11px] md:inline-flex"
              >
                <button
                  type="button"
                  onClick={() => handleModeSwitch(false)}
                  className={cn(
                    "rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer",
                    !taskOsEnabled
                      ? "bg-surface-elevated text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  RAG Only
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch(true)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer",
                    taskOsEnabled
                      ? "bg-accent text-accent-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  Task OS
                </button>
              </div>
            ) : null}

            {/* Compact SG Multi-Select + User Switcher */}
            <SecurityGroupSelector align="right" />
            <MockUserSwitcher />

            {/* Global Ctrl+K Trigger */}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden h-7 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-xs text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground sm:inline-flex cursor-pointer"
            >
              <Command className="h-3 w-3" />
              <span>Quick jump</span>
              <kbd className="font-mono text-[10px]">Ctrl K</kbd>
            </button>

            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 font-mono text-[11px] tabular-nums text-secondary-foreground">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  allHealthy
                    ? "bg-emerald-400"
                    : mounted && metricsQuery.isError
                      ? "bg-rose-400"
                      : "bg-amber-400"
                )}
              />
              {allHealthy
                ? `${metricsQuery.data?.vespaLatencyMs ? `${Math.round(metricsQuery.data.vespaLatencyMs)}ms` : "Ready"}`
                : mounted && metricsQuery.isError
                  ? "Offline"
                  : "..."}
            </span>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={toggleTheme}
                  aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
                  className="h-7 w-7"
                >
                  {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Switch to {theme === "dark" ? "light" : "dark"} mode
              </TooltipContent>
            </Tooltip>
          </div>
        </header>

        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </main>
        {effectiveTaskOs ? <TaskInspectorDrawer /> : null}
      </div>
    </div>
  );
}
