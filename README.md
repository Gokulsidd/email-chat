# Vespa AI — Enterprise Hybrid Search & Agentic RAG (`vespa-poc`)

> **Version**: `v0.9.0` (see [`VERSIONS.md`](./VERSIONS.md)) · **Full Documentation Hub**: [`docs/README.md`](./docs/README.md)
>
> A production-style, Dockerized **Enterprise Knowledge & Email RAG Platform** combining **PostgreSQL 16** (ACID source of truth), **Vespa 8** (`768-dim bfloat16` HNSW + BM25 + Global-Phase RRF), **LangGraph** stateful tool-calling with **FastEmbed ONNX** (`BAAI/bge-base-en-v1.5` + `BAAI/bge-reranker-base`) + **Groq / Ollama / OpenAI / Gemini**, and a minimal monochrome **Next.js 15 Antigravity IDE-style UI** with real-time SSE thinking & token streaming.

---

## Key Capabilities

- **True Hybrid Vector + Lexical Search (Vespa 8)**
  - `768-dim` `BAAI/bge-base-en-v1.5` embeddings stored as **`tensor<bfloat16>(x[768])`** HNSW (50% vector RAM savings) with cold metadata attributes marked **`paged`**.
  - Combines BM25 + HNSW closeness via Vespa **`global-phase` Reciprocal Rank Fusion (RRF)** + `BAAI/bge-reranker-base` (278M) Cross-Encoder reranking.
  - Supports structured filters: `sender`, `recipient`, `date_from`, `date_to`, `mailbox`, `folder`, `has_attachments`, and `doc_source`.
  - **Verified 12-Case Golden Eval**: **`12/12 (100.0%)`** Recall@5 and **`0.9583` MRR**.

- **LangGraph Tool-Calling Agent with Live SSE Streaming**
  - Cyclic `agent <-> tools -> finalize` graph with 4 Pydantic-hardened tools (`search_emails`, `search_documents`, `get_full_records` from PostgreSQL, `get_corpus_stats`).
  - First-class **Groq Cloud** (`openai/gpt-oss-120b`, `~1.8s` end-to-end, zero local GPU RAM), **Local Ollama**, **OpenAI**, and **Gemini** support with automatic credential redaction (`gsk_`, `sk-`, `AIza`, `AQ.`).
  - Zero-buffer Server-Sent Events (`POST /api/v1/rag/chat/stream`) streams live thinking phases, step latencies, early `[C#]` citations, and token-by-token LLM output with instant `Esc`/Stop cancellation.

- **All 6 Enterprise UI Screens Live (`http://localhost:3000`)**
  - **`/` Agentic Chat**: Antigravity IDE command chatbox (`/` slash commands, `@` mentions, inline removable filter chips, 5-field filter bar, drag-and-drop `.pdf`/`.docx`/`.xlsx`/`.eml` ingestion, hover Edit/Copy, PostgreSQL Evidence Drawer, and global **`Ctrl+K`** Command Palette).
  - **`/explorer` Visually Guided Search Explorer**: Interactive 6-stage query lifecycle guide, 4 search mode explainer cards, Live 3-Mode Compare Lab (`BM25` vs `Semantic HNSW` vs `Hybrid RRF`), and 12-Case Golden Eval Scorecard.
  - **`/sync` Sync Manager & Storage Blueprint**: Start/Pause/1-Batch/Full Re-Index PostgreSQL → Vespa sync, visual 4-stage pipeline, live PostgreSQL vs Vespa storage layout, and **Live Single-Record PostgreSQL JSON vs Vespa Document Inspector**.
  - **`/hardware` Nested Hardware Monitor**: Live 3-level nested telemetry across Docker VM, all **11 internal Vespa daemons** + Proton schemas + JDisc threadpools, Ollama GPU VRAM / Cloud API status, PostgreSQL tables + 19 B-tree indexes, FastAPI ONNX + volumes, Next.js V8 heap, and observed `100k`/`500k`/`1M` scale projections.
  - **`/connectors` Enterprise Connectors & Upload Hub**: Live status cards (`Enron CSV`, `Outlook`, `Exchange`, `OneDrive`, `Laserfiche`), multi-file drag-and-drop binary uploader with configurable chunking & extraction receipts, quick document push, and ingested documents browser with cascading delete.
  - **`/monitor` Backend Observability & Logs**: Live API KPIs (`uptime`, `total_requests`, `avg_latency`, `error_rate`, Postgres/Vespa health), per-route latency/status table, and secret-redacted filterable `X-Request-ID` log stream.

- **Single-Port Architecture**: Next.js proxies all API & SSE traffic via `/api/backend/* -> http://api:8000/*`, so **only 1 port** needs to be exposed or shared.

---

## Quick Start (Local Docker)

```bash
cp .env.example .env
# Edit .env: set RAG_LLM_PROVIDER=groq + GROQ_API_KEY (or ollama / openai / gemini)
docker compose up -d --build --wait
```

| Screen | Local URL |
| :--- | :--- |
| **Agentic RAG Chat** | http://localhost:3000 |
| **Search Explorer & Guide** | http://localhost:3000/explorer |
| **Sync Manager & Record JSON Inspector** | http://localhost:3000/sync |
| **Nested Hardware Usage Monitor** | http://localhost:3000/hardware |
| **Enterprise Connectors & Upload Hub** | http://localhost:3000/connectors |
| **Backend Observability & Logs** | http://localhost:3000/monitor |
| **FastAPI OpenAPI Docs (Swagger)** | http://localhost:8000/docs |

---

## Repository Structure

```text
vespa-poc/
├── app/                         # FastAPI backend, LangGraph agent, Vespa/PG/Sync/Hardware services
├── vespa/app/                   # Vespa 8 application package (services.xml, email.sd, doc.sd)
├── frontend/                    # Next.js 15 + React 19 + Tailwind v4 + TanStack Query + Zustand UI
├── scripts/                     # Incremental Enron ingestion & Golden RAG evaluation CLI scripts
├── docs/                        # Organized documentation hub (see docs/README.md)
│   ├── devops/                  # Beginner-to-pro Linux, WinSCP/.ppk, Docker, Git & safe server deploy guides
│   ├── architecture/            # Search internals, system infra, frontend architecture & ports/endpoints
│   └── project/                 # Project status, roadmap, living memory & command audit log
├── docker-compose.yml           # PostgreSQL 16 + Vespa 8 + vespa-init + FastAPI + Next.js
├── Dockerfile                   # Python 3.12 non-root backend image
├── VERSION                      # Semantic version file (0.9.0)
├── VERSIONS.md                  # Full release history & pinned package/model manifest
└── README.md                    # This file
```

---

## Documentation Quick Links

- **Deploying to a Remote Linux Server?** Start with **[`docs/devops/01-linux-server-beginners-guide.md`](./docs/devops/01-linux-server-beginners-guide.md)** → **[`02-file-transfer`](./docs/devops/02-file-transfer-winscp-scp-ssh.md)** → **[`03-docker`](./docs/devops/03-docker-on-remote-server-pro-guide.md)** → **[`04-git`](./docs/devops/04-git-workflow-on-remote-server.md)** → **[`05-safe-vespa-deploy`](./docs/devops/05-vespa-safe-shared-server-deployment.md)**.
- **Understanding How Search & Storage Work?** Read **[`docs/architecture/HOW_SEARCH_WORKS.md`](./docs/architecture/HOW_SEARCH_WORKS.md)** and **[`docs/architecture/PORTS_AND_ENDPOINTS.md`](./docs/architecture/PORTS_AND_ENDPOINTS.md)**.
- **Full Documentation Index**: See **[`docs/README.md`](./docs/README.md)**.
