# Ports, Network Topology & API Endpoints Reference (`vespa-poc`)

> **Document Purpose**: Complete network port map, service topology, and API endpoint specification for `vespa-poc`. Updated continuously alongside [`PROJECT_MEMORY.md`](./PROJECT_MEMORY.md) and [`COMMAND_LOG.md`](./COMMAND_LOG.md).

---

## 1. Docker Network & Port Allocation Map

All project containers run on the isolated Docker bridge network **`vespa-poc_vespa_poc_net`**.

```mermaid
flowchart LR
    User["Host / Browser / Client"] -->|":3000 (HTTP)"| UI["frontend (Next.js 15 :3000)"]
    UI -->|":8000 (REST / CORS)"| API["vespa-poc-api (FastAPI :8000)"]
    User -->|":8000 (HTTP)"| API
    User -->|":5433 (TCP)"| DB["vespa-poc-db (PostgreSQL :5432)"]
    User -->|":8080 (HTTP)"| VespaQ["vespa-poc-vespa (Query/Doc :8080)"]
    User -->|":19071 (HTTP)"| VespaC["vespa-poc-vespa (Config :19071)"]

    API -->|"db:5432 (asyncpg)"| DB
    API -->|"vespa:8080 (httpx pool)"| VespaQ
    API -->|"vespa:19071 (health)"| VespaC
    Init["vespa-poc-vespa-init (one-shot)"] -->|"vespa:19071 (deploy zip)"| VespaC
    Init -->|"vespa:8080 (wait up)"| VespaQ
```

### Active Project Ports

| Host Port | Container Port | Service / Container | Protocol | Env Var Override | Purpose & Why It Exists |
| :---: | :---: | :--- | :---: | :--- | :--- |
| **`3000`** | `3000` | `frontend` (`vespa-poc-frontend`, Next.js 15 standalone Docker) | HTTP / HTML + JSON | `FRONTEND_HOST_PORT` | **Next.js 15 Gemini-style Frontend UI** running in Docker (`node:22-alpine`, non-root `nextjs`). Exposes `GET /api/health` (`Cache-Control: no-store`) and connects to FastAPI at `http://localhost:8000`. |
| **`8000`** | `8000` | `api` (`vespa-poc-api`) | HTTP / JSON | `API_HOST_PORT` | Primary **FastAPI backend** serving REST APIs, Swagger OpenAPI UI (`/docs`), PostgreSQL CRUD, incremental Enron ingestion, Vespa sync, and search endpoints. |
| **`5433`** | `5432` | `db` (`vespa-poc-db`) | PostgreSQL Wire (TCP) | `POSTGRES_HOST_PORT` | **PostgreSQL 16** relational source-of-truth database (`vespa_poc`). Mapped to host `5433` to avoid colliding with an existing host container on `5432`. Inside Docker, FastAPI connects via `db:5432`. |
| **`8080`** | `8080` | `vespa` (`vespa-poc-vespa`) | HTTP / JSON | `VESPA_HTTP_PORT` | **Vespa Data Plane (Query & Document Container)**. Handles document feeding/updates/deletes (`/document/v1/...`), YQL/BM25/hybrid search (`/search/`), and container health (`/state/v1/health`). Opens only *after* an application package is deployed. |
| **`19071`** | `19071` | `vespa` (`vespa-poc-vespa`) | HTTP / JSON + ZIP | `VESPA_CONFIG_PORT` | **Vespa Control Plane (Config Server)**. Boots first on container start; receives zipped application packages (`services.xml` + `schemas/*.sd`) at `/application/v2/.../prepareandactivate` and exposes config health. |

### Reserved / Occupied External Host Ports (Avoided)

| Host Port | Owner (External Container) | Why Documented |
| :---: | :--- | :--- |
| `5432` | `email-chat-poc-db-1` (`pgvector/pgvector:pg16`) | Already bound on host — reason `vespa-poc-db` uses host port `5433`. |
| `6379` | `email-chat-poc-redis-1` (`redis:7`) | Already bound on host — avoid binding future caching/queue services to `6379`. |

---

## 2. FastAPI Backend Endpoints (`http://localhost:8000`)

Interactive OpenAPI documentation is available at **`http://localhost:8000/docs`** (Swagger UI) and **`http://localhost:8000/redoc`**.

### 2.1 Root & Health Endpoints

| Method | Path | Purpose | Key Query / Path Params | Response Highlights |
| :---: | :--- | :--- | :--- | :--- |
| `GET` | `/` | Service discovery entrypoint listing links to docs, health, and stats. | — | `service`, `docs`, `health`, `db_health`, `vespa_health`, `emails_stats` |
| `GET` | `/docs` | Interactive Swagger UI for testing every endpoint from a browser. | — | HTML Swagger UI (`200 OK`) |
| `GET` | `/health` | FastAPI process liveness probe (also used by Docker container healthcheck). | — | `status: "ok"`, `app_name`, `environment`, `vespa_url_configured` |
| `GET` | `/health/db` | Verifies live async connection to PostgreSQL via `SELECT current_database(), version()`. | — | `status`, `database`, `postgres_version`, `latency_ms` (`503` on failure) |
| `GET` | `/health/vespa` | Verifies both Vespa Control Plane (`:19071`) and Data Plane (`:8080`) health from inside Docker. | — | `status`, `config_server_status`, `query_container_status`, `latency_ms` (`503` if degraded) |
| `GET` | `/api/v1/monitor/metrics` | Live backend observability snapshot: uptime, request counts, status buckets, error rate, per-route avg/max latency, and live Postgres/Vespa status. | `include_dependencies` (`bool`, default `true`) | `http_metrics`, `dependencies` (`postgres`, `vespa`, `vespa_latency_ms`) |
| `GET` | `/api/v1/monitor/logs` | Query recent structured logs from the in-memory ring buffer (`maxlen=500`, secrets auto-redacted). | `level`, `logger_contains`, `request_id`, `limit` (`1–500`) | `count`, `filters`, `entries` (`timestamp`, `level`, `logger`, `request_id`, `message`) |
| `GET` | `/api/v1/monitor/hardware` | Live 3-level nested hardware & resource telemetry across Docker VM, Vespa 8 (11 daemons + schemas + JVM pools), Ollama GPU VRAM/RAM offload, PostgreSQL (tables + Heap/TOAST + 19 indexes), FastAPI ONNX + volumes, and Next.js V8 heap. | — | `host_vm`, `summary`, `services` (`vespa`, `ollama`, `postgres`, `api`, `frontend`), `capacity_projections` |

### 2.2 Generic Documents Endpoints (PostgreSQL Source of Truth)

Designed for non-email enterprise documents (manual notes, future **OneDrive** & **Laserfiche** connectors).

| Method | Path | Purpose | Key Params / Body | Notes |
| :---: | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/documents` | Create a document in PostgreSQL (`documents` table). | JSON: `title`, `content`, `source`, `doc_metadata` | Generates UUID PK; sets `vespa_synced = false`. Returns `201 Created`. |
| `GET` | `/api/v1/documents` | List documents from PostgreSQL with pagination and optional `source` filter. | `source`, `limit` (`1–100`), `offset` | Returns `total`, `limit`, `offset`, `items`. |
| `GET` | `/api/v1/documents/{document_id}` | Fetch a single document by UUID. | Path: `document_id` (UUID) | Returns `404` if missing. |
| `PATCH` | `/api/v1/documents/{document_id}` | Partially update document fields in PostgreSQL. | Path: `document_id`; JSON partial fields | Automatically resets `vespa_synced = false` so dirty docs get re-synced. |
| `DELETE` | `/api/v1/documents/{document_id}` | Delete document from PostgreSQL (and cascade-delete from Vespa if synced). | Path: `document_id` | Returns `204 No Content`. |

### 2.3 Email & Incremental Ingestion Endpoints (PostgreSQL)

Designed for the Enron POC dataset and future **Outlook** / **Exchange** connectors.

| Method | Path | Purpose | Key Params | Notes |
| :---: | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/emails/ingest/enron` | Stream and ingest the next incremental batch from `/data/enron/emails.csv` into `emails` + `email_attachments`. | `limit` (`1–50000`, default `1500`), `chunk_size` (`50–2000`, default `250`), `reset` (`bool`), `sync_to_vespa` (`bool`) | Resumes from `ingestion_checkpoints.last_row_index`; idempotent via `ON CONFLICT (source_file) DO NOTHING`; extracts MIME payloads & Enron inline attachment refs. |
| `GET` | `/api/v1/emails/checkpoint` | Inspect the incremental ingestion cursor for a pipeline. | `pipeline_name` (default `"enron_csv"`) | Returns `last_row_index`, `total_ingested`, `total_attachments`, `total_skipped`, `status`, `last_error`. |
| `GET` | `/api/v1/emails/stats` | High-level dataset, attachment, and Postgres-to-Vespa sync telemetry. | — | Returns `total_emails`, `vespa_synced`, `vespa_unsynced`, `emails_with_attachments`, `total_attachments`, date range, `top_senders`, and `checkpoint`. |
| `GET` | `/api/v1/emails` | Query/filter emails directly in PostgreSQL (useful for inspecting raw records or comparing against Vespa). | `sender`, `mailbox`, `folder`, `has_attachments`, `vespa_synced`, `q` (SQL `ILIKE`), `limit`, `offset` | Ordered by `sent_at DESC`. |
| `GET` | `/api/v1/emails/{email_id}` | Retrieve full email headers, body, and all child `email_attachments` rows. | Path: `email_id` (UUID) | Eager-loads `attachments` array (`filename`, `content_type`, `attachment_kind`, `extracted_text`). |

### 2.4 Vespa Sync & Search Endpoints (via FastAPI)

| Method | Path | Purpose | Key Params | Notes |
| :---: | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/vespa/info` | Live Vespa indexed email/doc counts plus active vector quantization (`bfloat16`, `384-dim`), distance metric, and `paged` cold attributes list. | — | Powers the `/explorer` Vespa telemetry cards. |
| `POST` | `/api/v1/vespa/sync` | Sync unsynced generic `documents` from PostgreSQL into Vespa `doc` schema. | `force_all` (`bool`, default `false`) | Marks synced rows `vespa_synced = true`. |
| `POST` | `/api/v1/vespa/sync/{document_id}` | Sync a single PostgreSQL `Document` into Vespa `doc` schema. | Path: `document_id` (UUID) | Useful right after a single-doc edit. |
| `GET` | `/api/v1/vespa/search` | Search Vespa `doc` schema with Hybrid (RRF), Semantic (HNSW), or BM25 ranking. | `q` (required), `source`, `limit`, `ranking` (`hybrid` \| `semantic` \| `bm25` \| `default`, default `hybrid`) | Automatically embeds `@query` via Vespa `bge_small` for `hybrid`/`semantic`. |
| `POST` | `/api/v1/vespa/emails/sync` | Incrementally sync unsynced PostgreSQL `emails` (+ attachments) into Vespa `email` schema with 384-dim BGE embeddings. | `limit` (`1–20000`, default `1000`), `concurrency` (`1–64`, default `8`), `force_all` (`bool`) | Uses pooled `httpx.AsyncClient`; updates `vespa_synced = true` and `vespa_synced_at` in Postgres; returns `remaining_unsynced` and `duration_ms`. |
| `GET` | `/api/v1/vespa/emails/search` | Search Vespa `email` schema across `subject`, `body`, `attachment_names`, `attachment_text`, and 768-dim `bfloat16` `embedding`. | `q` (optional if filters set), `sender`, `recipient`, `mailbox`, `folder`, `has_attachments`, `date_from`, `date_to`, `limit`, `ranking` (`hybrid` \| `semantic` \| `bm25` \| `recency_bm25` \| `default`), `deduplicate` | Combines explicit `fastembed` 768-dim `bge-base-en-v1.5` HNSW + weighted BM25 via Vespa `global-phase` RRF + structured regex/epoch filters (`timeout: 5s`). |

### 2.4b Managed Sync Control Endpoints (`SyncManager`)

| Method | Path | Purpose | Key Params / Body | Notes |
| :---: | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/sync/status` | Live Postgres ↔ Vespa parity, active job progress, throughput, ETA, model stack, and recent batch logs. | — | Polled every `2.5s` by `/sync` while a job is running. |
| `POST` | `/api/v1/sync/start` | Start a managed background chunked sync job (priority-syncs docs + Outlook/Exchange first). | `batch_size`, `concurrency` (default `4`), `force_full_reindex`, `include_documents` | Singleton-locked so duplicate jobs cannot collide. |
| `POST` | `/api/v1/sync/stop` | Gracefully pause active background sync after the current batch commits. | — | Zero lost progress. |
| `POST` | `/api/v1/sync/batch` | Run one synchronous test batch of unsynced emails and return throughput. | `limit`, `concurrency` | Blocked with `409` if a background job is already running. |
| `POST` | `/api/v1/sync/ingest-enron` | Ingest the next incremental Enron CSV batch into Postgres and optionally start Vespa sync. | `limit`, `chunk_size`, `auto_sync` | Resumes from `ingestion_checkpoints`. |

### 2.5 Enterprise Connectors Endpoints (Phase 5)

Unified ingestion & binary file upload endpoints for **OneDrive, Outlook, Exchange, and Laserfiche** (with live status & Postgres/Vespa sync counts).

| Method | Path | Purpose | Key Params / Body | Notes |
| :---: | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/connectors` | List all enterprise connectors (`enron_csv`, `outlook`, `exchange`, `onedrive`, `laserfiche`), required env vars, and live Postgres/Vespa counts. | — | Shows `configured: true/false`, `postgres_count`, `vespa_synced_count`. |
| `POST` | `/api/v1/connectors/{source_system}/ingest` | Ingest normalized JSON batches of `documents` or `emails` (+ attachments) from an enterprise connector. | Path: `onedrive` \| `outlook` \| `exchange` \| `laserfiche`; JSON: `documents`, `emails`, `chunk_long_documents`, `sync_to_vespa` | Idempotent for emails via `ON CONFLICT (source_file) DO NOTHING`; optionally chunks long docs & syncs immediately to Vespa. |
| `POST` | `/api/v1/connectors/{source_system}/upload` | Upload a real binary file (`.pdf`, `.docx`, `.xlsx`, `.txt`, `.md`, `.csv`, `.eml`) directly into Postgres + Vespa. | Multipart form: `file`, optional `title`, `chunk_size` (`1200`), `chunk_overlap` (`200`), `sync_to_vespa` (`true`) | Auto-extracts text via `pypdf` / `python-docx` / `openpyxl` / RFC-2822 MIME parser, chunks long docs, stores SHA-256 metadata, and embeds into Vespa HNSW. |

### 2.6 Unified Agentic AI RAG Endpoints (Phases 4–5)

Designed for the frontend **Agentic AI RAG** UI (CORS enabled for `localhost:3000` & `localhost:5173`).

| Method | Path | Purpose | Key JSON Request Fields | Response Highlights |
| :---: | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/rag/retrieve` | Parallel, deduplicated cross-schema retrieval across Vespa `email` and `doc` indexes with citation IDs (`C1`, `C2`, ...). | `query`, `mode` (`hybrid` \| `semantic` \| `bm25`), `sources` (`["email", "doc"]`), `top_k` (`1–50`), `sender`, `mailbox`, `folder`, `has_attachments`, `doc_source`, `max_snippet_chars` | Collapses duplicate email folder copies (`duplicate_folders` metadata) and returns ranked `contexts` with `citation_id`, `source_type`, `source_system`, `document_id`, `title`, `content_snippet`, `attachment_names`, `score`. |
| `POST` | `/api/v1/rag/chat` | LangGraph stateful tool-calling Agentic RAG endpoint: conversational direct replies (`0` Vespa calls) or cyclic tool loop (`search_emails`, `search_documents`, `get_full_records`, `get_corpus_stats`) using explicit `fastembed` 768-dim `BAAI/bge-base-en-v1.5` query vectors, Vespa HNSW+BM25+RRF, and `BAAI/bge-reranker-base` Cross-Encoder reranking. | `question`, `mode`, optional `sources`, `top_k`, `sender`, `recipient`, `mailbox`, `folder`, `has_attachments`, `date_from`, `date_to`, `doc_source`, `history`, `previous_citations` | Returns `answer`, `provider_used` (`ollama` \| `openai` \| `gemini` \| `extractive_fallback`), `model_used`, `citations`, `agent_trace`, and `total_latency_ms`. |
| `POST` | `/api/v1/rag/eval` | Runs the 12-case Golden Search Evaluation Suite across `bm25`, `semantic`, and `hybrid` (+ optional `BAAI/bge-reranker-base`). | Query: `use_reranker` (`bool`, default `true`) | Returns `Recall@5`, `MRR`, `avg/p95` latency, and per-case pass/fail rows; powers `/explorer` 1-click eval scorecard. |

---

## 3. Direct Vespa Engine Endpoints (`:8080` & `:19071`)

Useful for direct debugging, verification, and parity checks bypassing FastAPI.

### 3.1 Vespa Data Plane (`http://localhost:8080` — Internal `http://vespa:8080`)

| Method | Path | Purpose |
| :---: | :--- | :--- |
| `GET` | `/state/v1/health` | Container/search data-plane health (`status.code == "up"`). Polled by `vespa-init` and `/health/vespa`. |
| `GET` / `POST` | `/search/` | Native Vespa Query API accepting YQL (`yql`), `query`, `hits`, `ranking.profile`, and vector inputs (`input.query(...)`). |
| `POST` | `/document/v1/poc/doc/docid/{uuid}` | Upsert a generic document into the `doc` schema (namespace `poc`). |
| `GET` / `DELETE` | `/document/v1/poc/doc/docid/{uuid}` | Fetch or delete a generic document by UUID from the `doc` schema. |
| `POST` | `/document/v1/poc/email/docid/{uuid}` | Upsert an email (+ attachment names/text) into the `email` schema (namespace `poc`). |
| `GET` / `DELETE` | `/document/v1/poc/email/docid/{uuid}` | Fetch or delete an email by UUID from the `email` schema. |

### 3.2 Vespa Control Plane (`http://localhost:19071` — Internal `http://vespa:19071`)

| Method | Path | Purpose |
| :---: | :--- | :--- |
| `GET` | `/state/v1/health` | Config server liveness/readiness (`status.code == "up"`). Used by the `vespa` container Docker healthcheck. |
| `POST` | `/application/v2/tenant/default/prepareandactivate` | Deploys a zipped Vespa application package (`Content-Type: application/zip` containing `services.xml` and `schemas/*.sd`). Called automatically by `vespa/deploy.py`. |
| `GET` | `/application/v2/tenant/default/application/default/environment/prod/region/default/instance/default` | Inspects the currently active Vespa deployment generation and service URLs. |

---

## 4. PostgreSQL Direct Connection (`localhost:5433` -> `db:5432`)

- **Host Connection String (for local tools / psql / DBeaver / pgAdmin)**:
  `postgresql://vespa_user:vespa_password@localhost:5433/vespa_poc`
- **Container-Internal Async Connection String (used by FastAPI)**:
  `postgresql+asyncpg://vespa_user:vespa_password@db:5432/vespa_poc`
- **Tables**:
  - `public.documents` — Generic documents (`id`, `title`, `content`, `source`, `doc_metadata`, `vespa_synced`, timestamps)
  - `public.emails` — Normalized emails (`id`, `source_system`, `source_file`, `message_id`, `mailbox`, `folder`, `sender`, `recipients_*`, `subject`, `body`, `sent_at`, `has_attachments`, `attachment_count`, `headers_metadata`, `vespa_synced`, `vespa_synced_at`, timestamps)
  - `public.email_attachments` — Attachment payloads & inline references (`id`, `email_id`, `filename`, `content_type`, `attachment_kind`, `size_bytes`, `sha256`, `extracted_text`, `metadata_json`)
  - `public.ingestion_checkpoints` — Resumable connector/CSV cursors (`pipeline_name`, `source_path`, `last_row_index`, `total_ingested`, `total_attachments`, `total_skipped`, `status`, `last_error`, `updated_at`)

---

## 5. Next.js Frontend Routes & API (`http://localhost:3000`)

| Type | Path | Purpose | Status |
| :---: | :--- | :--- | :--- |
| Page | `/` | Gemini-inspired Agentic RAG Chat (locked sidebar, Recent Chats, Hybrid/Semantic/BM25 composer, inline quick-upload, collapsible Agent Trace, clickable `[C#]` citations & Postgres Evidence Drawer). | Live (UI Phase 2) |
| Page | `/explorer` | Visual Hybrid Search Explorer with **3-Mode Benchmark Arena** (`BM25` vs `Semantic HNSW bfloat16` vs `Hybrid RRF`), **Single Inspector** (`sender`/`recipient`/`date_from`/`date_to`/`attachments`), **1-Click 12-Case Eval**, and Evidence Drawer. | Live (UI Phase 3) |
| Page | `/sync` | Dedicated **Sync Manager** controlling PostgreSQL → Vespa batch sync, Pause/Start/Full Re-Index, Enron batch ingestion, Postgres↔Vespa parity, active AI models, and live batch logs. | Live (UI Phase 3b) |
| Page | `/hardware` | Dedicated **Hardware & Resource Usage** monitor with live 3-level nested drill-down across Vespa daemons/schemas/JVM, Ollama GPU VRAM/disk, PostgreSQL tables/indexes, FastAPI ONNX/volumes, Next.js V8 heap, and scale projections. | Live (UI Phase 3c) |
| Page | `/connectors` | Enterprise Connectors & Binary Upload Hub (`OneDrive`, `Outlook`, `Exchange`, `Laserfiche`, `Enron`): live Postgres↔Vespa connector cards, multi-file drag-and-drop uploader with chunk tuning & receipts, quick document push, and ingested documents browser with cascading delete. | Live (UI Phase 4) |
| Page | `/monitor` | Backend Observability KPIs (`uptime`, `total_requests`, `avg_latency`, `error_rate`, Postgres/Vespa health), per-route latency/status table, and live secret-redacted filterable log console (`level`, `logger_contains`, clickable `X-Request-ID`). | Live (UI Phase 5) |
| API | `GET /api/health` | Frontend health & Node.js runtime telemetry probe (`status`, `runtime.memory` RSS/V8 heap, `runtime.cpu`, `uptimeSeconds`, `Cache-Control: no-store`). | Live |
| Stream Proxy | `POST /api/backend/api/v1/rag/chat/stream` | Zero-buffer Next.js App Router SSE proxy piping FastAPI `/api/v1/rag/chat/stream` (`status`, `trace`, `citations`, `token`, `done`) with live `AbortSignal` cancellation. | Live |
| Proxy | `ALL /api/backend/*` | Server-side Next.js rewrite proxying browser traffic to `http://api:8000/*` (`120s` timeout, same-origin CSP `connect-src 'self'`). Enables single-port (`:3000`) sharing via LAN IP or Cloudflare Tunnel. | Live |

---

*Updated through Phase 6 (LangGraph tool-calling agent + explicit `fastembed` 384-dim vectors + Cross-Encoder reranking + Ollama `qwen2.5:3b`) & UI Phase 2 (Locked Gemini Chat UI).*
