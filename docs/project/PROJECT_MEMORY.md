# Vespa + PostgreSQL POC — Project Memory & Engineering Log

> **Purpose**: Living documentation, architecture reference, evaluation log, and temporary memory specifically for `vespa-poc`. Read this file at the start of every new iteration and update it alongside [`COMMAND_LOG.md`](./COMMAND_LOG.md) (commands manual & audit log), [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) (network ports & API reference), [`FRONTEND_ARCHITECTURE.md`](./FRONTEND_ARCHITECTURE.md) (Next.js UI plan & checklist), and [`POST_POC_ROADMAP.md`](./POST_POC_ROADMAP.md) (deferred production to-dos).

---

## 1. Project Goal & Long-Term Vision

### End Goal (Enterprise Multi-Source Agentic RAG Platform)
Fetch emails and documents from enterprise connectors (**OneDrive, Outlook, Laserfiche, Exchange**) -> store normalized records, metadata, attachments, and sync cursors in **PostgreSQL** (source of truth) -> index and run **hybrid search (BM25 + dense vector HNSW + structured filters)** in **Vespa** -> serve an **Agentic AI RAG** backend for a frontend UI.

### Phased POC Roadmap & Current State
- **Phase 1 — Initial Backend + PostgreSQL in Docker**: **COMPLETE & VERIFIED**
  - FastAPI async backend + PostgreSQL 16 running in healthy Docker containers with `documents` table, health checks, and full CRUD.
- **Phase 2 — Vespa Container, Schema Deployment & Sync/Search**: **COMPLETE & VERIFIED**
  - Added `vespaengine/vespa` (`8.804.15`) + automated `vespa-init` deployment container (`vespa/deploy.py`), deployed `doc.sd`, wired `/health/vespa` and `/api/v1/vespa/*`.
- **Phase 3 — Incremental Enron Dataset -> PostgreSQL -> Vespa (with Attachments)**: **COMPLETE & VERIFIED**
  - Added source-agnostic `emails`, `email_attachments`, and `ingestion_checkpoints` tables in PostgreSQL.
  - Built checkpointed streaming CSV loader (`enron email dataset/emails.csv`, 1.36 GB / ~517k rows) handling **both** real MIME multipart payloads and Enron stripped inline attachment references (`<< File: ... >>` and Notes `- file.ext` markers).
  - Deployed `email.sd` in Vespa (BM25 + recency ranking across `subject`, `body`, `attachment_names`, `attachment_text`).
  - Upgraded `VespaClient` to a shared pooled `httpx.AsyncClient` with concurrent batch feeding (`concurrency=16`).
  - Verified 2 incremental batches (`0..1500` -> `1500..3000`): **3,000 emails** + **331 attachments** ingested into Postgres and synced 1:1 into Vespa with **0 errors**.
- **Phase 4 — Hybrid Vector Search (BM25 + HNSW Embeddings) & Unified RAG Retrieval**: **COMPLETE & VERIFIED**
  - Configured native Vespa `hugging-face-embedder` (`BAAI/bge-small-en-v1.5`, 384-dim ONNX, `cls` pooling, L2-normalized) directly inside `vespa/app/services.xml` (`<document-processing />`).
  - Upgraded `doc.sd` and `email.sd` with `embed_text` -> synthetic 384-dim `embedding` (`prenormalized-angular` + HNSW `max-links-per-node: 16`) and `semantic` + `hybrid` (`global-phase` `reciprocal_rank_fusion`) rank profiles.
  - Added unified `POST /api/v1/rag/retrieve` across `email` + `doc` schemas with `[C1]`..`[Ck]` citations, and fixed RFC-2822 folded-subject whitespace (`\n\t`).
  - Re-embedded and HNSW-indexed all **3,000 Enron emails** in `117.6 s` (~`25.5 emails/sec`, `0` errors) and verified BM25 vs Semantic vs Hybrid RRF + cross-source RAG retrieval.
- **Phase 5 — RAG Deduplication, Binary Extractors, Enterprise Connectors & Agentic AI RAG**: **COMPLETE & VERIFIED**
  - Added `message_id` + content-signature deduplication across folder copies (`duplicate_folders` metadata) in Vespa email search and `/api/v1/rag/retrieve`.
  - Added binary text extractors (`pypdf 5.9.0`, `python-docx 1.2.0`, `openpyxl 3.1.5`) + overlapping `chunk_text` in `app/services/extractors.py` (wired into both MIME attachments and connector file uploads).
  - Built enterprise connector registry & ingestion/upload APIs (`GET /api/v1/connectors`, `POST /api/v1/connectors/{source}/ingest`, `POST /api/v1/connectors/{source}/upload`) for **OneDrive, Outlook, Exchange, and Laserfiche**.
  - Built Agentic AI RAG orchestrator (`POST /api/v1/rag/chat` with `query_analyzer`, auto-inferred filters, parallel deduplicated Vespa tool calls, `agent_trace`, and provider-agnostic **Gemini / OpenAI / Ollama** + deterministic extractive fallback) and enabled frontend CORS (`localhost:3000`, `localhost:5173`).
  - Added backend observability module (`app/core/logging.py` + `app/api/routes/monitoring.py`): structured `pretty`/`json` logging, `X-Request-ID` + `X-Response-Time-Ms` middleware, secret redaction, `/health 200` probe noise suppression, 500-entry in-memory log ring buffer (`/api/v1/monitor/logs`), and per-route HTTP metrics + live Postgres/Vespa dependency status (`/api/v1/monitor/metrics`).
  - Scaled Enron dataset by **+20,000 more emails** (`rows 3000..23000`) in `24.82 s` (`~806 emails/sec`) and completed full chunked Vespa ONNX sync: PostgreSQL and Vespa now hold **`23,000 / 23,000`** fully embedded HNSW emails (`vespa_unsynced: 0`) and **`2,166`** extracted attachments (across `1,344` emails). Created [`POST_POC_ROADMAP.md`](./POST_POC_ROADMAP.md) for all deferred production to-dos.
- **UI Phase 1 — Next.js 15 Enterprise Architecture & Gemini-Inspired Shell**: **COMPLETE & VERIFIED**
  - Authored phased blueprint in [`FRONTEND_ARCHITECTURE.md`](./FRONTEND_ARCHITECTURE.md).
  - Scaffolded `frontend/` (`Next.js 15.5.31`, React 19, TypeScript strict, Tailwind CSS v4, TanStack Query v5, Zustand v5, pooled Axios 3-layer HTTP client, hardened CSP/HSTS headers in `next.config.mjs`, `/api/health`, Gemini-style collapsible `AppShell`, dark/light theme, and live backend telemetry landing page).
  - Verified `typecheck` (`0` errors), `lint` (`0` warnings), and `next build` (`9.9 s`, 8/8 pages), then **Dockerized** `frontend` (`node:22-alpine` multi-stage standalone, `353 MB`, non-root `nextjs`) as `vespa-poc-frontend` on **`http://localhost:3000`** (`healthy`). Gated CSP `upgrade-insecure-requests` to HTTPS targets so local HTTP `http://localhost:3000 -> http://localhost:8000` calls work cleanly in browsers.
- **UI Phase 2 — Locked Gemini Shell, Radix/shadcn UI & Agentic RAG Chat**: **COMPLETE & VERIFIED**
  - Fixed Phase 1 layout/Tailwind v4 issues: switched to locked `fixed inset-0 h-dvh overflow-hidden` shell (sidebar stays fixed while only chat scrolls) and registered semantic design tokens in Tailwind v4 `@theme inline`.
  - Installed shadcn/Radix primitives (`@radix-ui/react-dialog`, `@radix-ui/react-collapsible`, `@radix-ui/react-tooltip`, `class-variance-authority`, `react-markdown`, `remark-gfm`).
  - Built `ChatWorkspace`, `ChatComposer` (with Hybrid/Semantic/BM25 pills, source toggles, attachments toggle, and inline quick file upload), `AgentTracePanel`, `CitationMarkdown` (clickable `[C#]` chips), `EvidenceDrawer` (fetching full Postgres email & attachments), and multi-session `useChatStore` with Recent Chats in sidebar.
  - Verified live in Chrome (`1440x900`), fixing React #418 Suspense hydration guard, `/icon.svg` favicon, collapsed `68px` rail centering, and form a11y attributes. Ready for **UI Phase 3** (`/explorer`).

---

## 2. Tech Stack & Resolved Versions

| Layer | Technology | Spec (`requirements.txt` / Docker) | Resolved Version | Purpose & Rationale |
| :--- | :--- | :--- | :--- | :--- |
| Language | Python | `python:3.12-slim` | Python 3.12 | Slim Docker image footprint, modern typing (`Mapped`, `str \| None`). |
| Web Framework | FastAPI | `>=0.115.0,<1.0.0` | `0.168.2` | Async REST API, Pydantic v2 validation, interactive Swagger UI (`/docs`). |
| ASGI Server | Uvicorn (`standard`) | `>=0.32.0,<1.0.0` | `0.58.0` (`uvloop 0.24.0`, `httptools 0.9.0`) | High-throughput async HTTP server. |
| Database | PostgreSQL | `postgres:16-alpine` | `PostgreSQL 16.16` | Source-of-truth relational DB (`UUID`, `JSONB`, FK cascades, `ON CONFLICT` idempotent upserts). |
| Search Engine | Vespa | `vespaengine/vespa` | `8.804.15` | Multi-schema (`doc`, `email`) BM25 + future HNSW hybrid vector search engine. |
| ORM & Driver | SQLAlchemy + `asyncpg` | `>=2.0.36`, `>=0.30.0` | `sqlalchemy 2.1.10`, `asyncpg 0.32.0` | Non-blocking async PostgreSQL queries and bulk inserts. |
| Config & Schemas | Pydantic + `pydantic-settings` | `>=2.9.0`, `>=2.6.0` | `pydantic 2.14.4`, `pydantic-settings 2.16.4` | Strict DTOs and `.env`-driven config. |
| HTTP Client | `httpx` | `>=0.28.0,<1.0.0` | `0.29.0` | Pooled async client (`max_connections=32`) for concurrent Vespa feeding & low-latency search. |
| Dataset | Enron Email Dataset | Local `enron email dataset/emails.csv` | `1.36 GB` (~517k rows) | Real corporate email corpus staged into `enron_data` Docker volume (`/data/enron/emails.csv`). |
| Embedder | BAAI/bge-small-en-v1.5 | Vespa `hugging-face-embedder` ONNX | 384-dim FP32 ONNX (`cls`, L2 norm) | Runs natively inside Vespa container (`<document-processing />`), keeping FastAPI lightweight (`78.7 MiB`). |
| Binary Extractors | `pypdf`, `python-docx`, `openpyxl` | Pure Python wheels | `5.9.0`, `1.2.0`, `3.1.5` | Extracts text from uploaded & MIME PDF, Word, and Excel files with overlapping chunking. |

---

## 3. Environment Discoveries & Architectural Decisions

### Host & Docker Environment
- **Workspace**: `c:\Users\GOKUL\Desktop\work\XECTEC\email-chat(RAG)\vespa-poc`
- **Docker Resources**: `12 CPUs`, `11.54 GiB` RAM allocated (`227.55 GB` free on `C:\`).
- **Host Ports**:
  - `5433:5432` -> `vespa-poc-db` (avoids `email-chat-poc-db-1` on `5432`)
  - `8000:8000` -> `vespa-poc-api`
  - `8080:8080` -> `vespa-poc-vespa` (Query / Document v1 HTTP)
  - `19071:19071` -> `vespa-poc-vespa` (Config Server / Deploy API)

### Key Architectural Decisions
1. **Docker Build Context Hygiene**: Excluded `enron email dataset/` and `*.csv` from `.dockerignore` and `.gitignore` so Docker image build context stays **`61.23 kB`** instead of 1.36 GB.
2. **Native Docker Volume (`enron_data`) for Large CSV**: Windows Docker Desktop / WSL2 bind mounts threw `OSError: [Errno 5] Input/output error` on the 1.36 GB file (compounded by a transient Windows host file lock). Staging `emails.csv` into a native Linux named volume (`enron_data:/data/enron`) eliminated I/O errors and yielded ~730–860 emails/sec ingestion speed.
3. **Resumable Checkpointed Incremental Pipeline**:
   - `ingestion_checkpoints` stores `last_row_index`, `total_ingested`, `total_attachments`, `total_skipped`, `status`, and `last_error`.
   - `emails.source_file` is `UNIQUE`, and chunk flushes use PostgreSQL `INSERT ... ON CONFLICT (source_file) DO NOTHING RETURNING id, source_file` so re-runs and resets are 100% idempotent.
4. **Dual-Mode Attachment Handling (`email_attachments`)**:
   - **Real MIME payloads** (`attachment_kind="mime_payload"`): extracts `filename`, `content_type`, `size_bytes`, `sha256`, and UTF-8 `extracted_text` for text/JSON/XML/CSV parts (ready for PDF/DOCX/XLSX extractors in Phase 4 and Outlook/Exchange/OneDrive/Laserfiche files).
   - **Enron stripped inline references** (`attachment_kind="inline_reference"`): parses `<< File: ... >>` and Lotus Notes `- filename.ext` lines, normalizes embedded newlines/whitespace, infers MIME type, stores rows in `email_attachments`, and indexes `attachment_names` in Vespa.
5. **Vespa Multi-Schema & Text Hygiene**:
   - Reserved name `document` avoided; deployed `doc.sd` and `email.sd` side by side in `services.xml` (`<nodes count="1" />`).
   - Stripped NUL bytes (`\x00`) for Postgres and illegal XML/control chars (`\x00-\x08`, `\x0b`, `\x0c`, `\x0e-\x1f`, `\x7f`, `\ufffe`, `\uffff`) before feeding Vespa — resulted in **0 feed errors** across 3,000 messy 2001 emails.

---

## 4. Project File Layout

```text
vespa-poc/
├── PROJECT_MEMORY.md          # Living project memory & engineering evaluation log
├── COMMAND_LOG.md             # Developer commands manual + chronological audit log (#01–#46)
├── PORTS_AND_ENDPOINTS.md     # Docker network topology, ports (:3000, :8000, :5433, :8080, :19071) & API catalog
├── FRONTEND_ARCHITECTURE.md   # Next.js 15 enterprise architecture, Gemini UI system & 5-phase checklist
├── POST_POC_ROADMAP.md        # Prioritized P0–P3 post-POC production roadmap
├── docker-compose.yml         # Services: db, vespa, vespa-init, api + volumes (postgres_data, vespa_data, enron_data)
├── Dockerfile                 # python:3.12-slim non-root image (copies app/ & scripts/)
├── frontend/                  # Next.js 15 + React 19 + TypeScript + Tailwind v4 + TanStack Query + Zustand
│   ├── next.config.mjs        # Hardened CSP, HSTS, security headers, outputFileTracingRoot
│   └── src/                   # app/, config/, providers/, services/{http,adapters,domains}, store/, hooks/, lib/, components/
├── .dockerignore              # Excludes enron email dataset/ and *.csv
├── .gitignore
├── .env.example / .env
├── requirements.txt
├── enron email dataset/       # Local 1.36 GB source CSV (gitignored & dockerignored)
│   └── emails.csv
├── scripts/
│   └── ingest_enron.py        # CLI runner for incremental Enron ingest + Vespa sync
├── vespa/
│   ├── deploy.py              # Zips vespa/app/, deploys to :19071, waits for :8080
│   └── app/
│       ├── services.xml       # Single-node container + content cluster (`doc` & `email`)
│       └── schemas/
│           ├── doc.sd         # Generic document schema (BM25)
│           └── email.sd       # Email schema (BM25 + recency_bm25 on subject/body/attachments)
└── app/
    ├── main.py                # FastAPI lifespan (init_db + pooled vespa_client start/close)
    ├── core/config.py         # Settings (Postgres, Vespa, ENRON_CSV_PATH)
    ├── db/
    │   ├── base.py
    │   ├── session.py
    │   └── models.py          # Document, Email, EmailAttachment, IngestionCheckpoint
    ├── schemas/
    │   ├── document.py
    │   └── email.py           # Email, Attachment, Checkpoint, Stats, Vespa Email Sync/Search DTOs
    ├── services/
    │   ├── vespa.py           # Pooled async VespaClient (doc + email batch upsert + YQL search)
    │   ├── enron.py           # Streaming Enron CSV parser, attachment extractor, checkpointed loader
    │   └── email_sync.py      # Incremental Postgres -> Vespa concurrent email sync
    └── api/routes/
        ├── health.py          # /health, /health/db, /health/vespa
        ├── documents.py       # /api/v1/documents CRUD
        ├── emails.py          # /api/v1/emails, /stats, /checkpoint, /ingest/enron
        └── vespa.py           # /api/v1/vespa/sync|search & /api/v1/vespa/emails/sync|search
```

---

## 5. Build, Verification & Evaluation Log

### Iteration 1 — Initial FastAPI + PostgreSQL Docker Setup (2026-12-17)
- **Status**: `PASSED` — `postgres:16-alpine` + FastAPI healthy, `3.9 ms` DB ping, full document CRUD verified.

### Iteration 2 — Vespa Engine Docker Integration (2026-12-17)
- **Status**: `PASSED` — `vespaengine/vespa` (`8.804.15`) + `vespa-init` auto-deploy healthy (`2.46 GiB` Vespa RAM), resolved `schema document` reserved-name error by renaming to `doc`.

### Iteration 3 — Incremental Enron Ingestion, Attachments & Vespa Email Sync (2026-12-17)
- **Status**: `PASSED`
- **Deployment**:
  - `docker compose up -d --build --wait` rebuilt `api` (`61.23 kB` build context) and activated Vespa Session 5 (`doc.sd` + `email.sd`) in **17s**.
  - Staged `enron email dataset/emails.csv` (`1.4 GB`) into `enron_data` volume via `docker cp` in **1m 02s** (after host file lock was cleared).
- **Incremental Ingestion + Sync Benchmarks (2 Consecutive Batches)**:

| Batch | CSV Rows | Ingested | Attachments Extracted | Postgres Time (Throughput) | Vespa Synced (`concurrency=16`) | Vespa Sync Time (Throughput) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Batch 1 | `0 .. 1500` | `1,500` | `110` | `2,051 ms` (~`731/s`) | `1,500` | `9,307 ms` (~`161/s`) | `0` |
| Batch 2 (auto-resumed) | `1500 .. 3000` | `1,500` | `221` | `1,737 ms` (~`863/s`) | `1,500` | `8,048 ms` (~`186/s`) | `0` |
| **Total** | **`0 .. 3000`** | **`3,000`** | **`331` (across 216 emails)** | **`3.79 s`** | **`3,000`** | **`17.36 s`** | **`0`** |

- **Live Verification Results**:
  - **Postgres vs Vespa Parity**: Postgres `total_emails = 3000`, `vespa_synced = 3000`, `vespa_unsynced = 0`; direct Vespa `select id from email where true` -> `totalCount = 3000`.
  - **Attachment Extraction Verified**: Example `allen-p/deleted_items/11.` extracted `bug_black.gif` (`image/gif`) & `Market briefs.xls` (`application/vnd.ms-excel`); `allen-p/sent_items/206.` extracted `Special Warranty Deed (AllenAgape).DOC` & `First Amendment to Contract (AMHPLeander).DOC` (embedded newlines cleanly normalized).
  - **Vespa Search Verification**:
    - `GET /api/v1/vespa/emails/search?q=forecast+california&ranking=bm25` -> `214` hits in **`39.18 ms`** (top relevance `13.08`).
    - `GET /api/v1/vespa/emails/search?q=Warranty+Deed&has_attachments=true&ranking=bm25` -> `3` exact thread hits in **`19.58 ms`** (down from ~35 ms before `httpx` connection pooling!), returning indexed `attachment_names`.

### Critical Evaluation of Iteration 3
- **Strengths**:
  - Connection-pooled `httpx.AsyncClient` cut warm Vespa query latency nearly in half (`~35 ms -> 19.6 ms`) and delivered `160–186 docs/sec` concurrent feeding with 0 errors.
  - Checkpointed incremental ingestion cleanly resumes at `last_row_index = 3000` for future batches (can scale to 10k, 50k, or all 517k rows without re-reading prior work into Postgres).
  - Data model (`source_system`, `email_attachments`, `ingestion_checkpoints`) directly prepares the ground for **Outlook, Exchange, OneDrive, and Laserfiche** connectors.
- **Small Polish Items Spotted in Real Data**:
  1. **RFC-2822 Folded Subjects**: Some Enron subjects still contain `\n\t` line-folding whitespace (e.g., `"RE: Special Warranty Deed... - Lakeline\n \tApts\t."`). Normalize `subject` with `re.sub(r"\s+", " ", subject)` in `app/services/enron.py` on next edit.
  2. **Placeholder Archival Dates (`1980-01-01T00:00:00Z`)**: Enron unsent drafts carry epoch-ish `1979-12-31 PST` dates; keep in mind when tuning `recency_bm25` weights.
  3. **Large-Offset CSV Skip**: `itertools.islice` skips rows fast up to ~50k rows, but for 200k+ rows in a 1.36 GB CSV we should persist `last_byte_offset` (reading raw binary lines or chunked CSV splits) if ingesting all 517k rows in small increments.
  4. **Binary Attachment Text Extraction**: Currently decodes text/JSON/XML/CSV MIME attachments; add `pypdf` / `python-docx` / `openpyxl` / `unstructured` when onboarding real OneDrive/Outlook/Laserfiche binary files.

### Iteration 4 — Hybrid Vector Search (HNSW + RRF) & Unified RAG Retrieval (2026-12-17)
- **Status**: `PASSED`
- **Deployment**:
  - Deployed `services.xml` (`bge_small` ONNX embedder + `<document-processing />`) and upgraded `doc.sd` + `email.sd` (`embedding` HNSW tensor + `semantic`/`hybrid` RRF rank profiles).
  - Vespa downloaded `BAAI/bge-small-en-v1.5`, initialized ONNX Runtime cleanly, and hot-swapped to **Application Config Generation 7** with zero downtime.
- **Re-Embedding & HNSW Indexing Benchmarks (3,000 Enron Emails, `concurrency=8`)**:
  - Pilot (`50` emails): `2.46 s` (`20.4 emails/sec`, `0` errors)
  - Batch A (`1,500` emails): `57.28 s` (`26.2 emails/sec`, `0` errors)
  - Batch B (`1,450` emails): `57.87 s` (`25.1 emails/sec`, `0` errors)
  - **Total**: **`3,000 / 3,000`** emails embedded & HNSW-indexed in **`117.6 s`** (~`25.5 emails/sec`, `remaining_unsynced = 0`).
- **Search Mode & Unified RAG Verification**:
  - Conceptual query (`informal offsite retreat instead of formal corporate conference`): `bm25` `25.54 ms`, `semantic` `58.65 ms` (closeness `0.7194`), `hybrid` RRF `73.72 ms`.
  - Hybrid + attachment filter (`property deed amendment`, `has_attachments=true`): `64` hits in **`35.31 ms`**, returning clean folded-subject headers + `attachment_names`.
  - Unified `POST /api/v1/rag/retrieve` (`sources=["email", "doc"]`, `mode="hybrid"`): **`51.4 ms`** returning `[C1]` simulated OneDrive policy doc (`RRF 0.0328`) + `[C2–C4]` Enron emails (`daily.pdf`).
- **Post-ONNX Container Memory Footprint (`docker stats --no-stream`)**:
  - `vespa-poc-db`: `50.2 MiB` (`0.42%`) | `vespa-poc-api`: `78.7 MiB` (`0.67%`) | `vespa-poc-vespa`: **`4.235 GiB`** (`36.69%` of `11.54 GiB`).

### Critical Evaluation of Iteration 4
- **Strengths**:
  - Running `bge-small-en-v1.5` ONNX natively inside Vespa kept FastAPI tiny (`78.7 MiB`) with zero PyTorch dependencies, zero external embedding API keys, and ~`35–51 ms` hybrid search latency.
  - Vespa's `global-phase` `reciprocal_rank_fusion` cleanly blends disparate BM25 (`~10–30`) and cosine closeness (`0–1`) scales without manual weight fragility.
- **Key Discovery for Phase 5**:
  1. **Duplicate Email Copies Across Enron Folders**: Unified RAG retrieval returned 3 copies of the same email from `all_documents`, `discussion_threads`, and `notes_inbox` sharing the same `message_id`. Phase 5 should add **Vespa `grouping` / `collapsefield` on `message_id`** (or API-level `message_id` dedup) so every top-K RAG citation is a unique email.
  2. **Vespa RAM Planning**: Adding ONNX + 3,000 384-dim HNSW vectors increased Vespa RAM from `2.46 GiB` -> `4.24 GiB`. Before indexing 100k+ emails with embeddings, evaluate `bfloat16` or `int8` quantized vectors (`paged` attribute or `distance-metric: hamming` binary quantization) in Vespa to control RAM growth.

### Iteration 5 — Deduplicated RAG, Binary Extractors, Enterprise Connectors & Agentic AI Chat (2026-12-18)
- **Status**: `PASSED`
- **What Was Added**:
  - `app/services/extractors.py` (`pypdf`, `python-docx`, `openpyxl`, UTF-8 text, overlapping `chunk_text`), wired into `app/services/enron.py` MIME parsing and `app/connectors/registry.py`.
  - `app/connectors/registry.py` + `app/api/routes/connectors.py` (`GET /api/v1/connectors`, `POST /api/v1/connectors/{source}/ingest`, `POST /api/v1/connectors/{source}/upload`).
  - `message_id` + content-signature folder deduplication in `app/services/vespa.py` (`deduplicate=True` default, preserving `duplicate_folders`).
  - `app/services/agentic_rag.py` + `POST /api/v1/rag/chat` (query planner, auto-filter inference, fallback relaxation, `agent_trace`, Gemini/OpenAI/Ollama + extractive fallback) + frontend CORS in `app/main.py`.
- **Live Verification**:
  - Rebuilt `vespa-poc-api` only (`50s`) with zero Vespa/Postgres downtime.
  - Dedup collapsed 3 folder copies of `Bloomberg Power Lines Report` into 1 citation with `duplicate_folders=['discussion_threads', 'notes_inbox']`.
  - Uploaded real binary `.docx` (`laserfiche`, `python-docx`, `135` chars) and `.xlsx` (`onedrive`, `openpyxl`, `93` chars) -> persisted to Postgres -> embedded & synced to Vespa.
  - `POST /api/v1/rag/chat` executed in **`49.27 ms`**, producing a 3-step `agent_trace` and citing **Enron emails + Laserfiche `.docx` + OneDrive `.xlsx`** in a single grounded response; attachment-intent query auto-inferred `has_attachments=True` (`32.0 ms`).

### Evaluation & Future Phase 6 Opportunities
- **POC Goal Achieved**: The complete end-to-end architecture — multi-source ingestion (Enron CSV + OneDrive/Outlook/Exchange/Laserfiche connectors & binary file uploads) -> PostgreSQL source-of-truth -> Vespa hybrid BM25 + HNSW vector search -> Agentic AI RAG API with citations & trace — is running, verified, and documented in Docker.
- **Next Production Enhancements (Phase 6 if continuing)**:
  1. **LLM Query Rewriting**: Strip conversational phrasing (`"Find emails with ..."` -> `"Warranty Deed"`) via LLM in `plan_query` when an API key is configured.
  2. **Live OAuth Polling Workers**: Add background Microsoft Graph (`/me/messages`, `/me/drive/items/delta`) and Laserfiche sync workers using `ingestion_checkpoints`.
  3. **Frontend UI**: Connect a Next.js / React chat UI (CORS already enabled on `localhost:3000` / `localhost:5173`) to `POST /api/v1/rag/chat`, `GET /api/v1/connectors`, and `POST /api/v1/connectors/{source}/upload`.

### Iteration 5b — RAG Sender-Name Extraction, Vespa Regex Matching & Honest Abstention (2026-12-18)
- **Trigger**: Live UI test of `"is there any email related from sender name 'Muthu'"` in `mode=semantic` returned 5 unrelated forwarded emails because: (1) pure HNSW `nearestNeighbor` always returns `top_k` vectors even on low similarity, (2) `query_analyzer` only matched `@` addresses (leaving `sender=None`), (3) Vespa `sender contains` only matches exact string attributes (not substring `"muthu"` in `muthukumar.krishnan@...`), and (4) fallback relaxed `sender` on 0 hits.
- **Fixes Applied**:
  - Upgraded `app/services/vespa.py` (`search_emails`) to use Vespa YQL `sender matches "<regex>"` (case-insensitive substring/multi-token match) and support filter-only `order by sent_at desc` (`unranked`) when no topic text remains after filter extraction.
  - Upgraded `app/services/agentic_rag.py` to extract quoted & unquoted sender names, strip boilerplate phrasing, route pure sender lookups to `vespa_sender_filter_search`, and **never** silently drop an explicit/inferred `sender` filter on 0 hits.
- **Verified Live**: Exact query in `mode=semantic` now returns the 2 unique deduplicated emails from `muthukumar.krishnan@owen2002.vanderbilt.edu` (`Summer Associate Program at Enron`, `133.9 ms`); non-existent sender honestly returns `0` citations.

### Iteration 5c — Multi-Turn Conversation Memory, PostgreSQL Citation Hydration & Vertex AI Express Routing (2026-12-18)
- **Trigger**: Follow-up Turn 2 (`"summarize these 2 emails for me"`) after Turn 1 (`"is there any emails from Muthu ?"`) failed because `/api/v1/rag/chat` was single-turn/stateless (no conversation history or prior citations), causing Vespa to retrieve 5 unrelated emails containing the word `"summary"`. In addition, testing with the user's `AQ.` Vertex AI Express Gemini key initially returned `404` against AI Studio (`generativelanguage.googleapis.com`) and leaked `?key=` in `httpx` warning logs.
- **Fixes Applied**:
  - **Multi-Turn Coreference & Full-Record Hydration** (`app/schemas/rag.py`, `app/api/routes/rag.py`, `app/services/agentic_rag.py`): Added `history` (last 8 messages) and `previous_citations` to `RagChatRequest`. `_detect_followup_targets` detects follow-ups referencing prior citations (`"these 2 emails"`, `"summarize them"`, `"[C1]"`, `"first email"`) and invokes `coreference_resolver` -> `postgres_get_by_ids` (`_fetch_full_records_from_postgres`) to hydrate full email bodies and attachments directly from PostgreSQL without drifting on Vespa search.
  - **Frontend Multi-Turn Wiring** (`frontend/src/services/domains/rag.api.ts`, `frontend/src/components/chat/chat-workspace.tsx`, `frontend/src/components/chat/agent-trace-panel.tsx`): Every chat send now includes recent turn `history` and the previous assistant turn's `previous_citations`, plus a `Database` trace icon for `fetch_full_records`.
  - **Vertex AI Express + AI Studio Auto-Routing & Secret Redaction** (`app/services/agentic_rag.py`, `app/core/logging.py`): `_call_gemini` sends keys strictly via the `x-goog-api-key` HTTP header (never URL query strings), auto-routes `AQ.` keys to `https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent` and `AIza...` keys to `generativelanguage.googleapis.com`, surfaces upstream HTTP error messages cleanly in fallback output, and redacts `?key=`, `AQ.*`, `AIza*`, and `sk-*` in all logs.
- **Verified Live**:
  - Turn 1 (`"is there any emails from Muthu ?"`) -> `query_analyzer -> vespa_sender_filter_search` -> 2 exact Muthu emails.
  - Turn 2 (`"summarize these 2 emails for me"`) -> `coreference_resolver -> postgres_get_by_ids` -> hydrated both exact Muthu emails from PostgreSQL (`0` unrelated hits, `0` leaked keys in `/api/v1/monitor/logs`).
  - Diagnosed `403 Forbidden` on `aiplatform.googleapis.com` as `Agent Platform API (aiplatform.googleapis.com)` not yet enabled on the user's GCP project (`1094882147852`); user can enable that API or swap in a Google AI Studio `AIza...` key to unlock live Gemini 2.5 Flash generative answers immediately.

### Iteration 5d — Local GPU LLM Synthesis via Host Ollama (`qwen2.5:3b`) (2026-12-18)
- **Trigger**: After enabling `aiplatform.googleapis.com`, Vertex AI returned `403: This API method requires billing to be enabled`; user opted to use a local Ollama model for the POC.
- **Setup**:
  - Detected host **Ollama `0.40.22`** already running on Windows (`localhost:11434`) with an **NVIDIA GeForce RTX 4050 Laptop GPU (`6 GiB` VRAM)**.
  - Pulled **`qwen2.5:3b`** (`1.9 GB`, loads `2.4 GB` **100% GPU** with `num_ctx: 8192` and `temperature: 0.2`).
  - Verified Docker-to-host connectivity from `vespa-poc-api` via `http://host.docker.internal:11434/api/tags` (`HTTP 200`).
  - Configured `.env` with `RAG_LLM_PROVIDER=ollama`, `OLLAMA_BASE_URL=http://host.docker.internal:11434`, `OLLAMA_MODEL=qwen2.5:3b` and verified live inside `vespa-poc-api`.
- **Verified Live (Warm GPU)**:
  - Turn 1 (`"is there any emails from Muthu ?"`): `query_analyzer -> vespa_sender_filter_search -> ollama` (`qwen2.5:3b`) in **`1.10 s`** (`[C1]`, `[C2]`).
  - Turn 2 (`"summarize these 2 emails for me"`): `coreference_resolver -> postgres_get_by_ids -> ollama` (`qwen2.5:3b`) in **`2.20 s`** with accurate, grounded `[C1]`/`[C2]` synthesis.

### Iteration 6 — Real LangGraph Tool-Calling Agent, Explicit `fastembed` 384-Dim Vectors & Cross-Encoder Reranking (2026-12-18)
- **Trigger**: User caught that `"is these any emails from Muthu"` worked while `"is these any mails from Muthu"` failed (regex only matched `emails? from`) and requested a real Senior AI Agentic architecture using real-world packages with explicit input query vector embedding, vector search, Cross-Encoder reranking, and conversational mode.
- **What Was Built (Phases A + B + C)**:
  - **Real-World Packages Added** (`requirements.txt`): `langgraph`, `langchain-core`, `langchain-ollama`, `langchain-openai`, `fastembed`, `cachetools`, `tenacity` + persistent Docker volume `model_cache:/app/.cache` in `docker-compose.yml` so ONNX weights persist across rebuilds.
  - **Phase A — Explicit Query Vectorization & Cross-Encoder Reranking** (`app/services/embeddings.py`, `app/services/vespa.py`, `app/main.py`):
    - `fastembed` `TextEmbedding("BAAI/bge-small-en-v1.5")` computes 384-dim unit-norm vectors (`TTLCache`, `~19–33 ms` cold, `0.07 ms` cache hit) and sends them directly to Vespa HNSW via `input.query(q_emb): {"values": query_vector}` (`vector_source="explicit_vector"`), matching all 23,000 indexed Enron emails with zero re-indexing.
    - `fastembed` `TextCrossEncoder("Xenova/ms-marco-MiniLM-L-6-v2")` reranks top-15/20 Vespa hybrid candidates down to top-K precision hits with a relevance abstention gate.
    - Non-blocking background warm-up in FastAPI `lifespan` keeps container boot <5s.
  - **Phase B + C — LangGraph Stateful Tool-Calling Graph** (`app/agent/state.py`, `app/agent/tools.py`, `app/agent/graph.py`):
    - `StateGraph(AgentGraphState)` with cyclic `agent <-> tools` self-correction (up to `rag_max_tool_iterations=3`) + `finalize` safety node, backed by `ChatOllama(qwen2.5:3b)` / `ChatOpenAI` + hardened regex fallback in `app/services/agentic_rag.py`.
    - 4 Pydantic-typed tools: `search_emails`, `search_documents`, `get_full_records` (PostgreSQL hydration), and `get_corpus_stats`.
    - Frontend `AgentTracePanel` updated with dedicated icons for `agent_plan`, `embed_query`, `rerank`, `corpus_stats`, and `direct_reply`.
- **Verified Live (All 5 Scenarios Passed)**:
  1. **Conversational greeting** (`"Hi! What can you help me with today?"`): **`881 ms`**, `direct_reply` (`0` Vespa calls).
  2. **Typo + `"mails"` sender query** (`"is these any mails from Muthu"`): **`2.36 s`**, `agent_plan -> search_emails(sender="Muthu")` -> `vespa_sender_filter_search (28 ms)` -> 2 exact Muthu emails.
  3. **Multi-turn follow-up** (`"summarize these 2 emails for me"`): **`2.47 s`**, `agent_plan -> get_full_records(["C1","C2"])` -> `postgres_get_by_ids (10 ms)` -> grounded `[C1]`/`[C2]` summary.
  4. **Cyclic self-correction + Explicit 384-dim vector + Cross-Encoder rerank** (`"California electricity price forecast and power crisis"`): **`4.18 s`**, `search_documents (0 hits)` -> cyclic loop to `search_emails` -> `embed_query (0.07 ms cache hit, dims=384)` -> `vespa_vector_email_search (15 candidates, explicit_vector)` -> `fastembed_cross_encoder (15->4, top_score=3.2393)` -> cited `[C1]`–`[C4]` answer.
  5. **Corpus inventory** (`"How many emails and documents are currently indexed?"`): **`1.81 s`**, `get_corpus_stats` -> exact `23,000` emails, `2,166` attachments, `0` documents.

### Iteration 6b — Futuristic Non-Technical AI Reasoning Timeline Redesign (2026-12-18)
- **Trigger**: User screenshot showed the raw developer `AgentTracePanel` (`langgraph_ollama`, `mode=unranked_recency`, `vector_source=none`, `conversational_only=true`) and requested a futuristic redesign useful for everyday non-technical users.
- **What Changed** (`frontend/src/components/chat/agent-trace-panel.tsx`, `frontend/src/app/globals.css`, `frontend/src/components/chat/chat-workspace.tsx`):
  - **Luminous Summary Pill**: Auto-generated plain-English headline (e.g., *"Checked emails from Gokul · No matches"*, *"Found 2 emails from Muthu"*, *"Reviewed 15 matches · Selected top 4"*, *"Answered directly · No search needed"*) with status glow dot, total latency, and step count.
  - **Glassmorphic Vertical Neural Timeline (`Simple` default + 1-click `Tech` toggle)**: Translates every LangGraph/`fastembed`/Vespa/Cross-Encoder/Postgres step into warm human English with glowing icon nodes, proportional speed bars, theme-safe WCAG-AA Dark & Light badges, and Copy Summary button.
  - **Actionable Guidance Footer**: Shows reassuring zero-match tips + 1-click `"See what's indexed"` action when 0 records match, or source-verification guidance when citations exist.
- **Tool Schema Hardening (`app/agent/tools.py`)**: Removed `mode` enum from `SearchEmailsInput` (preventing small-model hallucinated values like `"relevancy"` from failing Pydantic validation), added `ConfigDict(extra="ignore")`, and added defensive validators for optional strings, booleans, `top_k` clamping, and `citation_ids`. Verified `"summarise Muthu responses to interviews for the Summer Associate Program at Enron to arora"` completes cleanly in **`3.44 s`** with all 5 steps (`agent_plan -> embed_query -> retrieve -> rerank -> synthesize`).
- **Simplified Step-by-Step Progress UI & Enterprise Demo Corpus Seed**:
  - Replaced heavy glass/badge cards in `AgentTracePanel` with a clean, minimalist step-by-step progress list (`Check`/`CircleAlert` + concise plain-English step + timing + subtle `"Show technical details"` toggle).
  - Seeded **7 realistic XecTec enterprise emails** (`5` Outlook + `2` Exchange, with `3` attachments: `helios_q4_budget.xlsx`, `vespa_benchmark_report.pdf`, `apex_renewal_quote.pdf`) and **2 cross-source documents** (`1` OneDrive Procurement Policy + `1` Laserfiche Apex Cloud MSA) into PostgreSQL & Vespa HNSW (`23,007` total emails, `2,169` attachments, `2` enterprise docs, `0` unsynced).
- **End-of-Day Architecture & Search Reports Generated**:
  - `PROJECT_STATUS_REPORT.md` — Complete tech stack, backend/frontend package inventory ("for what"), backend architecture, completed functionality, and roadmap.
  - `ARCHITECTURE_AND_INFRA_REPORT.md` — System & Docker infra design, live container memory snapshot (`~4.91 GiB` Docker + `2.4 GB` RTX 4050 VRAM), and hardware sizing tiers (Local POC -> Department -> Enterprise 1M+).
  - `HOW_SEARCH_WORKS.md` — Dedicated end-to-end guide detailing every indexing and 8-stage agentic query/vector/rerank pipeline stage with Mermaid diagrams, Vespa ranking math, and measured walkthroughs.
  - `DEV_SERVER_DOCKER_SETUP.md` — Complete Linux/Windows dev-server Docker deployment manual (prerequisites, `.env` setup, containerized vs host Linux Ollama `docker-compose.override.yml`, Postgres dump + Vespa re-sync migration, Nginx/UFW security, and troubleshooting).

### Iteration 7 — Vespa `bfloat16` Vector Quantization, `paged` Metadata & UI Phase 3 (`/explorer`) (2026-12-18)
- **Vespa Quantization & Paging (`vespa/app/schemas/email.sd`, `doc.sd`, `validation-overrides.xml`)**:
  - Upgraded `field embedding` from `tensor<float>(x[384])` to **`tensor<bfloat16>(x[384])`** (50% vector RAM reduction; kept in-RAM per official Vespa HNSW best practice) and marked cold metadata attributes **`paged`** (`source_file`, `message_id`, `mailbox`, `folder`, `recipients`).
  - Added `GET /api/v1/vespa/info` live telemetry endpoint and wired explicit `fastembed` 384-dim query vectors + optional filter-only queries into `/api/v1/vespa/emails/search` and `/api/v1/vespa/search`.
  - Measured Vespa RAM dropped from **`5.143 GiB`** (`69k float32`) -> **`3.699 GiB`** after restart (`-1.44 GiB`). Priority `600` records (`2` docs, `7` XecTec emails, Muthu, first `500` Enron) re-indexed in `24.3 s` with verified `bfloat16` HNSW closeness (`0.8577`) and Hybrid RRF (`0.0328`); remaining `72k` Enron emails queued in detached chunked background sync (`/tmp/vespa_sync_bfloat16.log`).
- **UI Phase 3 — Visual Hybrid Search Explorer (`/explorer`)**:
  - Built `vespa-adapter.ts`, `vespa.api.ts`, `use-vespa-explorer.ts`, and `search-explorer.tsx` (`177 kB` First Load JS, `0` TS/ESLint errors).
  - Features live Vespa quantization/paging KPI cards, **3-Mode Benchmark Arena** (`BM25` vs `Semantic HNSW bfloat16` vs `Hybrid Global RRF` in parallel with overlap breakdown, relative score bars, and latency), **Single Inspector** (sender/mailbox/folder/attachments/dedup/Top-K filters), one-click preset test queries, and full PostgreSQL **Evidence Drawer** on click.

### Iteration 8 — Model Upgrades (`qwen2.5:7b` + 768d `bge-base-en-v1.5` + `bge-reranker-base`), Recipient/Date Filters, Dedicated `/sync` Screen & 12-Case Golden Eval (2026-12-18)
- **Model Stack Upgraded**:
  - **Embeddings**: Upgraded Vespa (`services.xml`, `email.sd`, `doc.sd`) + FastAPI `fastembed` from 384-dim `BAAI/bge-small-en-v1.5` -> **768-dim `BAAI/bge-base-en-v1.5` (`tensor<bfloat16>(x[768])`)** (`1.5 KB`/doc — same RAM as old 384d `float32`, 2× semantic capacity).
  - **Cross-Encoder Reranker**: Upgraded from `ms-marco-MiniLM-L-6-v2` (22M) -> **`BAAI/bge-reranker-base`** (278M, 12× larger).
  - **Tool-Calling & Reasoning LLM**: Pulled and switched `.env` to **`qwen2.5:7b`** (`5.3 GB`, `79% GPU / 21% CPU` on RTX 4050 6 GB at `num_ctx=6144`).
- **Richer Structured Filters (`#3`)**: Added **`recipient`** (`recipients matches "<regex>"`), **`date_from`** (`sent_at >= epoch`), and **`date_to`** (`sent_at <= epoch`) across Vespa YQL (`app/services/vespa.py`), FastAPI routes, LangGraph `search_emails` tool, and `/explorer` UI. Also hardened Vespa query timeout to `"5s"` to prevent `504` under concurrent 768-dim feed load.
- **Dedicated Sync Manager (`/sync`)**:
  - Backend: `app/services/sync_manager.py` + `app/api/routes/sync.py` (`GET /api/v1/sync/status`, `POST /api/v1/sync/start`, `POST /api/v1/sync/stop`, `POST /api/v1/sync/batch`, `POST /api/v1/sync/ingest-enron`) with priority syncing for docs + Outlook/Exchange emails before Enron batch loops.
  - Frontend: `frontend/src/components/sync/sync-dashboard.tsx` + `frontend/src/app/sync/page.tsx` (added to sidebar `ROUTE_MANIFEST`) featuring live progress bar, throughput (`emails/s`), ETA, Start/Pause/1-Batch/Full-Reindex/Ingest controls, Postgres↔Vespa parity cards, active model stack, and live batch logs.
- **Automated 12-Case Golden Evaluation Suite (`#5`)**:
  - Built `app/services/eval_suite.py`, `scripts/eval_rag.py`, `POST /api/v1/rag/eval`, and 1-click **Run 12-Case Eval** scorecard inside `/explorer`.
  - **Verified Live Results**: **`12/12 (100.0%)`** Recall@5 and **`0.9583` MRR** across BM25, Semantic (`768d bfloat16`), and Hybrid RRF + `BAAI/bge-reranker-base`; `qwen2.5:7b` nailed `search_emails(sender="Gokul", recipient="Priya", date_from="2026-12-01", date_to="2026-12-31")` on the very first try (`27.2 ms` Vespa retrieval).

### Iteration 8b — Minimal Monochrome Enterprise & Antigravity IDE Chatbox Redesign (2026-12-18)
- **Trigger**: User requested replacing colorful RAG styling with a minimal, crisp, monochrome enterprise UI featuring an Antigravity IDE-style command chatbox, tighter layout, and keyboard-first UX.
- **What Changed**:
  - **Monochrome Obsidian/Paper Theme (`globals.css`, `badge.tsx`, `app-shell.tsx`)**: Replaced colorful accents and `.gemini-spark` rainbow gradients with high-contrast monochrome obsidian (`#0b0c0e` canvas, `#101215` rail, `#14161a` surface, `#e5e8ee` primary ink) and crisp paper light mode; tightened sidebar to `248px`/`56px` and header to `48px` with `768d bfloat16 · RRF` telemetry tag and live unsynced badge on `/sync`.
  - **Antigravity IDE Command Chatbox (`chat-composer.tsx`, `rag.api.ts`, `use-rag-chat.ts`)**: Added live `/` slash command menu (`/sender`, `/to`, `/date`, `/attachments`, `/emails`, `/docs`, `/all`, `/hybrid`, `/semantic`, `/bm25`, `/stats`, `/explorer`, `/sync`, `/new`), `@` context mention menu (`@emails`, `@docs`, `@onedrive`, `@laserfiche`, `@attachments`, `@Gokul`/`@Priya`/`@Muthu`/`@Arjun`/`@Ananya`/`@Karthik`/`@Meera`), inline removable filter chips, collapsible 5-field filter bar (`sender`, `recipient`, `dateFrom`, `dateTo`, `attachments`), drag-and-drop file upload, and live `AbortController` Stop button (`Esc`).
  - **IDE Thread Stream & Global Command Palette (`chat-workspace.tsx`, `citation-markdown.tsx`, `command-palette.tsx`, `ui-store.ts`)**: Minimal empty state with 1-line prompt rows, full-width bordered user prompt blocks with hover Edit/Copy, horizontal `[C#]` source pill strip (opening the Postgres Evidence Drawer), Retry/Copy actions, and global `Ctrl+K` / `⌘K` Radix Dialog palette for instant route navigation, new chat, thread switching, and theme toggling.
- **Verified Live**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings/errors), Docker `vespa-poc-frontend` rebuilt (`/` `246 kB`, `/explorer` `178 kB`, `/sync` `153 kB` First Load JS), HTTP `200` confirmed on `/`, `/explorer`, `/sync`, `/api/health`, and `/api/backend/health`.

### Iteration 8c — Dedicated Nested Hardware & Resource Usage Screen (`/hardware`) (2026-12-18)
- **Trigger**: User requested a dedicated hardware usage screen displaying every resource used by the project at a detailed nested level.
- **Backend Telemetry (`app/services/hardware_monitor.py`, `app/api/routes/monitoring.py`, `frontend/src/app/api/health/route.ts`)**:
  - Built zero-privilege `GET /api/v1/monitor/hardware` collecting 5 services in parallel (`~221 ms`) without mounting `docker.sock`:
    1. **Docker VM (`/proc/meminfo`, `/proc/loadavg`, `/proc/cpuinfo`)**: vCPU cores, CPU model, 1m/5m/15m load, total/used/available RAM.
    2. **Vespa 8 (`http://vespa:19092/metrics/v2/values`)**: All **11 internal daemons** (RSS, Virt, CPU %, Heap Free) -> **Level 3** Proton schemas (`email`, `doc`: allocated RAM, index disk, WAL disk, active docs, tensor spec, paged fields) & JDisc threadpools + JVM GC.
    3. **Host GPU & Ollama (`http://host.docker.internal:11434/api/ps` + `/api/tags`)**: Live GPU VRAM vs System RAM offload split per loaded model + all installed models on disk.
    4. **PostgreSQL 16 (`pg_stat_*`, `pg_total_relation_size`)**: DB size, memory config (`shared_buffers`, `work_mem`), buffer cache hit ratio, connections -> **Level 2** tables (`emails`, `email_attachments`, `documents`, `ingestion_checkpoints`: Heap/TOAST/Index split, live/dead tuples, scans) -> **Level 3** all 19 individual B-tree indexes.
    5. **FastAPI + FastEmbed (`/proc/self/*`) & Next.js (`http://frontend:3000/api/health`)**: Python RSS/Peak RSS/threads/FDs, ONNX models & vector TTL cache, mounted Docker volumes (`model_cache`, `enron_data`) with file/dir breakdown, plus Node.js RSS & V8 Heap breakdown.
    6. **Live Observed Scale Projections**: Measured bytes/email projected to `100k`, `500k`, and `1M` emails.
- **Frontend UI (`frontend/src/components/hardware/hardware-dashboard.tsx`, `frontend/src/app/hardware/page.tsx`)**:
  - Minimal monochrome 3-level expandable tree with `Live 3s` / `10s` / `Paused` polling, `Expand all` / `Collapse all`, Service Footprint Matrix, and `/hardware` wired into sidebar, `Ctrl+K` palette, and `/` slash commands.
- **Verified Live**: `5/5` services `ok` (`221 ms`), `12 vCPU`, `5.62 GiB` Project RAM (`3.53 GiB` Vespa across 11 daemons + `1.92 GiB` API ONNX + `96.8 MiB` Next.js + PG shared buffers), `11.45 GiB` Project Disk; `/hardware` HTTP `200` (`155 kB` First Load JS).

### Iteration 8d — End-to-End Real-Time SSE Agent Progress & Token Streaming (2026-12-18)
- **Trigger**: User requested showing live agent thinking progress and progressive streaming instead of popping the full answer onto the screen all at once.
- **Backend Streaming (`app/agent/state.py`, `app/agent/graph.py`, `app/services/agentic_rag.py`, `app/api/routes/rag.py`)**:
  - Added `on_event` callback + `emit()` on `AgentRunContext` so every `add_trace()` and `register_citations()` emits live events immediately.
  - Upgraded `run_langgraph_agent` to stream `llm_with_tools.astream(...)` / `llm.astream(...)`, emitting `status` (`planning`, `retrieving`, `thinking`, `writing`), `trace` (each completed step), `citations` (as soon as hits are registered), `token` (live delta tokens from Ollama `qwen2.5:7b`), and `done`.
  - Exposed `POST /api/v1/rag/chat/stream` (`text/event-stream`, `X-Accel-Buffering: no`, `15s` keepalive comments).
- **Frontend Zero-Buffer Proxy & Streaming UX (`frontend/src/app/api/backend/api/v1/rag/chat/stream/route.ts`, `rag.api.ts`, `chat-store.ts`, `agent-trace-panel.tsx`, `chat-workspace.tsx`)**:
  - Added dedicated Next.js App Router streaming route handler piping `upstream.body` with zero buffering and full `AbortSignal` cancellation.
  - Added `ragApi.chatStream()` SSE parser, Zustand live streaming actions (`startAssistantStream`, `updateStreamStatus`, `appendStreamTrace`, `setStreamCitations`, `appendStreamToken`, `finalizeAssistantStream`, `abortAssistantStream`), auto-expanding live `AgentTracePanel` with real-time elapsed timer + spinning active step, pulsing caret (`▍`) during token stream, and partial-output preservation on Stop/`Esc`.
- **Verified Live**: End-to-end stream through `http://frontend:3000/api/backend/api/v1/rag/chat/stream` returned `200 text/event-stream` with **`5` live status events**, **`3` trace steps**, **`1` early citation event**, and **`252` progressive LLM tokens** before `done` (`0` proxy buffering, `0` TS/ESLint errors).
- **Server Deployment Runbook Created**: Created [SERVER_DEPLOYMENT_GUIDE.md](./SERVER_DEPLOYMENT_GUIDE.md) and refreshed `.env.example` with full Linux (Ubuntu/Debian/RHEL) + Windows/macOS/Cloud VM deployment steps, containerized vs host Linux Ollama overrides, SSE-safe Nginx (`proxy_buffering off`) & Caddy reverse proxy configs, UFW/firewalld hardening, Postgres dump/restore migration, and Day-2 backup/update ops.

### Iteration 8e — Groq First-Class Support, `/sync` Storage Blueprint & `/explorer` Visual Learning Guide (2026-12-21)
- **Groq API Support**: Added `GROQ_*` settings + `Settings.resolve_llm_target()` with automatic `gsk_` → `https://api.groq.com/openai/v1` routing, `gsk_` secret redaction in `app/core/logging.py`, Cloud API mode (`5/5` healthy, `0 local VRAM`) in `/hardware`, and verified live `openai/gpt-oss-120b` streaming (`1.84 s`, `336` tokens).
- **Visual Storage Blueprint (`/sync`)**: Removed raw terminal log console; added 4-step pipeline flow + side-by-side live PostgreSQL (`emails` Heap/TOAST/B-Tree, `email_attachments`, `documents`, `ingestion_checkpoints`) vs Vespa 8 (Tier 1 In-RAM `768d bfloat16` HNSW, Tier 2 Disk BM25 + WAL, Tier 3 Paged Cold Attributes) cards.
- **Visually Guided Search Lab (`/explorer`)**: Replaced dense controls with 3 focused tabs — **1. Visual Guide** (clickable 6-stage Query Lifecycle + 4 interactive Search Mode cards with 1-click live demos + Storage Map), **2. Live Compare Lab** (guided lessons + plain-English RRF overlap summary + 3-Mode Arena / Single Mode), and **3. 12-Case Eval**.

### Iteration 9 — UI Phase 4: Enterprise Connectors & Binary Upload Hub (`/connectors`) (2026-12-21)
- **Modules Built**: `frontend/src/services/domains/connectors.api.ts`, `frontend/src/hooks/use-connectors.ts`, `frontend/src/components/connectors/connectors-hub.tsx`, `frontend/src/app/connectors/page.tsx`, marked `/connectors` `ready: true` in `route-manifest.ts`, and added `/connectors` to `/` slash commands.
- **Capabilities**: 5 live enterprise connector cards (`Enron CSV`, `Outlook`, `Exchange`, `OneDrive`, `Laserfiche`) with Postgres↔Vespa sync bars & env-var checklists, multi-file drag-and-drop Binary Upload Studio (`.pdf`, `.docx`, `.xlsx`, `.txt`, `.csv`, `.md`, `.json`, `.eml`) with configurable `chunk_size` / `chunk_overlap` / `auto-sync` & live extraction receipts, Quick Document Push (`POST /api/v1/connectors/{source}/ingest`), and an Ingested Enterprise Documents browser (`GET/DELETE /api/v1/documents`) with preview & cascading Postgres+Vespa delete.
- **Verified Live**: `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), `/connectors` (`161 kB` First Load JS) HTTP `200`, live OneDrive ingest → Vespa 768d sync → `204` cascading delete verified through `:3000`.

### Iteration 10 — UI Phase 5 (`/monitor` Observability & Logs Console) + Live Single-Record Postgres/Vespa JSON Inspector (`v0.9.0`, 2026-12-21)
- **Live Single-Record Storage Structure (`GET /api/v1/sync/sample-record` + `record-json-inspector.tsx`)**: Displays 1 real stored record (`Email + Attachment`, `Enron Email`, or `Enterprise Doc` with **Next Sample** cycling) side-by-side as normalized PostgreSQL JSON (`public.emails` + `public.email_attachments` / `public.documents`) vs the exact flat Vespa `POST /document/v1/...` payload + derived `768d bfloat16` HNSW & BM25 annotations + field-by-field mapping pills.
- **UI Phase 5 (`/monitor` — `monitor-console.tsx`, `use-monitor.ts`)**: Live KPI strip (`uptime`, `total_requests`, `avg_latency`, `error_rate` + Postgres/Vespa health), per-route latency/status table, and secret-redacted structured log ring buffer with level pills, logger search, clickable `X-Request-ID` trace filtering, copy logs, and `3s`/`10s`/`Paused` polling. All 6 UI routes are now 100% live (`ready: true`).
- **Docs Taxonomy & Modular Remote DevOps Series (`docs/`)**: Organized all markdown docs out of repo root (leaving only `README.md`, `VERSIONS.md`, `VERSION`) into `docs/devops/`, `docs/architecture/`, and `docs/project/` with a `docs/README.md` hub, and authored 5 focused beginner-to-pro DevOps guides (`01` Linux Server, `02` WinSCP/`.ppk`/SCP/VS Code, `03` Shared-Server Safe Docker + `mem_limit`, `04` Server Git Workflow, `05` Safe Shared-Server Vespa Deployment & End-Product URL).

### Iteration 11 — Security Group (SG) Scoped Search: Phases 1–5 Complete & Verified (`2026-12-22`)
- **Design Plan & Lead Review Doc**: Authored [`docs/architecture/SECURITY_GROUP_SEARCH_PLAN.md`](../architecture/SECURITY_GROUP_SEARCH_PLAN.md) capturing all 11 architecture decisions, open lead trade-offs (Vespa denormalized `security_group_ids` + Partial Updates vs. query-time `SG -> Collection` Postgres resolution, dynamic email/document metadata indexing, cross-SG dedup, IdP group-overage claims), and the 80k+400k ingestion/backfill strategy.
- **Phase 1 — PostgreSQL Models, Pluggable Fail-Closed Auth & Security APIs**:
  - Added 7 new tables (`security_groups`, `collections`, `security_group_collections`, `email_collections` + `custom_metadata`, `document_collections` + `custom_metadata`, and POC-only `mock_users` / `mock_user_security_groups`) in `app/db/models.py` (zero destructive changes to existing 86k `emails` / `documents` tables).
  - Built pluggable fail-closed `app/core/security.py` (`AUTH_MODE=mock|oidc`, `get_security_context`, `narrow_security_context`, `validate_safe_acl_token`) enforcing `401` on missing user, `403` on unauthorized SG tamper, and `422` on empty SG selection.
  - Added `/api/v1/security/*` (`app/api/routes/security.py`, `app/schemas/security.py`): `GET /mock-users`, `GET /me`, `GET/POST /groups`, `PUT /groups/{id}/collections`, `GET/POST /collections`, `POST /collections/{id}/assign`, and POC-only `POST /poc/seed-and-backfill`.
- **Phase 2 — Vespa ACL Schema (`fast-search`) & Fast Partial-Update Sync**:
  - Upgraded `vespa/app/schemas/email.sd` and `doc.sd` with `security_group_ids: array<string>` (`attribute: fast-search`), `collection_ids: array<string>` (`attribute: fast-search`), and `metadata_json` summary on `email.sd`. Hot-swapped live via `vespa-init` (**Session 57**: `restart=[]`, `refeed=[]`, `reindex=[]`).
  - Upgraded `app/services/vespa.py` with `PUT /document/v1/...` **Partial Updates** (`assign` on `security_group_ids` & `collection_ids` — skips ONNX embedding!), Vespa 8 YQL `security_group_ids in (...)` pre-filtering (fail-closed `ValueError` on empty list), and ACL-populated `upsert_email` / `upsert_document` wired into `email_sync.py`, `sync_manager.py`, `vespa.py`, and `connectors/registry.py`.
- **POC-ONLY Seeding, Backfill & 400k+ Ingestion Strategies (Saved for Potential Production Reference)**:
  - **Note**: The demo personas (`priya`, `arjun`, `meera`, `gokul`), 5 SGs (`sg-executive`, `sg-finance`, `sg-legal`, `sg-operations`, `sg-engineering`), 8 M:N collections, and deterministic `mailbox` SHA-256 routing (`app/services/security_acls.py` + `scripts/seed_security_groups.py`) are **POC-only** — kept here because the underlying patterns are directly reusable in production:
    1. **Zero-Re-Embedding ACL Backfill Pattern**: Keyset-paginated Postgres `email_collections` anti-join backfill (`86,007` emails -> `88,743` M:N links in **`18.59 s`**) + batched concurrent Vespa `PUT` Partial Updates (`86,007/86,007` emails + `2/2` docs patched in **`268.65 s`**, `~320 docs/sec`, **`0` not_found**, **`0` errors** — >12× faster than full re-embedding).
    2. **Single-Transaction Collection Tagging During Bulk Ingestion**: Extended `app/services/enron.py` (`_flush_chunk`) + `scripts/ingest_enron.py` (`--collection-slugs` / `--auto-assign-collections`) + `POST /api/v1/emails/ingest/enron` so the remaining **400k+ Enron rows** get `email_collections` rows in the same DB transaction as `Email` + `EmailAttachment`, then sync embeddings + ACLs to Vespa in **1 single pass**.
    3. **User-Chosen Collections & Dynamic Metadata on Upload/Ingest**: Extended `POST /api/v1/connectors/{source}/upload` & `/ingest` to accept `collection_ids` + dynamic `custom_metadata` JSON and write Vespa ACLs immediately.
- **Verified Live (All Checks Passed, Local Only — Not Pushed to Git)**:
  - `GET /api/v1/security/me`: `401` (no header), `403` (Priya tampering `sg-engineering`), `422` (empty SG), `200` (Priya -> `47,464` distinct accessible emails across `sg-legal` + `sg-finance` with shared M:N dedup, `2` docs).
  - Live Vespa YQL `security_group_ids in (...)` on `86,007` emails: `sg-finance` (`5,669` hits, `0` leaks), `sg-finance + sg-legal` (`5,796` hits, `89.1 ms`, `0` leaks), `sg-engineering` (`443` hits, `0` leaks), `doc` procurement query (`1` hit in `sg-finance` vs `0` hits in `sg-operations`), empty `[]` list raises fail-closed `ValueError`.
- **Phase 3 — Full Backend Security Boundary Enforcement**:
  - Enforced fail-closed `SecurityContext` (`X-Mock-User-Id` + subset-validated `security_group_ids`) across `app/api/routes/rag.py` (`/chat`, `/chat/stream`, `/retrieve`), `vespa.py` (`/emails/search`, `/search`), `emails.py` (`/stats`, `GET /emails`, `GET /emails/{id}`), `documents.py`, `connectors.py` (validates target upload collections), `app/agent/tools.py` (`search_emails`, `search_documents`, `get_full_records`, `get_corpus_stats`), `app/agent/graph.py`, and `app/services/agentic_rag.py` (classic fallback + Postgres hydration never drop SGs).
- **Phase 4 — Frontend Persona Switcher, Multi-Select SG Dropdown & Explorer Alignment**:
  - Added `security.api.ts`, `security-store.ts` (sessionStorage-persisted persona + active SG subset), `use-security.ts`, user-isolated sessions in `chat-store.ts`, `X-Mock-User-Id` injection in `client-pool.ts`, and header forwarding in `/api/backend/api/v1/rag/chat/stream/route.ts`.
  - Built `MockUserSwitcher` in global `AppShell` header (switching user isolates chat history, closes Evidence Drawer, resets SG filter to new user's authorized groups) and `SecurityGroupSelector` in both `ChatWorkspace` and `SearchExplorer` (multi-select with `"All my groups"`, per-SG collection & email/doc counts, fail-closed disabled composer at 0 SGs, plus target-collection picker on file upload in `ChatComposer`).
- **Phase 5 — End-to-End Security Verification Passed (Local Containers, Zero Git Push)**:
  - `tsc --noEmit` (`0` errors), `next lint` (`0` warnings), Next.js Docker build (`10/10` routes, HTTP `200` on `/`, `/explorer`, `/connectors`, `/sync`).
  - Fail-closed negative checks: unauthenticated `401` on API & Next.js SSE proxy; SG tamper (`arjun` requesting `sg-legal`) `403` on SSE proxy & Explorer; empty `security_group_ids: []` `422` on SSE proxy; Evidence Drawer (`GET /api/v1/emails/{legal_id}`) `403` for `arjun` vs `200` for `priya`.
  - Scoped metrics & live streaming: `arjun` (`28,162` emails, `0` docs) < `priya` (`47,464` emails, `2` docs) < `gokul` (`86,007` emails); live Next.js SSE stream (`priya`, `sg-finance`) delivered `488` events, `3` citations, `provider=groq`, and `agent_trace` strictly recording `security_groups=['sg-finance']`.

---

## 6. Quick Runtime Reference (Temp Memory)

- **Ingest Next Incremental Batch + Sync to Vespa (API)**:
  - `POST http://localhost:8000/api/v1/emails/ingest/enron?limit=2000&chunk_size=250&sync_to_vespa=true`
- **Ingest Next Batch via CLI (inside container)**:
  - `docker compose exec api python scripts/ingest_enron.py --limit 5000 --chunk-size 500 --sync`
- **Sync Any Unsynced Postgres Emails to Vespa**:
  - `POST http://localhost:8000/api/v1/vespa/emails/sync?limit=2000&concurrency=16`
- **Search Emails in Vespa (BM25 / Recency / Attachment Filter)**:
  - `GET http://localhost:8000/api/v1/vespa/emails/search?q=Warranty+Deed&has_attachments=true&ranking=bm25`
- **Check Postgres Stats & Checkpoint**:
  - `GET http://localhost:8000/api/v1/emails/stats` | `GET http://localhost:8000/api/v1/emails/checkpoint`
- **Re-stage CSV if Volume Was Wiped (`down -v`)**:
  - `docker cp "enron email dataset\emails.csv" vespa-poc-api:/data/enron/emails.csv`
- **POC Security Group Seed & Fast Vespa Partial-Update Backfill (Zero Re-Embedding)**:
  - `docker compose exec api python scripts/seed_security_groups.py --sync-vespa-acls --concurrency 24`
- **Ingest Next 400k+ Enron Batch with Explicit or Auto Collection Routing + Single-Pass Vespa Sync**:
  - `docker compose exec api python scripts/ingest_enron.py --limit 50000 --chunk-size 1000 --sync --sync-batch-size 1000` (uses POC deterministic mailbox routing; pass `--collection-slugs col-enron-trading` for explicit target collection)

---

## 7. Lessons Learned & Next Iteration Handoff

1. **Windows File Locks & Large Bind Mounts**: If another Windows process holds a byte-range lock on a large CSV, both WSL2 bind mounts (`Errno 5 EIO`) and `docker cp` fail. Using a native Linux Docker volume (`enron_data`) avoids WSL2 9p I/O overhead and makes repeated streaming fast.
2. **Sanitize Control Characters Before Feeding Vespa**: 2001 corporate emails contain stray control bytes; stripping `\x00` (for Postgres) and illegal XML control chars (for Vespa) yielded 3,000/3,000 zero-error ingestion & sync.
3. **Connection Pooling Matters**: Moving `httpx.AsyncClient` to FastAPI `lifespan` dropped Vespa search latency to ~`19.6 ms` and sped up batch sync to ~`186 emails/sec`.
4. **Phase 5 Ready Checklist (Deduplicated RAG, Connectors & Agentic AI)**:
   - Deduplicate email hits by `message_id` (Vespa `grouping` or `collapsefield`) inside `/api/v1/rag/retrieve`.
   - Evaluate `bfloat16` / `int8` embedding quantization in `email.sd` if scaling beyond 50k–100k embedded emails.
   - Add binary attachment text extraction (`pypdf`, `python-docx`, `openpyxl`) and long-body chunking.
   - Build connector adapters for **Outlook / Exchange**, **OneDrive**, and **Laserfiche**, plus Agentic AI RAG endpoint (`/api/v1/rag/chat`) with tool-calling filters and grounded `[C1]` citations.
