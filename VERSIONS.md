# Versions & Release Manifest (`vespa-poc`)

> **Current Release**: `v0.9.0` (`2026-12-21`) — All 5 UI Phases Complete (`/`, `/explorer`, `/sync`, `/hardware`, `/connectors`, `/monitor`), Groq Cloud API Support, Visual Storage Blueprint + Live Single-Record JSON Inspector, and Guided Search Learning Lab.

---

## 1. Release History

| Version | Date | Milestone Summary |
| :---: | :---: | :--- |
| **`v0.9.0`** | `2026-12-21` | **All 5 UI Phases Complete**: UI Phase 5 **Observability & Logs Console (`/monitor`)**, UI Phase 4 **Enterprise Connectors & Binary Upload Hub (`/connectors`)**, live **Single-Record PostgreSQL vs Vespa JSON Inspector** (`GET /api/v1/sync/sample-record`), visually guided **Search Learning Lab (`/explorer`)**, visual **Storage Blueprint (`/sync`)**, and first-class **Groq API (`openai/gpt-oss-120b`) + `gsk_` secret redaction**. |
| **`v0.8.4`** | `2026-12-18` | End-to-end **SSE live agent progress & token streaming** (`/api/v1/rag/chat/stream` + zero-buffer Next.js proxy) and production [SERVER_DEPLOYMENT_GUIDE.md](./docs/devops/SERVER_DEPLOYMENT_GUIDE.md). |
| **`v0.8.3`** | `2026-12-18` | Dedicated **3-level nested Hardware & Resource Usage Monitor** (`/hardware` & `GET /api/v1/monitor/hardware`) across Docker VM, Vespa 11 daemons/schemas/JVM, Ollama GPU VRAM, PostgreSQL tables/indexes, FastAPI ONNX/volumes, and Next.js V8 heap. |
| **`v0.8.2`** | `2026-12-18` | **Minimal Monochrome Enterprise & Antigravity IDE Chatbox** (`/` slash commands, `@` mentions, inline filter chips, 5-field filter bar, drag-and-drop upload, `AbortController` Stop, global `Ctrl+K` Command Palette). |
| **`v0.8.0`** | `2026-12-18` | Model & engine upgrade to **768-dim `bfloat16` `BAAI/bge-base-en-v1.5`** + **`BAAI/bge-reranker-base`** (278M) + **`qwen2.5:7b`**, recipient/date range filters, dedicated **`/sync`** manager, and **12-case Golden Eval** (`100%` Recall@5, `0.9583` MRR). |
| **`v0.7.0`** | `2026-12-18` | Vespa `bfloat16` vector quantization, `paged` cold metadata attributes, same-origin single-port `:3000` proxy (`/api/backend/*`), and **Hybrid Search Explorer (`/explorer`)**. |
| **`v0.6.0`** | `2026-12-18` | **LangGraph** stateful tool-calling agent (`agent <-> tools -> finalize`), explicit `fastembed` query vectorization, Cross-Encoder reranking, Ollama GPU integration, and XecTec multi-source demo corpus. |
| **`v0.5.0`** | `2026-12-18` | Deduplicated multi-source RAG, binary extractors (`.pdf`/`.docx`/`.xlsx`), enterprise connector endpoints (`OneDrive`, `Outlook`, `Exchange`, `Laserfiche`), structured logging + `/api/v1/monitor/*`, and Next.js 15 Dockerized UI. |
| **`v0.4.0`** | `2026-12-17` | Vespa 8 Docker integration, incremental resumable Enron CSV ingestion into PostgreSQL 16, attachment extraction, and hybrid BM25 + HNSW RRF search. |

---

## 2. Container & Infrastructure Runtime Versions

| Component | Image / Runtime | Version | Port (Container → Host) |
| :--- | :--- | :---: | :---: |
| **PostgreSQL** | `postgres:16-alpine` | `16.x` | `5432` → `5433` |
| **Vespa Engine** | `vespaengine/vespa` | `8.804.15` | `8080` → `8080`, `19071` → `19071`, `19092` (internal) |
| **FastAPI Backend** | `python:3.12-slim` | Python `3.12.16` | `8000` → `8000` |
| **Next.js Frontend** | `node:22-alpine` | Node `22.24.0` | `3000` → `3000` (single public entrypoint) |
| **Ollama LLM Host** | Host / `ollama/ollama` | `0.40.22+` | `11434` (host or internal) |

---

## 3. AI Model Stack Versions

| Role | Model | Runtime | Precision / Spec |
| :--- | :--- | :--- | :--- |
| **Document Embedder** | `BAAI/bge-base-en-v1.5` | Vespa ONNX (`services.xml`) | `768-dim`, `tensor<bfloat16>(x[768])`, `angular` HNSW |
| **Query Embedder** | `BAAI/bge-base-en-v1.5` | `fastembed 0.10.0` (ONNX) | `768-dim` unit-norm + `TTLCache(512, 1h)` |
| **Cross-Encoder Reranker** | `BAAI/bge-reranker-base` | `fastembed 0.10.0` (ONNX) | `278M` params, relevance abstention gate |
| **Tool-Calling & Synthesis LLM** | `qwen2.5:7b` (optional `qwen2.5:3b`) | Ollama (`llamacpp`, `Q4_K_M`) | `7.6B` params, `num_ctx=6144` (or `8192`) |

---

## 4. Python Backend Packages (Pinned/Verified in Container)

| Package | Verified Version | Constraint (`requirements.txt`) | Purpose |
| :--- | :---: | :---: | :--- |
| `fastapi` | `0.168.2` | `>=0.115.0,<1.0.0` | Async REST + SSE streaming API server |
| `uvicorn[standard]` | `0.58.0` | `>=0.32.0,<1.0.0` | ASGI HTTP server |
| `sqlalchemy[asyncio]` | `2.1.10` | `>=2.0.36,<3.0.0` | Async ORM & PostgreSQL introspection |
| `asyncpg` | `0.32.0` | `>=0.30.0,<1.0.0` | High-speed async PostgreSQL driver |
| `pydantic` | `2.14.4` | `>=2.9.0,<3.0.0` | Request/response & tool schema validation |
| `pydantic-settings` | `2.16.4` | `>=2.6.0,<3.0.0` | Typed `.env` configuration loader |
| `httpx` | `0.29.0` | `>=0.28.0,<1.0.0` | Pooled async HTTP client (Vespa, Ollama, Frontend) |
| `langgraph` | `0.6.11` | `>=0.3.0,<1.0.0` | Cyclic stateful tool-calling agent graph |
| `langchain-core` | `0.3.86` | `>=0.3.0,<1.0.0` | Messages, tool schemas, and streaming primitives |
| `langchain-ollama` | `0.3.10` | `>=0.3.0,<1.0.0` | Tool-calling & token streaming via Ollama |
| `langchain-openai` | `0.3.35` | `>=0.3.0,<1.0.0` | OpenAI / Azure OpenAI / vLLM adapter |
| `fastembed` | `0.10.0` | `>=0.6.0,<1.0.0` | ONNX query embedding & cross-encoder reranking |
| `pypdf` | `5.9.0` | `>=5.0.0,<6.0.0` | PDF text extraction |
| `python-docx` | `1.2.0` | `>=1.2.0,<2.0.0` | DOCX text extraction |
| `openpyxl` | `3.1.5` | `>=3.1.0,<4.0.0` | XLSX spreadsheet text extraction |
| `cachetools` | `5.5.2` | `>=5.5.0,<6.0.0` | In-memory TTL query vector cache |
| `tenacity` | `9.2.1` | `>=9.0.0,<10.0.0` | Resilient retry helpers |

---

## 5. Frontend Packages (`frontend/package.json`)

| Package | Version / Spec | Purpose |
| :--- | :---: | :--- |
| `next` | `15.5.31` (`^15.3.2`) | App Router, standalone Docker server, zero-buffer SSE proxy |
| `react` / `react-dom` | `19.1.0` | UI runtime |
| `typescript` | `^5.8.3` | Strict static typing |
| `tailwindcss` | `^4.1.7` | Monochrome obsidian/paper design tokens (`@theme inline`) |
| `@tanstack/react-query` | `^5.76.0` | Server-state caching & live polling (`/sync`, `/hardware`, `/explorer`) |
| `zustand` | `^5.0.5` | Client UI & streaming chat session store |
| `axios` | `^1.9.0` | Pooled HTTP client with request correlation & error normalization |
| `@radix-ui/react-dialog` | `^1.2.5` | Global `Ctrl+K` Command Palette & Evidence Drawer |
| `@radix-ui/react-collapsible` | `^1.2.5` | Live auto-expanding/collapsing `AgentTracePanel` |
| `@radix-ui/react-tooltip` | `^1.2.5` | Accessible rail & action tooltips |
| `react-markdown` + `remark-gfm` | `^10.1.0` / `^4.0.1` | Grounded Markdown & interactive `[C#]` citation rendering |
| `lucide-react` | `^0.511.0` | Crisp minimal iconography |
