# System Architecture, Infrastructure Design & Hardware Sizing Report (`vespa-poc`)

> **Date**: 2026-12-18  
> **Scope**: High-level system architecture, Docker container & storage topology, security boundaries, live measured resource usage, and production hardware capacity planning (from Local POC to 1M+ Enterprise scale).
>
> **Companion Reports**: [`PROJECT_STATUS_REPORT.md`](./PROJECT_STATUS_REPORT.md) | [`HOW_SEARCH_WORKS.md`](./HOW_SEARCH_WORKS.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md)

---

## 1. High-Level System Architecture Overview

```mermaid
flowchart LR
    USER["User Browser<br/>(Desktop / Mobile)"] -->|"HTTP :3000"| FE["vespa-poc-frontend<br/>Next.js 15 Standalone<br/>(React 19 + TanStack Query + Zustand)"]

    FE -->|"REST JSON :8000<br/>(CORS + X-Request-ID)"| API["vespa-poc-api<br/>FastAPI 0.168 + Uvicorn<br/>LangGraph Agent + FastEmbed ONNX"]

    subgraph DATA_PLANE ["Docker Bridge Network: vespa_poc_net"]
        API -->|"asyncpg :5432<br/>(Source of Truth)"| DB[("vespa-poc-db<br/>PostgreSQL 16-alpine<br/>vol: postgres_data")]
        API -->|"HTTP/2 Pool :8080<br/>(Upsert + Explicit Vector Search)"| VESPA[("vespa-poc-vespa<br/>Vespa 8.804.15<br/>BM25 + 384-dim HNSW + RRF<br/>vol: vespa_data")]
        INIT["vespa-poc-vespa-init<br/>(One-Shot Deploy Job)"] -->|"Config Deploy :19071"| VESPA
        API -.->|"Shared Volume"| ENRON[("enron_data<br/>1.36 GB CSV")]
        API -.->|"Cached ONNX Models"| MCACHE[("model_cache<br/>BGE + Cross-Encoder")]
    end

    API -->|"host.docker.internal:11434<br/>(Local GPU Inference)"| OLLAMA["Host Ollama 0.40.22<br/>qwen2.5:3b (100% RTX 4050 GPU)"]
    API -.->|"Optional HTTPS<br/>(x-goog-api-key / Bearer)"| CLOUD["Cloud LLMs (Optional)<br/>Gemini / Vertex AI / OpenAI"]

    SOURCES["Enterprise Connectors<br/>Outlook · Exchange · OneDrive · Laserfiche"] -->|"JSON Ingest / Binary Upload"| API
```

### Core Architectural Separation of Concerns
1. **Presentation Plane (`vespa-poc-frontend`, Port `3000`)**: Stateless Next.js 15 standalone container serving the Gemini-inspired chat UI, evidence drawer, and search controls. Zero API secrets or DB credentials ever exist in the frontend container.
2. **Orchestration & AI Plane (`vespa-poc-api`, Port `8000`)**: Stateless FastAPI service hosting:
   - Connector ingestion & binary text extractors (`.pdf`, `.docx`, `.xlsx`, `.eml`)
   - Explicit query embedding (`fastembed` `BAAI/bge-small-en-v1.5`, 384-dim) + Cross-Encoder reranking (`Xenova/ms-marco-MiniLM-L-6-v2`)
   - LangGraph cyclic tool-calling agent (`agent <-> tools -> finalize`)
   - Structured observability & secret-redacted logging
3. **Transactional Source-of-Truth Plane (`vespa-poc-db`, Port `5433 -> 5432`)**: PostgreSQL 16 storing canonical normalized emails, full attachment texts, enterprise documents, and resumable ingestion checkpoints.
4. **Search & Vector Plane (`vespa-poc-vespa`, Ports `8080` & `19071`)**: Vespa 8 running both lexical BM25 inverted indexes and an in-memory 384-dim HNSW vector graph with native ONNX ingest embedding and Global-Phase Reciprocal Rank Fusion (RRF).
5. **LLM Inference Plane (Host Ollama GPU, Port `11434`)**: Dedicated GPU-accelerated inference running `qwen2.5:3b` (swappable to `qwen2.5:7b`, `gemma3:4b`, Gemini, or OpenAI via `.env`).

---

## 2. Infrastructure & Docker Topology

### 2.1 Container & Service Matrix

| Container Name | Base Image | Host -> Container Port | Startup Dependency | Healthcheck | Non-Root User |
| :--- | :--- | :---: | :--- | :--- | :---: |
| `vespa-poc-db` | `postgres:16-alpine` | `5433 -> 5432` | None | `pg_isready` (every `5s`) | `postgres` |
| `vespa-poc-vespa` | `vespaengine/vespa:8.804.15` | `8080 -> 8080`, `19071 -> 19071` | None | `curl /state/v1/health` on `:19071` | `vespa` |
| `vespa-poc-vespa-init` | `python:3.12-slim` (custom) | None (one-shot) | `vespa` healthy | Exits `0` after config generation activates | `appuser` |
| `vespa-poc-api` | `python:3.12-slim` (custom) | `8000 -> 8000` | `db` healthy + `vespa-init` exited `0` | HTTP `GET /health` (every `15s`) | `appuser` |
| `vespa-poc-frontend` | `node:22-alpine` (multi-stage) | `3000 -> 3000` | `api` healthy | HTTP `GET /api/health` (every `15s`) | `nextjs` |

### 2.2 Persistent Storage Volumes

| Docker Volume | Mounted In | Purpose & Persistence Behavior |
| :--- | :--- | :--- |
| `postgres_data` | `vespa-poc-db:/var/lib/postgresql/data` | All relational tables (`emails`, `email_attachments`, `documents`, `ingestion_checkpoints`). Survives container restarts/rebuilds. |
| `vespa_data` | `vespa-poc-vespa:/opt/vespa/var` | Vespa document store, BM25 inverted index, 384-dim HNSW vector graph, and Vespa ONNX model cache. |
| `enron_data` | `vespa-poc-api:/data/enron` | Native Linux Docker volume holding the `1.36 GB` Enron `emails.csv` archive (avoids Windows/WSL2 9p bind-mount I/O overhead and file locking). |
| `model_cache` | `vespa-poc-api:/app/.cache` | Persistent cache for FastEmbed ONNX models (`BAAI/bge-small-en-v1.5` ~67 MB + `Xenova/ms-marco-MiniLM-L-6-v2` ~90 MB) so API rebuilds skip HuggingFace downloads. |

### 2.3 Security & Network Boundaries (POC + Enterprise Ready)
- **Network Isolation**: All backend inter-service traffic (`db`, `vespa`, `api`) stays on private bridge network `vespa_poc_net`.
- **Frontend Security Headers (`frontend/next.config.mjs`)**: `Content-Security-Policy` (`connect-src` scoped to API origin), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `X-Powered-By` disabled.
- **Credential Hygiene**: All LLM/connector secrets live strictly in server-side `.env` (never exposed to `NEXT_PUBLIC_*`). Gemini keys are sent via `x-goog-api-key` headers (never query URLs), and `app/core/logging.py` automatically redacts `AQ.*`, `AIza*`, `sk-*`, Bearer tokens, and `?key=` patterns from stdout and `/api/v1/monitor/logs`.

---

## 3. Measured Live Resource Footprint (Current POC)

Measured directly on your running Docker Desktop + RTX 4050 host with **`23,007` emails**, **`2,169` attachments**, **`2` enterprise documents**, and warm ONNX + GPU models:

| Component | Live RAM / VRAM Usage | Share of Host | Notes |
| :--- | :---: | :---: | :--- |
| `vespa-poc-vespa` (Vespa 8 + HNSW + ONNX) | **`4.24 GiB` RAM** | `36.8%` of Docker (`11.54 GiB`) | Includes JVM container, C++ proton search node, `bge-small-en-v1.5` ONNX, and 23k 384-dim float HNSW index (~`35 MB` raw vectors + HNSW graph overhead). |
| `vespa-poc-api` (FastAPI + LangGraph + FastEmbed) | **`527.5 MiB` RAM** | `4.5%` of Docker | Includes both warm ONNX sessions (`bge-small-en-v1.5` + `ms-marco-MiniLM-L-6-v2`) and `TTLCache`. |
| `vespa-poc-db` (PostgreSQL 16) | **`97.4 MiB` RAM** | `0.8%` of Docker | 23,007 emails + 2,169 attachments + indexes. |
| `vespa-poc-frontend` (Next.js 15 Standalone) | **`45.4 MiB` RAM** | `0.4%` of Docker | Production standalone Node 22 server (`240 kB` First Load JS). |
| **Total Docker Stack** | **`~4.91 GiB` RAM** | `42.5%` of Docker | Comfortable headroom (`>6.6 GiB` free inside Docker). |
| **Host Ollama (`qwen2.5:3b`, `num_ctx=8192`)** | **`2.40 GiB` VRAM** | `40%` of RTX 4050 (`6 GiB`) | **100% GPU offload**; warm responses in **`0.9 – 3.4 s`**. |

---

## 4. Hardware Requirements & Capacity Sizing Guide

### 4.1 Vector & Storage Memory Math (Planning Formula)
- **Unquantized `float32` 384-dim vector** (current POC): `384 × 4 bytes = 1.5 KB / doc` (+ ~`1.5x` HNSW graph links ≈ **`~2.3 KB / doc`** in RAM).
  - `23,000` docs ≈ `~53 MB` vector RAM (negligible vs Vespa's `~3.8 GiB` baseline JVM + ONNX footprint).
  - `500,000` docs ≈ `~1.15 GB` vector RAM (`float32`), or **`~575 MB`** with `bfloat16`, or **`~290 MB`** with `int8` quantization.
  - `2,000,000` docs/chunks ≈ `~4.6 GB` (`float32`), or **`~1.15 GB`** with `int8` quantization.
- **PostgreSQL Disk Sizing**: Average corporate email + metadata + extracted text ≈ `8–15 KB/row`. `1,000,000` emails ≈ `~12–18 GB` on disk (excluding raw binary blobs, which belong in S3/Azure Blob/MinIO).

### 4.2 Recommended Hardware Tiers

| Deployment Tier | Corpus Scale & Concurrency | CPU | System RAM | Disk (NVMe SSD) | GPU Requirement (Self-Hosted LLM) | Expected Latency |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| **Tier 1: Local Dev / POC** *(Current Setup)* | Up to `50k` emails/docs · `1–3` concurrent users | 6–12 vCPU | **16 GB host** (`10–12 GB` Docker) | 30 GB SSD | **6 GB VRAM GPU** (e.g., RTX 4050 / 3060) for `qwen2.5:3b` or `gemma3:4b` *(or Cloud API with 0 GPU)* | `1 – 4 s` end-to-end (`30–180 ms` Vespa) |
| **Tier 2: Department / Pilot Production** | `100k – 500k` emails/docs · `10–30` concurrent users | 16 vCPU | **32 – 64 GB RAM** (`16–32 GB` Vespa, `8 GB` Postgres, `4 GB` API replicas) | 250 GB NVMe + S3/Blob for raw binaries | **1× 24 GB VRAM GPU** (RTX 4090 / L4 / A10G) running vLLM/Ollama `qwen2.5:14b` or `llama3.3-8b` *(or managed Gemini / Azure OpenAI)* | `1 – 2.5 s` streaming TTFT `<400 ms` |
| **Tier 3: Enterprise Multi-Tenant Scale** | `1M – 10M+` emails/chunks · `100+` concurrent users | 32–64+ vCPU (multi-node) | **128 – 256 GB cluster RAM** (3× Vespa content nodes with `bfloat16`/`int8` + `redundancy=2`, HA Postgres Primary + Replica) | 1–2 TB NVMe RAID + Object Storage (S3/Azure Blob) | **2× L40S (48 GB) or H100 (80 GB)** via vLLM for `qwen2.5:72b` / `llama3.3:70b` + dedicated GPU TEI embedding pool *(or enterprise cloud LLM endpoints)* | `0.8 – 2.0 s` streaming TTFT `<250 ms` |

### 4.3 Production Infrastructure Recommendations (When Moving Off Single-Host Docker)
1. **Kubernetes / Container Orchestration**: Deploy `frontend` and `api` as horizontally autoscaled stateless Deployments (2+ replicas behind an Ingress/ALB with TLS termination).
2. **Managed PostgreSQL**: Use Azure Database for PostgreSQL / AWS RDS PostgreSQL with automated WAL backups, point-in-time recovery, and read replicas.
3. **Vespa High Availability**: Move to a 3-node Vespa content cluster (`redundancy=2`) with `tensor<bfloat16>(x[384])` or `tensor<int8>(x[384])` + `paged` attributes so search stays online during rolling updates or node failures.
4. **Async Worker Queue + Blob Storage**: Offload Microsoft Graph / Laserfiche syncs, OCR, and bulk embedding to Redis/ARQ or Temporal workers; store raw `.pdf`/`.docx`/`.xlsx` files in Azure Blob / AWS S3 / MinIO and keep only metadata + extracted text in PostgreSQL.
5. **Inference Gateway**: For 10+ concurrent enterprise users, replace single-host Ollama with **vLLM** (continuous batching, paged attention, OpenAI-compatible API — works out-of-the-box with our `ChatOpenAI` LangGraph adapter!) or enterprise cloud endpoints (Azure OpenAI / Vertex AI with VPC peering).
