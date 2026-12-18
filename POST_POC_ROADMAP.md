# Post-POC Production Roadmap & Engineering To-Dos (`vespa-poc`)

> **Document Purpose**: Structured backlog of engineering work intentionally deferred during the POC phase, prioritized by readiness for moving from local POC to an enterprise production system (**OneDrive, Outlook, Laserfiche, Exchange -> PostgreSQL -> Vespa Hybrid Search -> Agentic AI RAG Frontend**).
>
> Companion references: [`PROJECT_MEMORY.md`](./PROJECT_MEMORY.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md) | [`COMMAND_LOG.md`](./COMMAND_LOG.md)

---

## Priority Overview

| Priority | Category | Why Deferred in POC | Target Phase |
| :---: | :--- | :--- | :--- |
| **P0** | Authentication, RBAC & Document-Level ACLs | Local single-user POC; critical before any multi-user deployment. | Pre-Pilot / Staging |
| **P0** | Live Enterprise OAuth Connectors & Delta Sync Workers | POC uses Enron CSV + push/upload endpoints; production needs live Graph/Laserfiche polling. | Pre-Pilot / Staging |
| **P1** | Vespa Memory Optimization & Vector Quantization | `3k–23k` emails fit easily in `11.5 GiB` RAM; `100k–1M+` requires quantization & paging. | Scale-Up |
| **P1** | Database Migrations (Alembic) & Backup Strategy | POC uses `Base.metadata.create_all`; production needs versioned zero-downtime migrations. | Pre-Pilot / Staging |
| **P1** | Agentic RAG Enhancements (LLM Query Rewriting, Streaming SSE) | Deterministic query analyzer + non-streaming JSON works for POC; UI UX benefits from SSE streaming. | UI Integration |
| **P2** | Binary OCR, Long-Doc Chunking & Object Storage (S3/MinIO) | Pure-Python text extractors cover digital PDFs/DOCX/XLSX; scanned PDFs need OCR & blob storage. | Production Hardening |
| **P2** | Automated Testing (`pytest`), CI/CD & Production Observability | Manual smoke scripts verified POC; CI needs automated unit/integration/eval suites. | Production Hardening |
| **P3** | Optional MCP Server Wrapper | Not required before building our own Web UI; useful later to expose RAG to external AI clients. | Ecosystem Integration |

---

## P0 — Security, Auth & Document-Level ACLs

- [ ] **SSO / OIDC Authentication (Entra ID / Okta)**: Protect all FastAPI endpoints with JWT verification and fail-closed route guards.
- [ ] **Document-Level Permission Filtering (ACLs) in Vespa**:
  - Store `allowed_principals` (`array<string>` — user IDs / Entra ID security group IDs) on both `email.sd` and `doc.sd` (`indexing: attribute | summary`).
  - Enforce mandatory Vespa YQL ACL filter (`and allowed_principals contains "<user_or_group>"`) on every `/search` and `/rag/*` query so users can **never** retrieve emails or Laserfiche/OneDrive files they lack permission to view.
- [ ] **Secrets Management**: Move DB passwords, Graph client secrets, Laserfiche keys, and LLM API keys out of `.env` into Azure Key Vault / AWS Secrets Manager / Vault.
- [ ] **Strict CORS & Rate Limiting**: Lock down `CORSMiddleware` to production frontend origins and add per-user rate limiting on `/api/v1/rag/chat` and `/upload`.

---

## P0 — Live Enterprise Connectors & Background Sync Workers

- [ ] **Microsoft Graph Delta Connectors (Outlook, Exchange, OneDrive)**:
  - Implement OAuth2 client-credentials / delegated token refresh using `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`.
  - Poll `/users/{id}/mailFolders/.../messages/delta` and `/drives/{id}/root/delta` storing `deltaLink` cursors inside `ingestion_checkpoints`.
  - Handle soft/hard deletions in source systems by cascading deletes to Postgres and Vespa.
- [ ] **Laserfiche ECM Connector**:
  - Implement repository folder traversal, metadata template mapping, and document binary download using `LASERFICHE_BASE_URL` and `LASERFICHE_API_KEY`.
- [ ] **Dedicated Worker Queue (ARQ / Celery / Temporal + Redis or Postgres Outbox)**:
  - Move heavy ingestion, binary extraction, and Vespa embedding sync off FastAPI HTTP workers into resilient background workers with exponential backoff retries and dead-letter tracking.
- [ ] **Byte-Offset Checkpointing for Huge Local Files**:
  - Upgrade `ingestion_checkpoints` to track `last_byte_offset` when streaming 500k+ row archives so resuming at row `300,000` is O(1) instead of skipping prior CSV rows.

---

## P1 — Vespa Scaling, Vector Quantization & Multi-Node Readiness

- [ ] **Embedding Quantization (`bfloat16` or `int8` / Binary Hamming)**:
  - Currently `tensor<float>(x[384])` uses `1.5 KB`/doc in memory. Switching to `tensor<bfloat16>(x[384])` cuts vector RAM by **50%**, and `tensor<int8>(x[384])` / binary quantization cuts RAM by **75–96%** for 100k–1M+ emails.
- [ ] **Enable Vespa `paged` Attributes & Multi-Node Content Cluster**:
  - Add `paged` attribute option for large text/metadata attributes and scale `<content>` redundancy (`>= 2`) across multiple nodes in production.
- [ ] **Native Vespa `grouping` / `collapsefield` on `message_id`**:
  - Move folder-copy deduplication directly into Vespa YQL grouping (`all(group(message_id) ...)`) once corpus scales past 100k+ emails so top-K dedup requires zero oversampling in FastAPI.
- [ ] **GPU or Dedicated Embedding Service (Optional for High Throughput)**:
  - Current CPU ONNX inside Vespa runs at `~25.5 emails/sec` (`~2.2M emails/day`). For faster bulk backfills, enable GPU ONNX runtime in Vespa or run a dedicated GPU TEI (`text-embeddings-inference`) container.

---

## P1 — Database Hygiene & Migrations

- [ ] **Introduce Alembic Migrations**:
  - Replace startup `Base.metadata.create_all` with versioned Alembic migrations (`alembic revision --autogenerate`, `alembic upgrade head`).
- [ ] **PostgreSQL Full-Text & JSONB Indexing (Optional Hybrid Comparison)**:
  - Add GIN indexes on `emails.recipients_to` and `documents.doc_metadata` if running heavy relational filtering in Postgres.
- [ ] **Automated Backups & Retention**:
  - Schedule `pg_dump` / WAL archiving for `postgres_data` and verify Vespa feed replay from Postgres as disaster recovery (Postgres = source of truth).

---

## P1 — Agentic AI RAG & Frontend Integration Upgrades

- [ ] **Server-Sent Events (SSE) Streaming for `/api/v1/rag/chat`**:
  - Stream `agent_trace` steps (`planning...` -> `searching Vespa...` -> `found 5 citations...`) followed by token-by-token LLM answer streaming for responsive chat UI UX.
- [ ] **LLM-Driven Query Rewriting & Tool Calling**:
  - Strip conversational filler (`"Find emails with Warranty Deed..."` -> `"Warranty Deed"`) and let the LLM invoke structured Vespa tools dynamically (filter by date range, sender, folder, attachments, or follow up on email thread IDs).
- [ ] **Conversation Memory & Feedback Loop**:
  - Persist `chat_sessions`, `chat_messages`, and user thumbs-up/down citation feedback tables in PostgreSQL to measure RAG accuracy over time.
- [ ] **RAG Evaluation Harness**:
  - Build a golden Q&A eval set over Enron + sample docs measuring Recall@K, MRR, faithfulness, and citation precision across `bm25` vs `semantic` vs `hybrid`.

---

## P2 — Binary Attachments, OCR & Object Storage

- [ ] **Blob / Object Storage (S3 / Azure Blob / MinIO)**:
  - Store raw uploaded/fetched binary files (`.pdf`, `.docx`, `.xlsx`, `.msg`, images) in object storage and save `storage_uri` in `email_attachments` / `documents` so the UI can preview/download original files.
- [ ] **OCR for Scanned PDFs & Images**:
  - Add OCR fallback (`tesseract` / Azure Document Intelligence / Docling / Unstructured) when `pypdf` extracts 0 characters from scanned Laserfiche PDFs.
- [ ] **Parent-Child Document Chunking in Vespa**:
  - Store chunks linked to a `parent_document_id` (or use Vespa's native multi-vector `tensor<float>(chunk{}, x[384])`!) so long 100-page Laserfiche PDFs retain full semantic recall across every page.

---

## P2 — Testing, CI/CD & Production Observability

- [ ] **Automated Test Suite (`pytest` + `pytest-asyncio`)**:
  - Unit tests for Enron RFC-2822 parser, attachment extractors, chunker, dedup logic, and `query_analyzer`; integration tests against ephemeral Postgres + Vespa.
- [ ] **Prometheus / OpenTelemetry Export**:
  - Export `/api/v1/monitor/metrics` in Prometheus format + OTel traces across FastAPI -> Postgres -> Vespa -> LLM, and set `LOG_FORMAT=json` for centralized logging (Grafana Loki / ELK / Datadog).
- [ ] **Non-Root Container Hardening & Pinned Dependency Lockfile**:
  - Generate `requirements.lock` (or `uv.lock`) with hashes and add CI vulnerability scanning (`pip-audit`, Trivy).

---

## P3 — Optional MCP Server Wrapper (Post-UI / Ecosystem)

- [ ] **Do NOT build before your Web UI**: Your Next.js/React UI should call FastAPI REST/SSE directly (`POST /api/v1/rag/chat`, `GET /api/v1/connectors`, `POST /api/v1/connectors/{source}/upload`).
- [ ] **Add a Thin `FastMCP` Server Later (When Needed)**:
  - Expose existing backend services (`search_emails`, `rag_retrieve`, `get_email_detail`, `list_connectors`) over MCP (Streamable HTTP / stdio) **only when** you want external AI hosts (Claude Desktop, Cursor, Antigravity, VS Code Copilot) to query your Vespa + Postgres knowledge base directly.
  - Conversely, evaluate consuming *external* MCP servers (e.g., official Microsoft 365 MCP) inside your Agentic RAG orchestrator if you want live ad-hoc lookups without syncing everything upfront.
