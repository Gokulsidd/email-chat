# Frontend Architecture & Phased Build Plan (`vespa-poc/frontend`)

> **Document Purpose**: Senior-level architectural blueprint, security baseline, Gemini-inspired design system, and phased execution checklist for the `vespa-poc` Next.js frontend. We execute **one phase at a time**, verifying TypeScript, lint, and production build at the end of every phase.
>
> Backend references: [`PROJECT_MEMORY.md`](./PROJECT_MEMORY.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) | [`COMMAND_LOG.md`](./COMMAND_LOG.md) | [`POST_POC_ROADMAP.md`](./POST_POC_ROADMAP.md)

---

## 1. Tech Stack & Engineering Standards

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| Framework | **Next.js 15 (App Router)** + **React 19** | Modern Server/Client component boundaries, built-in routing, security headers, font optimization (`next/font`). |
| Language | **TypeScript (strict mode)** | End-to-end typed DTOs across adapters, hooks, and UI components. |
| Styling | **Tailwind CSS v4** + CSS Design Tokens | Fast iteration, concentric radius discipline, light/dark Gemini themes, `prefers-reduced-motion` compliance. |
| Server State | **TanStack Query v5** | Automatic request deduplication (safe under React 19 Strict Mode), caching, background refresh, centralized `queryKeys`. |
| Client UI State | **Zustand v5** | Strictly synchronous UI state (sidebar, theme, active chat session, composer controls) with atomic selectors & `Object.freeze` fallbacks. |
| HTTP Layer | **Axios (Pooled 3-Layer Client)** | Memoized client pool (`services/http/client-pool.ts`), `X-Request-ID` tracing, `X-Requested-With`, bounded `429` GET retries, `AbortSignal`, normalized errors. |
| Icons & Typography | **`lucide-react`** + **`Plus Jakarta Sans`** & **`JetBrains Mono`** | Crisp humanist UI typography paired with tabular monospace for citations (`[C1]`), latencies, and request IDs. |

---

## 2. Scalable Modular Folder Structure (`frontend/src/`)

```text
frontend/
├── next.config.mjs                 # Hardened security headers, CSP, poweredByHeader: false
├── package.json
├── tsconfig.json
├── .env.example / .env.local       # NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
└── src/
    ├── app/                        # Thin App Router entrypoints ONLY
    │   ├── layout.tsx              # Fonts, ThemeProvider, QueryProvider, AppShell
    │   ├── globals.css             # Gemini theme tokens (dark/light), reduced-motion rules
    │   ├── page.tsx                # Chat workspace entrypoint
    │   ├── explorer/page.tsx       # Hybrid Search Explorer (UI Phase 3)
    │   ├── connectors/page.tsx     # Enterprise Connectors & Upload Hub (UI Phase 4)
    │   ├── monitor/page.tsx        # Backend Observability & Logs (UI Phase 5)
    │   ├── loading.tsx             # Route shimmer skeleton
    │   ├── error.tsx               # Safe error boundary (hides raw errors in prod)
    │   ├── global-error.tsx        # Root fatal error fallback
    │   ├── not-found.tsx           # Clean 404 recovery view
    │   └── api/health/route.ts     # Minimal frontend health probe (Cache-Control: no-store)
    ├── config/
    │   ├── constants.ts            # API base URL resolver, timeouts, search mode enums
    │   └── route-manifest.ts       # Single source of truth for navigation & route metadata
    ├── providers/
    │   ├── app-providers.tsx       # QueryClientProvider + Theme sync
    ├── services/
    │   ├── http/
    │   │   └── client-pool.ts      # Memoized Axios pool, interceptors, 429 retry, error normalization
    │   ├── adapters/
    │   │   ├── response-adapter.ts # Human-actionable error normalizer + field-error parser
    │   │   ├── rag-adapter.ts      # Normalizes /rag/chat & /rag/retrieve shapes
    │   │   ├── connector-adapter.ts# Normalizes /connectors & upload responses
    │   │   └── monitor-adapter.ts  # Normalizes /monitor/metrics, /monitor/logs & /emails/stats
    │   └── domains/
    │       ├── rag.api.ts          # POST /api/v1/rag/chat, POST /api/v1/rag/retrieve
    │       ├── emails.api.ts       # GET /api/v1/emails, /stats, /{id}, /vespa/emails/search
    │       ├── connectors.api.ts   # GET /api/v1/connectors, POST /ingest, POST /upload
    │       └── monitor.api.ts      # GET /health/*, /api/v1/monitor/metrics, /logs
    ├── store/
    │   └── ui-store.ts             # Zustand v5: sidebarOpen, theme, searchMode, activeSources (dev-only devtools)
    ├── hooks/
    │   ├── use-health-summary.ts   # Live Postgres/Vespa/Email stats query hook
    │   ├── use-connectors.ts       # TanStack Query hook for connectors
    │   └── use-network-status.ts   # Online/offline listener for NetworkStatusBanner
    ├── lib/
    │   ├── logger.ts               # Client logger with automatic secret redaction
    │   ├── security-utils.ts       # encodeSafePathSegment, safeExternalUrl, isSafeObjectKey, copyTextSafely
    │   ├── query-client.ts         # Shared QueryClient factory (staleTime, retry policy)
    │   ├── query-keys.ts           # Centralized TanStack Query keys
    │   └── utils.ts                # cn() class merge & formatters (ms, bytes, dates)
    └── components/
        ├── ui/                     # Pure accessible primitives (Button, Badge, Card, Skeleton — zero store/service imports)
        ├── shared/                 # AppShell (Gemini sidebar + top bar), ErrorBanner, StatusPill, NetworkStatusBanner
        ├── chat/                   # UI Phase 2: Gemini composer, message stream, Agent Trace, Citation Drawer
        ├── explorer/               # UI Phase 3: BM25 vs Semantic vs Hybrid explorer
        ├── connectors/             # UI Phase 4: Connector cards & binary file dropzone
        └── monitor/                # UI Phase 5: KPI metrics, latency table & live log viewer
```

---

## 3. Gemini-Inspired Design System

- **Aesthetic Direction**: **Luminous Gemini Minimalism** — airy negative space, layered charcoal/obsidian dark surfaces (`#131314` canvas, `#1e1f20` elevated rail & composer, `#282a2c` hover/pills) with a crisp light mode counterpart (`#ffffff` / `#f0f4f9` / `#e3e8ef`), and a refined sapphire-to-aqua luminous spark accent (`#4b90ff` -> `#2dd4bf`).
- **Concentric Radius Hierarchy**: `rounded-2xl` (composer / drawers / dialogs) -> `rounded-xl` (cards / trace panels) -> `rounded-lg` (buttons / nav items / inputs) -> `rounded-md` (citation chips `[C1]` / code pills) -> `rounded-full` (status pills / avatars / send trigger).
- **Mandatory 4 Screen States**: Every data view implements **Loading** (shimmer skeletons), **Error** (`ErrorBanner` + Retry), **Empty** (contextual starter CTA), and **Populated** (`tabular-nums`, keyboard accessible).
- **Zero Circular Imports & Security Invariants**:
  - `components/ui/*` NEVER imports `store/` or `services/`.
  - All server fetching lives in TanStack Query (NEVER inside Zustand `useEffect` actions).
  - Atomic Zustand selectors + module-level `Object.freeze` fallbacks (React 19 / Zustand v5 safe).
  - Hardened CSP, HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`.
  - No PII or secrets in `localStorage`/`sessionStorage`; automatic secret redaction in `lib/logger.ts`.

---

## 4. Phased Implementation Checklist

### UI Phase 1 — Setup, Architecture Foundation & Gemini Shell *(COMPLETE & VERIFIED)*
- [x] Author `FRONTEND_ARCHITECTURE.md` with full folder structure, state boundaries, security controls, and phased plan.
- [x] Initialize `frontend/` Next.js 15 (`15.5.31`) + React 19 + TypeScript + Tailwind CSS v4 + TanStack Query v5 + Zustand v5 + Axios + `lucide-react`.
- [x] Configure hardened `next.config.mjs` (CSP, HSTS, security headers, `poweredByHeader: false`, `outputFileTracingRoot`) and `/api/health` route (`Cache-Control: no-store`).
- [x] Implement core foundation: `lib/logger.ts`, `lib/security-utils.ts`, `lib/query-client.ts`, `lib/query-keys.ts`, `config/constants.ts`, `config/route-manifest.ts`.
- [x] Implement 3-layer HTTP pool (`services/http/client-pool.ts`), adapters (`services/adapters/*`), and typed domain APIs (`services/domains/*`).
- [x] Implement Zustand `ui-store.ts` (atomic selectors, dev-only devtools) and `AppProviders`.
- [x] Build accessible `components/ui/*` primitives and Gemini-inspired `AppShell` (collapsible sidebar, Light/Dark toggle, live Postgres/Vespa/23k index status pill, `NetworkStatusBanner`, plus Phase 1 landing workspace).
- [x] Verify `npm run typecheck` (`0` errors), `npm run lint` (`0` warnings), `npm run build` (`9.9s`, 8/8 pages), and `npm audit --omit=dev` (logged Next 15 bundled `postcss` advisory -> Next 16 upgrade in post-POC backlog).

### UI Phase 2 — Gemini-Style Agentic RAG Chat, Citations & Evidence Drawer *(COMPLETE & VERIFIED)*
- [x] Rebuilt locked-viewport `AppShell` (`fixed inset-0 flex h-dvh w-screen overflow-hidden`) + Tailwind v4 `@theme inline` token layer so the left sidebar stays permanently pinned while only the inner chat/content pane scrolls.
- [x] Upgraded `components/ui/*` with Radix UI / shadcn primitives (`@radix-ui/react-dialog` `Sheet`, `@radix-ui/react-collapsible`, `@radix-ui/react-tooltip`, `class-variance-authority` `Button`/`Badge`).
- [x] Built centered Gemini welcome view with live 23,000-email corpus ribbon and 4 clickable starter prompt cards.
- [x] Built docked floating Gemini composer pill (`ChatComposer`): auto-resize textarea, search mode pills (`Hybrid` | `Semantic` | `BM25`), source chips (`Emails` | `Docs`), `Attachments` filter toggle, and inline quick file upload (`.pdf`, `.docx`, `.xlsx`, `.txt`, `.csv`, `.eml`).
- [x] Rendered conversation stream (`CitationMarkdown` with `react-markdown` + `remark-gfm`) converting inline `[C1]`..`[Ck]` citations into clickable pills + horizontal source cards.
- [x] Built collapsible **Agent Trace** panel (`AgentTracePanel`) displaying `plan_query` -> `vespa_hybrid_retrieve` -> `synthesize` steps, inferred filters, hit counts, and latencies.
- [x] Built slide-over **Evidence & Attachment Drawer** (`EvidenceDrawer` via Radix `Sheet`) fetching full PostgreSQL email headers, body, `duplicate_folders`, and extracted attachments (`GET /api/v1/emails/{id}`).
- [x] Supported multi-chat in-memory session switching (`useChatStore`) with Recent Chats list, "+ New chat", and session delete in the sidebar.
- [x] Verified live in Chrome (`1440x900`) — caught and fixed 4 real defects (React #418 Suspense hydration race, `/icon.svg` favicon, collapsed `68px` sidebar header centering, form field `id`/`name` & collapsed `aria-label` accessibility).

### UI Phase 3 — Hybrid Search Explorer (BM25 vs Semantic vs Hybrid Lab)
- [ ] Build `/explorer` page to query Vespa directly across all indexed emails & docs.
- [ ] Add `FilterToolbar`: mode (`hybrid`, `semantic`, `bm25`, `recency_bm25`), `sender`, `mailbox`, `folder`, `has_attachments`, and `deduplicate` toggle.
- [ ] Display relevance score visualizations, `duplicate_folders` pills, attachment chips, and side-by-side mode comparison view.

### UI Phase 4 — Enterprise Connectors & Binary File Upload Hub
- [x] Build `/connectors` page rendering live cards for `Enron CSV`, `OneDrive`, `Outlook`, `Exchange`, and `Laserfiche` (`GET /api/v1/connectors`).
- [x] Build drag-and-drop binary file uploader (`.pdf`, `.docx`, `.xlsx`, `.txt`, `.csv`, `.eml`) wired to `POST /api/v1/connectors/{source}/upload` with extraction & chunk feedback.
- [x] Add live incremental Enron batch trigger (`POST /api/v1/emails/ingest/enron`) and Postgres -> Vespa sync progress bar (`vespa_synced / total_emails`).

### UI Phase 5 — Live Backend Observability, Accessibility & Docker Polish
- [x] Build `/monitor` page with KPI cards (`uptime`, `total_requests`, `avg_latency_ms`, `error_rate_pct`), per-route latency table, and live filterable log console (`level`, `request_id`, `logger_contains`) wired to `/api/v1/monitor/*`.
- [x] Add keyboard shortcuts (`Ctrl/Cmd+K` Command Palette, `/` commands, `Esc` stop), full focus-ring & screen-reader verification, and Dockerized `frontend` service on port `3000`.

---

## 5. Phase-by-Phase Evaluation Log

### UI Phase 1 Verification (2026-12-18) — `PASSED`
- **Resolved Runtime**: Node.js `v22.14.0`, npm `11.5.1`, Next.js `15.5.31`, React `19.1`, Tailwind CSS `4.1.7`, TanStack Query `5.76+`, Zustand `5.0.5`, Axios `1.9+`.
- **Quality Gates**:
  - `npm --prefix frontend run typecheck` (`tsc --noEmit`): **0 errors**.
  - `npm --prefix frontend run lint` (`next lint`): **0 warnings, 0 errors**.
  - `npm --prefix frontend run build`: **Compiled in 9.9 s**, `8/8` pages generated (`/` First Load JS `153 kB`, shared `103 kB`).
  - `npm --prefix frontend audit --omit=dev`: Reported Next 15 bundled `postcss` advisory (fix requires breaking upgrade to Next 16; tracked for post-POC).
### UI Phase 2 Verification (2026-12-18) — `PASSED`
- **Packages Added**: `@radix-ui/react-dialog`, `@radix-ui/react-collapsible`, `@radix-ui/react-tooltip`, `class-variance-authority`, `react-markdown`, `remark-gfm`.
- **Root Causes Fixed**:
  1. **Sidebar scrolling with page**: Replaced `min-h-dvh` + `lg:static` with locked `fixed inset-0 flex h-dvh w-screen overflow-hidden` and internal `flex-1 min-h-0 overflow-y-auto` scroll panes (`window.scrollY === 0` verified during chat scroll).
  2. **Tailwind v4 CSS variable opacity**: Registered all semantic colors via `@theme inline` (`bg-background/90`, `border-border`, `bg-surface-hover`) so opacity modifiers compile cleanly.
  3. **Browser-Verified Polish**: Added `src/app/icon.svg` (eliminating `/favicon.ico` 404), centered collapsed `68px` sidebar expand icon (`0.00px` offset), added `id`/`name` & `aria-label` attributes, and added client `mounted` hydration guards to prevent TanStack Query cache race across Next.js Suspense boundaries (React #418).
- **Build & Live Metrics**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/` First Load JS `239 kB`, live Agentic RAG query on `23,000` emails rendered in `161 ms` with `[C1]`–`[C5]` citations & full Postgres attachment drawer.
### UI Phase 3 Verification (2026-12-18) — `PASSED`
- **Modules Added**: `src/services/adapters/vespa-adapter.ts`, `src/services/domains/vespa.api.ts`, `src/hooks/use-vespa-explorer.ts`, `src/components/explorer/search-explorer.tsx`, updated `src/app/explorer/page.tsx`.
- **Features Delivered**: Live Vespa quantization & paging strip (`bfloat16`, `384-dim`, `paged` cold fields), **3-Mode Benchmark Arena** comparing `BM25` vs `Semantic HNSW (bfloat16)` vs `Hybrid Global-Phase RRF` side-by-side with RRF overlap breakdown and rank/presence badges, **Single Inspector** with sender/mailbox/folder/attachments/dedup/Top-K filters, preset test queries, and click-to-open PostgreSQL **Evidence Drawer**.
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/explorer` First Load JS **`177 kB`**, live HTTP `200` verified through `/api/backend/*` proxy on `:3000`.
### UI Phase 3b & Monochrome Antigravity IDE Workspace Refresh (2026-12-18) — `PASSED`
- **Modules Added/Refactored**: `src/app/sync/page.tsx`, `src/components/sync/sync-dashboard.tsx`, `src/services/domains/sync.api.ts`, `src/hooks/use-sync-manager.ts`, `src/components/shared/command-palette.tsx`, plus monochrome IDE overhaul of `globals.css`, `app-shell.tsx`, `chat-composer.tsx`, `chat-workspace.tsx`, `citation-markdown.tsx`, and `badge.tsx`.
- **Features Delivered**:
  - Dedicated `/sync` manager with live Postgres↔Vespa progress, throughput, ETA, Start/Pause/1-Batch/Full-Reindex/Ingest controls, and batch logs.
  - Monochrome obsidian/paper enterprise shell (`248px`/`56px` rail, `48px` header, `Ctrl+K` / `⌘K` Command Palette).
  - Antigravity IDE command chatbox: `/` slash commands, `@` context mentions, inline removable filter chips, collapsible 5-field filter bar (`sender`, `recipient`, `dateFrom`, `dateTo`, `attachments`), drag-and-drop upload, hover Edit/Copy on prompts, compact horizontal `[C#]` source pills, and live `AbortController` Stop (`Esc`).
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), Docker build passed (`/` **`246 kB`**, `/explorer` **`178 kB`**, `/sync` **`153 kB`** First Load JS, shared `103 kB`), live HTTP `200` verified on `/`, `/explorer`, `/sync`, `/api/health`, and `/api/backend/health`.
### UI Phase 3c — Dedicated Nested Hardware & Resource Usage Monitor (`/hardware`) (2026-12-18) — `PASSED`
- **Modules Added**: `src/services/domains/hardware.api.ts`, `src/hooks/use-hardware-usage.ts`, `src/components/hardware/hardware-dashboard.tsx`, `src/app/hardware/page.tsx`, upgraded `src/app/api/health/route.ts` with Node.js V8/RSS/CPU telemetry, and registered `/hardware` in `route-manifest.ts`, `app-shell.tsx`, `command-palette.tsx`, and `chat-composer.tsx`.
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/hardware` First Load JS **`155 kB`**, live HTTP `200` confirmed on `/hardware` and `/api/backend/api/v1/monitor/hardware` (`5/5` services healthy in `221 ms`).
### UI Phase 3d — Real-Time SSE Agent Progress & Token Streaming (2026-12-18) — `PASSED`
- **Modules Added/Updated**: `src/app/api/backend/api/v1/rag/chat/stream/route.ts` (zero-buffer SSE proxy), `src/services/domains/rag.api.ts` (`ragApi.chatStream`), `src/store/chat-store.ts` (streaming message actions), `src/components/chat/agent-trace-panel.tsx` (auto-expanding live thinking trace + elapsed timer), and `src/components/chat/chat-workspace.tsx` (live token Markdown + caret + Stop preservation).
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/` First Load JS **`248 kB`**, live SSE stream verified (`5` status events, `3` trace steps, `1` early citations event, `252` streamed LLM tokens, `done`).
### UI Phase 3e — Visual Storage Blueprint (`/sync`) & Visually Guided Search Learning Lab (`/explorer`) (2026-12-21) — `PASSED`
- **Modules Refactored**: `src/components/sync/sync-dashboard.tsx` (replaced raw console box with 4-step Sources → PostgreSQL → FastAPI → Vespa pipeline and live side-by-side PostgreSQL Heap/TOAST/B-Tree vs Vespa 3-tier RAM/Disk/Paged storage blueprint), `src/components/explorer/search-explorer.tsx` (rebuilt into 3 clean tabs: **1. Visual Guide** with interactive 6-stage query lifecycle + 4 search mode explainer cards + storage map, **2. Live Compare Lab** with guided experiments and plain-English RRF breakdown, **3. 12-Case Eval**).
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/explorer` **`189 kB`**, `/sync` **`161 kB`** First Load JS, live HTTP `200` verified.
### UI Phase 4 Verification (2026-12-21) — `PASSED`
- **Modules Added/Updated**: `src/services/domains/connectors.api.ts` (typed upload with chunking, quick document push, document list/delete), `src/hooks/use-connectors.ts`, `src/components/connectors/connectors-hub.tsx`, `src/app/connectors/page.tsx`, marked `/connectors` `ready: true` in `route-manifest.ts`, and added `/connectors` to `chat-composer.tsx`.
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/connectors` First Load JS **`161 kB`**, live HTTP `200` + live OneDrive ingest/Vespa-sync/DELETE-cascade verified through `:3000`.
### UI Phase 5 Verification & Live Single-Record JSON Inspector (2026-12-21) — `PASSED`
- **Modules Added/Updated**: `app/api/routes/sync.py` (`GET /api/v1/sync/sample-record`), `src/components/sync/record-json-inspector.tsx` (embedded in `/sync`), `src/hooks/use-monitor.ts`, `src/components/monitor/monitor-console.tsx`, `src/app/monitor/page.tsx`, marked `/monitor` `ready: true` in `route-manifest.ts` (all 6 UI routes 100% live), and added `/monitor` to `/` slash commands.
- **Quality Gates**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/monitor` **`155 kB`**, `/sync` **`162 kB`** First Load JS, live HTTP `200` confirmed across all 6 screens (`/`, `/explorer`, `/sync`, `/hardware`, `/connectors`, `/monitor`).
