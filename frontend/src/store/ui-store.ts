import { create } from "zustand";
import { devtools } from "zustand/middleware";

import type { RagSourceType, SearchMode } from "@/config/constants";

export type ThemeMode = "dark" | "light";

interface UiState {
  theme: ThemeMode;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  commandPaletteOpen: boolean;
  searchMode: SearchMode;
  selectedSources: readonly RagSourceType[];
  attachmentsOnly: boolean;
  /** Switchable AI Task Management OS mode (false = exact Classic RAG main behavior). */
  taskOsEnabled: boolean;
  /** Shared Task Inspector drawer key openable from both Chat (/) and Dashboard (/tasks). */
  selectedTaskKey: string | null;
  /** One-shot prompt dispatched from /tasks Dashboard into / Agentic Chat. */
  pendingTaskPrompt: string | null;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchMode: (mode: SearchMode) => void;
  setSelectedSources: (sources: readonly RagSourceType[]) => void;
  toggleSource: (source: RagSourceType) => void;
  setAttachmentsOnly: (val: boolean) => void;
  setTaskOsEnabled: (val: boolean) => void;
  toggleTaskOs: () => void;
  openTaskInspector: (taskKey: string) => void;
  closeTaskInspector: () => void;
  setPendingTaskPrompt: (prompt: string | null) => void;
}

const DEFAULT_SOURCES: readonly RagSourceType[] = Object.freeze(["email", "doc"]);

export const useUiStore = create<UiState>()(
  devtools(
    (set) => ({
      theme: "dark",
      sidebarCollapsed: false,
      mobileMenuOpen: false,
      commandPaletteOpen: false,
      searchMode: "hybrid",
      selectedSources: DEFAULT_SOURCES,
      attachmentsOnly: false,
      taskOsEnabled: true,
      selectedTaskKey: null,
      pendingTaskPrompt: null,

      setTheme: (theme) => set({ theme }, false, "ui/setTheme"),
      toggleTheme: () =>
        set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" }), false, "ui/toggleTheme"),
      toggleSidebar: () =>
        set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }), false, "ui/toggleSidebar"),
      setMobileMenuOpen: (open) =>
        set({ mobileMenuOpen: open }, false, "ui/setMobileMenuOpen"),
      setCommandPaletteOpen: (open) =>
        set({ commandPaletteOpen: open }, false, "ui/setCommandPaletteOpen"),
      setSearchMode: (searchMode) =>
        set({ searchMode }, false, "ui/setSearchMode"),
      setSelectedSources: (sources) =>
        set(
          {
            selectedSources:
              sources.length > 0 ? Object.freeze([...sources]) : DEFAULT_SOURCES,
          },
          false,
          "ui/setSelectedSources"
        ),
      toggleSource: (source) =>
        set((s) => {
          const exists = s.selectedSources.includes(source);
          if (exists && s.selectedSources.length === 1) {
            return s; // Always keep at least one active source
          }
          const next = exists
            ? s.selectedSources.filter((item) => item !== source)
            : [...s.selectedSources, source];
          return { selectedSources: Object.freeze(next) };
        }, false, "ui/toggleSource"),
      setAttachmentsOnly: (attachmentsOnly) =>
        set({ attachmentsOnly }, false, "ui/setAttachmentsOnly"),
      setTaskOsEnabled: (taskOsEnabled) => {
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem("vespa-task-os-enabled", taskOsEnabled ? "1" : "0");
          } catch {
            // ignore storage errors
          }
        }
        set({ taskOsEnabled, selectedTaskKey: taskOsEnabled ? undefined : null }, false, "ui/setTaskOsEnabled");
      },
      toggleTaskOs: () =>
        set(
          (s) => {
            const next = !s.taskOsEnabled;
            if (typeof window !== "undefined") {
              try {
                window.localStorage.setItem("vespa-task-os-enabled", next ? "1" : "0");
              } catch {
                // ignore
              }
            }
            return { taskOsEnabled: next, selectedTaskKey: next ? s.selectedTaskKey : null };
          },
          false,
          "ui/toggleTaskOs"
        ),
      openTaskInspector: (taskKey) =>
        set({ selectedTaskKey: taskKey }, false, "ui/openTaskInspector"),
      closeTaskInspector: () =>
        set({ selectedTaskKey: null }, false, "ui/closeTaskInspector"),
      setPendingTaskPrompt: (pendingTaskPrompt) =>
        set({ pendingTaskPrompt }, false, "ui/setPendingTaskPrompt"),
    }),
    {
      name: "vespa-ui-store",
      enabled: process.env.NODE_ENV === "development",
    }
  )
);
