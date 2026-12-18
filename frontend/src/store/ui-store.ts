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
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSearchMode: (mode: SearchMode) => void;
  setSelectedSources: (sources: readonly RagSourceType[]) => void;
  toggleSource: (source: RagSourceType) => void;
  setAttachmentsOnly: (val: boolean) => void;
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
    }),
    {
      name: "vespa-ui-store",
      enabled: process.env.NODE_ENV === "development",
    }
  )
);
