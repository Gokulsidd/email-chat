import { create } from "zustand";
import { devtools } from "zustand/middleware";

const DEFAULT_MOCK_USER = "priya";
const STORAGE_KEY_USER = "vespa_poc_mock_user";

export const EMPTY_SG_SLUGS: readonly string[] = Object.freeze([]);

function readPersistedUser(): string {
  if (typeof window === "undefined") return DEFAULT_MOCK_USER;
  try {
    const val = window.sessionStorage.getItem(STORAGE_KEY_USER);
    if (val && /^[a-zA-Z0-9._-]{1,64}$/.test(val)) {
      return val;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_MOCK_USER;
}

function persistUser(username: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY_USER, username);
  } catch {
    // Ignore storage access errors
  }
}

interface SecurityState {
  activeMockUser: string;
  hydratedForUser: string | null;
  selectedSgSlugs: readonly string[];
  selectedUploadCollectionSlug: string;
  hydrateClientUser: () => void;
  setActiveMockUser: (username: string) => void;
  syncAuthorizedSgs: (username: string, authorizedSlugs: readonly string[]) => void;
  toggleSgSlug: (slug: string, authorizedSlugs: readonly string[]) => void;
  selectAllSgs: (authorizedSlugs: readonly string[]) => void;
  clearAllSgs: () => void;
  setSelectedUploadCollectionSlug: (slug: string) => void;
}

export const useSecurityStore = create<SecurityState>()(
  devtools(
    (set, get) => ({
      activeMockUser: DEFAULT_MOCK_USER,
      hydratedForUser: null,
      selectedSgSlugs: EMPTY_SG_SLUGS,
      selectedUploadCollectionSlug: "",

      hydrateClientUser: () => {
        const persisted = readPersistedUser();
        if (persisted !== get().activeMockUser) {
          set(
            {
              activeMockUser: persisted,
              hydratedForUser: null,
              selectedSgSlugs: EMPTY_SG_SLUGS,
              selectedUploadCollectionSlug: "",
            },
            false,
            "security/hydrateClientUser"
          );
        }
      },

      setActiveMockUser: (username) => {
        const clean = username.trim().toLowerCase() || DEFAULT_MOCK_USER;
        persistUser(clean);
        set(
          {
            activeMockUser: clean,
            hydratedForUser: null,
            selectedSgSlugs: EMPTY_SG_SLUGS,
            selectedUploadCollectionSlug: "",
          },
          false,
          "security/setActiveMockUser"
        );
      },

      syncAuthorizedSgs: (username, authorizedSlugs) => {
        const state = get();
        if (state.activeMockUser !== username) return;

        // First load for this user: default to "All my groups" (every authorized SG explicitly selected)
        if (state.hydratedForUser !== username) {
          set(
            {
              hydratedForUser: username,
              selectedSgSlugs: Object.freeze([...authorizedSlugs]),
            },
            false,
            "security/syncAuthorizedSgs:init"
          );
          return;
        }

        // Otherwise keep user's selection, stripping any slug that is no longer authorized
        const allowed = new Set(authorizedSlugs);
        const filtered = state.selectedSgSlugs.filter((s) => allowed.has(s));
        if (filtered.length !== state.selectedSgSlugs.length) {
          set(
            { selectedSgSlugs: Object.freeze(filtered) },
            false,
            "security/syncAuthorizedSgs:prune"
          );
        }
      },

      toggleSgSlug: (slug, authorizedSlugs) => {
        if (!authorizedSlugs.includes(slug)) return;
        set(
          (s) => {
            const exists = s.selectedSgSlugs.includes(slug);
            const next = exists
              ? s.selectedSgSlugs.filter((item) => item !== slug)
              : [...s.selectedSgSlugs, slug];
            return { selectedSgSlugs: Object.freeze(next) };
          },
          false,
          "security/toggleSgSlug"
        );
      },

      selectAllSgs: (authorizedSlugs) =>
        set(
          { selectedSgSlugs: Object.freeze([...authorizedSlugs]) },
          false,
          "security/selectAllSgs"
        ),

      clearAllSgs: () =>
        set({ selectedSgSlugs: EMPTY_SG_SLUGS }, false, "security/clearAllSgs"),

      setSelectedUploadCollectionSlug: (slug) =>
        set(
          { selectedUploadCollectionSlug: slug },
          false,
          "security/setSelectedUploadCollectionSlug"
        ),
    }),
    {
      name: "vespa-security-store",
      enabled: process.env.NODE_ENV === "development",
    }
  )
);
