# Vespa AI — Enterprise Hybrid Search & Agentic RAG (`vespa-poc`)

> **Version**: `v0.8.4` (see [`VERSIONS.md`](./VERSIONS.md))
>
> A production-style, Dockerized **Enterprise Knowledge & Email RAG Platform** combining **PostgreSQL 16** (ACID source of truth), **Vespa 8** (`768-dim bfloat16` HNSW + BM25 + Global-Phase RRF), **LangGraph** stateful tool-calling with **FastEmbed ONNX** (`BAAI/bge-base-en-v1.5` + `BAAI/bge-reranker-base`) + **Ollama / OpenAI / Gemini**, and a minimal monochrome **Next.js 15 Antigravity IDE-style UI** with real-time SSE thinking & token streaming.

---

## Key Capabilities

- **True Hybrid Vector + Lexical Search (Vespa 8)**
  - `768-dim` `BAAI/bge-base-en-v1.5` embeddings stored as **`tensor<bfloat16>(x[768])`** HNSW (50% vector RAM savings) with cold metadata attributes marked **`paged`**.
  - Combines BM25 + HNSW closeness via Vespa **`global-phase` Reciprocal Rank Fusion (RRF)** + `BAAI/bge-reranker-base` (278M) Cross-Encoder reranking.
  - Supports structured filters: `sender`, `recipient`, `date_from`, `date_to`, `mailbox`, `folder`, `has_attachments`, and `doc_source`.
  - **Verified 12-Case Golden Eval**: **`12/12 (100.0%)`** Recall@5 and **`0.9583` MRR**.

- **LangGraph Tool-Calling Agent with Live SSE Streaming**
  - Cyclic `agent <-> tools -> finalize` graph with 4 Pydantic-hardened tools (`search_emails`, `search_documents`, `get_full_records` from PostgreSQL, `get_corpus_stats`).
  - Zero-buffer Server-Sent Events (`POST /api/v1/rag/chat/stream`) streams live thinking phases, step-by-step trace latencies, early clickable `[C#]` citations, and token-by-token LLM output with instant `Esc`/Stop cancellation.

- **Minimal Monochrome Enterprise UI (`http://localhost:3000`)**
  - **`/` Agentic Chat**: Antigravity IDE command chatbox (`/` slash commands, `@` mentions, inline removable filter chips, 5-field filter bar, drag-and-drop `.pdf`/`.docx`/`.xlsx`/`.eml` ingestion, hover Edit/Copy on prompts, PostgreSQL Evidence Drawer, and global **`Ctrl+K`** Command Palette).
  - **`/explorer` Search Explorer**: 3-Mode Benchmark Arena (`BM25` vs `Semantic HNSW` vs `Hybrid RRF`), Single Inspector, and 1-Click 12-Case Golden Eval Scorecard.
  - **`/sync` Sync Manager**: Start/Pause/1-Batch/Full Re-Index PostgreSQL → Vespa sync, Enron batch ingestion, live throughput/ETA, parity telemetry, and batch logs.
  - **`/hardware` Hardware Usage Monitor**: Live 3-level nested telemetry across Docker VM, all **11 internal Vespa daemons** + Proton schemas + JDisc threadpools, **Ollama GPU VRAM vs RAM offload**, **PostgreSQL tables + Heap/TOAST + 19 B-tree indexes**, **FastAPI ONNX + mounted volumes**, **Next.js V8 heap**, and observed `100k`/`500k`/`1M` email scale projections.

- **Single-Port Architecture**: Next.js proxies all API & SSE traffic via `/api/backend/* -> http://api:8000/*`, so **only port `3000`** needs to be exposed or shared.

---

## Quick Start (Local Docker)

### 1. Prerequisites
- Docker Engine `24+` & Docker Compose `v2`
- `16 GB+` RAM recommended
- Optional: local [Ollama](https://ollama.com) (`ollama pull qwen2.5:7b`) OR an OpenAI / Azure OpenAI / Gemini API key

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env with your preferred LLM provider (Ollama, OpenAI, or Gemini)
```

### 3. Build & Start All Services
```bash
docker compose up -d --build --wait
```

### 4. Open the Application
| Screen | URL |
| :--- | :--- |
| **Agentic RAG Chat** | http://localhost:3000 |
| **Hybrid Search Explorer & Eval** | http://localhost:3000/explorer |
| **PostgreSQL ↔ Vespa Sync Manager** | http://localhost:3000/sync |
| **Nested Hardware & Resource Monitor** | http://localhost:3000/hardware |
| **FastAPI OpenAPI Docs (Swagger)** | http://localhost:8000/docs |

---

## Project Layout

```text
vespa-poc/
├── app/                         # FastAPI backend, LangGraph agent, Vespa/PG/Sync/Hardware services
│   ├── agent/                   # StateGraph (graph.py), AgentRunContext (state.py), tools.py
│   ├── api/routes/              # rag, vespa, sync, emails, documents, connectors, monitoring, health
│   ├── core/                    # Typed pydantic-settings config & redacted ring-buffer logging
│   ├── db/                      # Async SQLAlchemy models & session factory
│   └── services/                # vespa, embeddings, agentic_rag, sync_manager, eval_suite, hardware_monitor
├── vespa/app/                   # Vespa 8 application package (services.xml, email.sd, doc.sd)
├── frontend/                    # Next.js 15 + React 19 + Tailwind v4 + TanStack Query + Zustand UI
│   └── src/
│       ├── app/                 # /, /explorer, /sync, /hardware, /api/health, SSE proxy route
│       ├── components/          # chat, explorer, sync, hardware, shared, ui primitives
│       ├── hooks/               # React Query hooks
│       ├── services/            # Axios client pool, domain APIs, response adapters
│       └── store/               # Zustand chat & UI stores
├── scripts/                     # Incremental Enron ingestion & Golden RAG evaluation CLI scripts
├── docker-compose.yml           # PostgreSQL 16 + Vespa 8 + vespa-init + FastAPI + Next.js
├── Dockerfile                   # Python 3.12 non-root backend image
├── VERSION                      # Semantic version file (0.8.4)
└── VERSIONS.md                  # Full release history & pinned package/model manifest
```

---

## Documentation Index

| Document | Purpose |
| :--- | :--- |
| [`SERVER_DEPLOYMENT_GUIDE.md`](./SERVER_DEPLOYMENT_GUIDE.md) | Step-by-step Linux (Ubuntu/Debian/RHEL), Windows, macOS & Cloud VM deployment, Nginx/Caddy SSE proxy, and offline model/CSV transfer |
| [`HOW_SEARCH_WORKS.md`](./HOW_SEARCH_WORKS.md) | End-to-end explanation of indexing, Vespa vs PostgreSQL storage, and the 8-stage hybrid RAG pipeline |
| [`ARCHITECTURE_AND_INFRA_REPORT.md`](./ARCHITECTURE_AND_INFRA_REPORT.md) | System architecture, infrastructure topology, live memory profile, and hardware sizing tiers |
| [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) | Complete reference of all container ports, REST/SSE endpoints, and frontend routes |
| [`FRONTEND_ARCHITECTURE.md`](./FRONTEND_ARCHITECTURE.md) | Next.js 15 modular architecture, security headers/CSP, and phase verification log |
| [`PROJECT_STATUS_REPORT.md`](./PROJECT_STATUS_REPORT.md) | Full tech stack, package inventory, completed capabilities, and roadmap |
| [`POST_POC_ROADMAP.md`](./POST_POC_ROADMAP.md) | Production hardening & post-POC backlog (OAuth/RBAC, live Graph webhooks, CI/CD) |
| [`COMMAND_LOG.md`](./COMMAND_LOG.md) | Chronological developer command manual & operational audit trail |
| [`VERSIONS.md`](./VERSIONS.md) | Release changelog and exact container/model/package versions |
