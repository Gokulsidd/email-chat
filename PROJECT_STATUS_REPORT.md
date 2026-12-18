# Project Status, Tech Stack & Architecture Report (`vespa-poc`)

> **Date**: 2026-12-18  
> **Project**: Enterprise Multi-Source Hybrid Search & Agentic AI RAG POC (PostgreSQL + Vespa 8 + LangGraph + Ollama + Next.js 15)  
> **Current Status**: **Core POC Complete & Live in Docker** (Backend Phases 1–6 + UI Phases 1–2 verified; `23,007` emails + `2,169` attachments + `2` enterprise docs indexed & 100% synced).
>
> **Companion Reports**: [`ARCHITECTURE_AND_INFRA_REPORT.md`](./ARCHITECTURE_AND_INFRA_REPORT.md) | [`HOW_SEARCH_WORKS.md`](./HOW_SEARCH_WORKS.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) | [`COMMAND_LOG.md`](./COMMAND_LOG.md)

---

## 1. Executive Tech Stack Overview

| Layer | Technology | Version (Live) | Role in This System |
| :--- | :--- | :--- | :--- |
| **Backend API** | Python + FastAPI + Uvicorn | Python `3.12`, FastAPI `0.168.2` | Async REST orchestration, enterprise connectors, ingestion, search gateway, observability |
| **Agentic Orchestration** | LangGraph + LangChain | LangGraph `0.6.11`, `langchain-ollama 0.3.10` | Stateful cyclic tool-calling agent (`agent <-> tools -> finalize`), conversational routing |
| **Query Embedding & Reranking** | FastEmbed (ONNX Runtime) | `fastembed 0.10.0`, `onnxruntime 1.32.0` | Explicit 384-dim `BAAI/bge-small-en-v1.5` query vectors + `Xenova/ms-marco-MiniLM-L-6-v2` Cross-Encoder reranking |
| **Search & Vector Engine** | Vespa Engine | `8.804.15` | Hybrid search: BM25 inverted index + 384-dim HNSW vector graph + Global-Phase Reciprocal Rank Fusion (RRF) + ONNX ingest embedder |
| **Primary Database** | PostgreSQL | `16-alpine` | ACID source of truth for emails, attachments, documents, and resumable ingestion checkpoints |
| **Local LLM Inference** | Ollama (`qwen2.5:3b`) | Ollama `0.40.22` | 100% GPU-accelerated tool-calling & grounded synthesis on host NVIDIA RTX 4050 (also supports OpenAI & Gemini AI Studio / Vertex AI Express) |
| **Frontend UI** | Next.js + React + TypeScript | Next.js `15.5.31`, React `19.1`, TS `5.8` | Locked-viewport Gemini-inspired Agentic Chat UI with clickable citations & Postgres evidence drawer |
| **Styling & UI Primitives** | Tailwind CSS v4 + Radix UI | Tailwind `4.1.7`, Radix Primitives | Tokenized dark/light themes, accessible modals/sheets/collapsibles/tooltips |
| **Containerization** | Docker Compose | Multi-container bridge network | Reproducible 4-service + 1-init-job stack with persistent named volumes |

---

## 2. Complete Package Inventory ("What & For What")

### 2.1 Backend Python Packages (`requirements.txt`)

| Package | Installed Version | For What (Exact Purpose in Codebase) |
| :--- | :---: | :--- |
| `fastapi` | `0.168.2` | Async HTTP framework powering all REST routes (`/health`, `/api/v1/emails`, `/documents`, `/connectors`, `/vespa`, `/rag`, `/monitor`) and OpenAPI Swagger docs. |
| `uvicorn[standard]` | `0.58.0` | High-performance ASGI server running FastAPI inside `vespa-poc-api`. |
| `SQLAlchemy[asyncio]` | `2.1.10` | Async ORM defining `Document`, `Email`, `EmailAttachment`, and `IngestionCheckpoint` models, eager-loading attachments (`selectinload`), and idempotent upserts. |
| `asyncpg` | `0.32.0` | High-speed native async PostgreSQL driver used by SQLAlchemy (`postgresql+asyncpg://`). |
| `pydantic` | `2.14.4` | Strict request/response validation, citation schemas, and defensive LangGraph tool argument sanitization (`ConfigDict(extra="ignore")` + validators). |
| `pydantic-settings` | `2.16.4` | Typed `.env` configuration loader (`app/core/config.py`) managing DB, Vespa, LLM provider, embedder, and reranker flags. |
| `httpx` | `0.29.0` | Persistent connection-pooled async HTTP client talking to Vespa (`/search/`, `/document/v1/...`), Ollama, Gemini, and OpenAI endpoints. |
| `langgraph` | `0.6.11` | Explicit stateful agent graph (`StateGraph`) running cyclic `agent <-> tools` self-correction loops with bounded iteration caps. |
| `langchain-core` | `0.3.86` | Core message types (`SystemMessage`, `HumanMessage`, `AIMessage`, `ToolMessage`) and `@tool` schema wrappers. |
| `langchain-ollama` | `0.3.10` | Native `ChatOllama` adapter binding our 4 typed RAG tools to local `qwen2.5:3b` (`num_ctx=8192`, `temperature=0.2`). |
| `langchain-openai` | `0.3.35` | Drop-in `ChatOpenAI` adapter enabling the exact same LangGraph agent on OpenAI / OpenRouter / Groq / vLLM. |
| `fastembed` | `0.10.0` | Lightweight ONNX engine (no 2.5 GB PyTorch) running `BAAI/bge-small-en-v1.5` (explicit 384-dim query vectors) and `Xenova/ms-marco-MiniLM-L-6-v2` (Cross-Encoder reranker). |
| `onnxruntime` | `1.32.0` | Fast CPU ONNX inference backend powering `fastembed` embeddings (~17 ms) and reranking (~160 ms). |
| `cachetools` | `5.5.2` | In-memory `TTLCache(maxsize=512, ttl=3600)` caching computed 384-dim query vectors for sub-millisecond (`0.07 ms`) repeat lookups. |
| `tenacity` | `9.2.1` | Structured retry/backoff library for resilient external service calls. |
| `pypdf` | `5.9.0` | Extracts text & page metadata from uploaded `.pdf` files and PDF email attachments. |
| `python-docx` | `1.2.0` | Extracts paragraphs & tables from `.docx` Word documents (OneDrive/Laserfiche uploads & attachments). |
| `openpyxl` | `3.1.5` | Extracts sheet names & cell text from `.xlsx` Excel workbooks. |
| `python-multipart` | `0.0.36` | Required by FastAPI to parse `multipart/form-data` binary file uploads (`POST /api/v1/connectors/{source}/upload`). |

### 2.2 Frontend npm Packages (`frontend/package.json`)

| Package | Version | For What (Exact Purpose in UI) |
| :--- | :---: | :--- |
| `next` | `15.5.31` | App Router framework, standalone Docker server output, security headers/CSP (`next.config.mjs`), and `/api/health` route. |
| `react` / `react-dom` | `19.1.0` | Component rendering runtime with Suspense/hydration discipline. |
| `typescript` | `5.8.3` | Strict compile-time type safety (`tsc --noEmit` gate). |
| `tailwindcss` + `@tailwindcss/postcss` | `4.1.7` | Tailwind CSS v4 design token engine (`@theme inline` in `globals.css`) supporting instant dark/light theme switching. |
| `@tanstack/react-query` | `5.76.0` | Server-state fetching, polling, caching, and mutations (`useRagChat`, live corpus stats, email detail hydration for the Evidence Drawer). |
| `zustand` | `5.0.5` | Lightweight client-only UI & conversation state (`ui-store.ts` for sidebar/theme/drawer, `chat-store.ts` for multi-thread local chat history). |
| `axios` | `1.9.0` | Pooled HTTP client (`services/http/client-pool.ts`) with `X-Request-ID` tracing, error normalization, and timeout handling. |
| `@radix-ui/react-dialog` | `1.3.5` | Accessible slide-over **Evidence Drawer** (`Sheet`) displaying full PostgreSQL email bodies, headers, and attachment text. |
| `@radix-ui/react-collapsible` | `1.2.5` | Accessible step-by-step progress disclosure (`AgentTracePanel`). |
| `@radix-ui/react-tooltip` | `1.5.0` | Accessible hover tooltips on collapsed sidebar rail & toolbar icons. |
| `class-variance-authority` | `0.7.1` | Type-safe variant styling for shared UI primitives (`Button`, `Badge`). |
| `clsx` + `tailwind-merge` | `2.1` / `3.3` | Deterministic Tailwind class composition (`cn()` helper). |
| `react-markdown` + `remark-gfm` | `10.1` / `4.0` | Safe Markdown rendering of LLM answers with GitHub-flavored tables/lists and clickable inline `[C1]` citation pill injection. |
| `lucide-react` | `0.511.0` | Crisp icon set across sidebar, composer, source cards, and progress checklist. |

---

## 3. Backend Architecture

### 3.1 Modular Folder Structure

```text
vespa-poc/
├── app/
│   ├── main.py                  # FastAPI lifespan (DB init, Vespa HTTP pool, background ONNX warm-up), CORS & middleware
│   ├── core/
│   │   ├── config.py            # Typed Pydantic Settings (.env loader)
│   │   └── logging.py           # X-Request-ID correlation, latency metrics, 500-entry ring buffer, secret redaction
│   ├── db/
│   │   ├── session.py           # Async SQLAlchemy engine & session dependency
│   │   └── models.py            # ORM models: Document, Email, EmailAttachment, IngestionCheckpoint
│   ├── schemas/                 # Strict Pydantic v2 contracts (rag, email, document, connector)
│   ├── api/routes/              # Thin REST controllers: health, monitoring, documents, emails, connectors, vespa, rag
│   ├── connectors/
│   │   └── registry.py          # Unified connector registry (Enron CSV, Outlook, Exchange, OneDrive, Laserfiche)
│   ├── services/
│   │   ├── enron.py             # Streaming RFC-2822 Enron CSV parser, MIME + inline attachment extractor, checkpointing
│   │   ├── extractors.py        # Binary text extractors (.pdf, .docx, .xlsx, .eml, .txt) + overlapping chunker
│   │   ├── vespa.py             # Connection-pooled Vespa client (upsert, YQL builder, explicit vector search, dedup)
│   │   ├── embeddings.py        # fastembed 384-dim BGE query encoder (TTLCache) + Cross-Encoder reranker
│   │   └── agentic_rag.py       # Top-level RAG entry point (routes to LangGraph agent + hardened deterministic fallback)
│   └── agent/
│       ├── state.py             # LangGraph AgentGraphState + per-request AgentRunContext (trace & citation registry)
│       ├── tools.py             # 4 hardened Pydantic tools: search_emails, search_documents, get_full_records, get_corpus_stats
│       └── graph.py             # LangGraph StateGraph (agent <-> tools cyclic self-correction + finalize safety node)
├── vespa/
│   ├── deploy.py                # One-shot container script zipping & activating Vespa application package
│   └── app/
│       ├── services.xml         # Vespa container/content config + native bge_small ONNX embedder
│       └── schemas/
│           ├── email.sd         # Email schema (BM25 + 384-dim HNSW + hybrid RRF rank profiles)
│           └── doc.sd           # Enterprise document schema (BM25 + 384-dim HNSW + hybrid RRF)
├── scripts/
│   └── ingest_enron.py          # CLI bulk ingestion & chunked concurrent Vespa sync runner
└── frontend/                    # Next.js 15 App Router UI (3-layer HTTP pool -> domain APIs -> adapters -> TanStack Query)
```

### 3.2 Key Architectural Principles Implemented
1. **PostgreSQL = Source of Truth, Vespa = Derived Search Index**: Every record is persisted transactionally in PostgreSQL first (`vespa_synced = FALSE`), then asynchronously embedded & pushed to Vespa (`vespa_synced = TRUE`, `vespa_synced_at`). If Vespa is ever rebuilt, it can be 100% rehydrated from PostgreSQL.
2. **Non-Blocking Startup & Async Concurrency**: FastAPI boots in `<2s` by warming ONNX models (`BAAI/bge-small-en-v1.5` & `ms-marco-MiniLM-L-6-v2`) in a background `asyncio.create_task` and running CPU-bound ONNX inference inside `asyncio.to_thread(...)`.
3. **End-to-End Request Correlation & Secret Hygiene**: Every request receives `X-Request-ID` & `X-Response-Time-Ms`; raw credentials (`AQ.*`, `AIza*`, `sk-*`, `?key=`) are redacted automatically from all logs and ring buffers; Gemini keys travel strictly in `x-goog-api-key` headers.
4. **Provider-Agnostic Agentic Layer**: Switching between local **Ollama (`qwen2.5:3b`)**, **OpenAI / OpenRouter**, and **Google Gemini** requires only changing `.env` — with an automatic deterministic fallback if all LLMs are unreachable.

---

## 4. Functionality Implemented So Far

### Backend (Phases 1–6 — Complete & Verified)
- [x] **Dockerized Core Stack**: PostgreSQL 16, Vespa `8.804.15` (auto-deployed via `vespa-init`), FastAPI backend, and Next.js 15 frontend with healthchecks and named volumes.
- [x] **Incremental Enron Ingestion + Attachment Extraction**: Streamed **`23,000`** Enron emails + **`2,166`** attachments into PostgreSQL (`~805 emails/sec`) with resumable `ingestion_checkpoints` and 100% HNSW embedding parity in Vespa (`vespa_unsynced = 0`).
- [x] **Enterprise Connectors & Binary Uploads**: Unified API for **Outlook, Exchange, OneDrive, and Laserfiche** supporting JSON ingestion (`POST /api/v1/connectors/{source}/ingest`) and direct binary uploads (`.pdf`, `.docx`, `.xlsx`, `.eml`, `.txt`, `.csv`, `.md`) with automatic text extraction and overlapping chunking.
- [x] **Seeded XecTec Enterprise Demo Pack**: `5` Outlook emails (`3` attachments), `2` Exchange HR emails, `1` OneDrive Procurement Policy, and `1` Laserfiche Apex Cloud MSA (total live corpus: **`23,007` emails**, **`2,169` attachments**, **`2` enterprise documents**).
- [x] **Hybrid Vector Search in Vespa**: BM25 + 384-dim `BAAI/bge-small-en-v1.5` HNSW + Global-Phase Reciprocal Rank Fusion (RRF), case-insensitive `sender matches` regex filtering, attachment filtering, and cross-folder `message_id`/content-signature deduplication.
- [x] **Explicit Query Vectorization & Neural Reranking**: FastAPI computes 384-dim query vectors via `fastembed` (`17 ms` cold, `0.07 ms` cached), passes raw floats directly to Vespa `input.query(q_emb)`, and reranks top-15/20 candidates with `Xenova/ms-marco-MiniLM-L-6-v2` Cross-Encoder.
- [x] **LangGraph Stateful Tool-Calling Agent**: Conversational direct replies (`0` Vespa calls), 4 hardened Pydantic tools (`search_emails`, `search_documents`, `get_full_records`, `get_corpus_stats`), cyclic self-correction (e.g., `search_documents` 0 hits -> automatically retries `search_emails`), and multi-turn PostgreSQL full-body hydration.
- [x] **Local GPU LLM Acceleration**: Connected Docker API to host Ollama (`qwen2.5:3b` running 100% on NVIDIA RTX 4050 VRAM, `~0.9–3.4 s` warm responses).
- [x] **Observability Module**: Structured logging, `/health`, `/health/db`, `/health/vespa`, `/api/v1/monitor/metrics`, and `/api/v1/monitor/logs` with `X-Request-ID` filtering.

### Frontend UI (Phases 1–2 — Complete & Verified)
- [x] **Enterprise Next.js 15 Architecture**: 3-layer pooled Axios client -> Domain APIs -> Adapters -> TanStack Query v5 + Zustand v5 + CSP/HSTS security headers.
- [x] **Locked-Viewport Gemini-Style Chat UI (`http://localhost:3000`)**: Collapsible sidebar (`264px` / `68px` rail), Recent Chats history, dark/light theme switcher, Hybrid/Semantic/BM25 mode selector, Emails/Docs/Attachments filters, inline quick-upload, multi-turn `history` + `previous_citations` wiring, clickable `[C#]` Markdown citations, slide-over PostgreSQL **Evidence Drawer**, and clean step-by-step progress panel.

---

## 5. Planned Features & Roadmap

### Near-Term (Next Sprints)
| Phase | Feature | Value |
| :---: | :--- | :--- |
| **Agentic Phase D** | **Persistent PostgreSQL Chat Threads & SSE Streaming** (`chat_threads`, `chat_messages`, LangGraph `AsyncPostgresSaver`) | Conversations survive browser refresh/devices; live token-by-token streaming + real-time step updates while searching. |
| **UI Phase 3** | **Hybrid Search Explorer (`/explorer`)** | Side-by-side comparison of Vespa **BM25 vs Semantic HNSW vs Hybrid RRF** scores, filter controls, and vector inspection. |
| **UI Phase 4** | **Enterprise Connectors & Upload Hub (`/connectors`)** | Visual status cards for Outlook, Exchange, OneDrive, Laserfiche, drag-and-drop file uploader, and batch sync progress. |
| **UI Phase 5** | **Backend Observability Console (`/monitor`)** | Live KPI cards, per-route latency breakdown, and filterable `X-Request-ID` log viewer in the browser. |

### Production Readiness Backlog (See [`POST_POC_ROADMAP.md`](./POST_POC_ROADMAP.md))
- **P0 — Auth, RBAC & Document-Level ACLs**: Entra ID / Okta OIDC SSO + mandatory `allowed_principals` Vespa YQL filter on every search so users only ever retrieve permitted emails/files.
- **P0 — Live OAuth Delta Connectors**: Background workers (ARQ/Temporal) polling Microsoft Graph (`/messages/delta`, `/drive/root/delta`) and Laserfiche ECM APIs with delete propagation.
- **P1 — Vespa Vector Quantization & Migrations**: `bfloat16`/`int8` quantized tensors + `paged` attributes for 100k–1M+ scale; Alembic versioned DB migrations; golden RAG evaluation suite (Recall@K, faithfulness, citation precision).
- **P2 — Object Storage & OCR**: S3/Azure Blob/MinIO for raw binary attachment previews + OCR (`Docling`/Azure Document Intelligence) for scanned PDFs; parent-child multi-vector chunking (`tensor<float>(chunk{}, x[384])`).
- **P3 — Optional `FastMCP` Server Wrapper**: Expose existing search/RAG tools to external AI clients (Claude Desktop, Cursor, VS Code Copilot) without duplicating backend logic.
