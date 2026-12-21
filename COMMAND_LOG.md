# Vespa + PostgreSQL POC — Developer Commands Manual & Execution Audit Log

> **Document Purpose**: Two-in-one engineering reference for `vespa-poc`:
> 1. **Part 1 — Developer Commands Manual**: Day-to-day operational commands for Docker, Vespa, PostgreSQL, ingestion, search, and troubleshooting — explaining **what each command does** and **why it is used**.
> 2. **Part 2 — Chronological Execution Audit Log**: Exact audit trail of every command executed across Phases 1–3 (foreground, background, and container-internal), updated continuously alongside [`PROJECT_MEMORY.md`](./PROJECT_MEMORY.md).

## Table of Contents
- [Part 1 — Developer Commands Manual](#part-1--developer-commands-manual)
  - [1. Docker Stack Lifecycle](#1-docker-stack-lifecycle)
  - [2. Vespa Engine & Schema Operations](#2-vespa-engine--schema-operations)
  - [3. PostgreSQL Operations](#3-postgresql-operations)
  - [4. Incremental Dataset Ingestion & Vespa Sync](#4-incremental-dataset-ingestion--vespa-sync)
  - [5. FastAPI Health, CRUD & Search Testing](#5-fastapi-health-crud--search-testing)
  - [6. Frontend (Next.js 15) Developer Commands](#6-frontend-nextjs-15-developer-commands)
  - [7. Troubleshooting Quick Playbook](#7-troubleshooting-quick-playbook)
- [Part 2 — Chronological Execution Audit Log](#part-2--chronological-execution-audit-log)

---

# Part 1 — Developer Commands Manual

All commands assume your terminal is in `c:\Users\GOKUL\Desktop\work\XECTEC\email-chat(RAG)\vespa-poc` (Windows PowerShell 5.1).

## 1. Docker Stack Lifecycle

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `docker compose up -d --build --wait` | **Primary startup / deploy command.** Rebuilds the FastAPI image if Python code changed, starts `db` and `vespa`, runs the one-shot `vespa-init` container to deploy Vespa schemas, and blocks until all services pass their healthchecks (`--wait`). |
| `docker compose up -d --wait api` | **Fast API-only recreate.** Rebuilds/restarts only `vespa-poc-api` without restarting PostgreSQL or Vespa (saves ~1 minute of Vespa JVM boot time during Python code edits). |
| `docker compose ps -a` | **Inspect container health & ports.** Shows all services including exited one-shot containers (`vespa-poc-vespa-init` should show `Exited (0)`). |
| `docker compose logs -f api` | **Stream FastAPI logs.** Shows startup DB schema init, incoming HTTP requests, and Python tracebacks in real time. |
| `docker compose logs -f vespa` | **Stream Vespa container logs.** Used when diagnosing JVM startup, memory pressure, or content-node issues. |
| `docker compose logs vespa-init` | **Inspect schema deployment output.** Shows the exact JSON response from Vespa's `/prepareandactivate` endpoint (session ID, warnings, or schema validation errors). |
| `docker stats --no-stream vespa-poc-db vespa-poc-vespa vespa-poc-api` | **Monitor resource footprint.** Checks CPU/RAM per container (essential with Vespa, which consumes ~2.5 GB RAM even at idle). |
| `docker compose down` | **Graceful stop (safe).** Stops and removes containers and the bridge network while **preserving** `postgres_data`, `vespa_data`, and `enron_data` volumes. |
| `docker compose down -v` | **Full destructive reset.** Stops containers **and deletes all named volumes** (wipes Postgres tables, Vespa index, and staged CSV). Use only when you want a completely blank slate. |

---

## 2. Vespa Engine & Schema Operations

> **Key Vespa Architecture Concept**: Vespa runs **two distinct HTTP ports**:
> - **`:19071` (Config Server)**: Always boots first; accepts schema/app deployments (`/application/v2/...`).
> - **`:8080` (Query & Document Container)**: Only opens *after* a valid application package (`services.xml` + `schemas/*.sd`) is deployed.

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `docker compose run --rm vespa-init` | **Hot-redeploy Vespa schemas.** Zips `vespa/app/` (`services.xml`, `doc.sd`, `email.sd`), POSTs it to `:19071/application/v2/tenant/default/prepareandactivate`, and waits for `:8080` to report `"up"`. Run this every time you edit a `.sd` schema file — no need to restart Postgres or Vespa. |
| `Invoke-RestMethod http://localhost:19071/state/v1/health` | **Check Vespa Config Server health.** Verifies the control plane is `"up"` and ready to accept schema deployments. |
| `Invoke-RestMethod http://localhost:8080/state/v1/health` | **Check Vespa Query/Document Container health.** Verifies the data plane is `"up"` and serving `/search/` and `/document/v1/` requests. |
| `docker compose exec -T vespa /opt/vespa/bin/vespa-print-default version` | **Check exact Vespa Engine version.** Prints the installed Vespa runtime version (currently `8.804.15`) for reproducibility and upgrade audits. |
| `docker compose exec -T vespa /opt/vespa/bin/vespa-logfmt -N -l error,warning /opt/vespa/logs/vespa/vespa.log \| Select-Object -Last 30` | **Inspect Vespa internal errors/warnings.** `vespa-logfmt` parses `/opt/vespa/logs/vespa/vespa.log` into human-readable lines (always pass the log file path so it doesn't wait on stdin). |
| `(Invoke-RestMethod 'http://localhost:8080/search/?yql=select+id+from+email+where+true&hits=0').root.fields.totalCount` | **Count total indexed emails directly in Vespa.** Fast parity check against PostgreSQL (`hits=0` returns only `totalCount` without transferring document payloads). |
| `(Invoke-RestMethod 'http://localhost:8080/search/?yql=select+id+from+doc+where+true&hits=0').root.fields.totalCount` | **Count total indexed generic documents (`doc` schema) in Vespa.** |
| `Invoke-RestMethod 'http://localhost:8080/search/?yql=select+*+from+email+where+userQuery()&query=california&ranking.profile=bm25&hits=3' \| ConvertTo-Json -Depth 5` | **Run raw YQL query directly against Vespa.** Bypasses FastAPI to debug Vespa ranking scores, match features, or YQL syntax directly. |
| `Invoke-RestMethod 'http://localhost:8080/document/v1/poc/email/docid/<UUID>' \| ConvertTo-Json -Depth 5` | **Fetch a single indexed document from Vespa by Postgres UUID.** Confirms exact stored fields (`subject`, `body`, `attachment_names`, `sent_at`) inside Vespa's content node. |
| `Invoke-WebRequest -UseBasicParsing -Method Delete 'http://localhost:8080/document/v1/poc/email/docid/<UUID>'` | **Delete a single document directly from Vespa.** Useful for manual cleanup or testing out-of-sync reconciliation. |
| `Invoke-RestMethod 'http://localhost:19071/application/v2/tenant/default/application/default/environment/prod/region/default/instance/default'` | **Inspect active Vespa application generation.** Shows the active deployment generation number and config server metadata. |

---

## 3. PostgreSQL Operations

> **Host Connection**: Exposed on **`localhost:5433`** (`db: vespa_poc`, `user: vespa_user`, `pass: vespa_password`) so GUI tools like DBeaver / pgAdmin can connect without colliding with host port `5432`.

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `docker compose exec db psql -U vespa_user -d vespa_poc` | **Open interactive `psql` shell.** Run ad-hoc SQL queries directly inside the PostgreSQL container. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "\dt"` | **List all tables.** Verifies schema bootstrap (`documents`, `emails`, `email_attachments`, `ingestion_checkpoints`). |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "\d emails"` | **Inspect table columns & indexes.** Verifies column types (`UUID`, `JSONB`, `TIMESTAMPTZ`), unique constraints, and B-tree indexes. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SELECT count(*) AS total, count(*) FILTER (WHERE vespa_synced) AS synced, count(*) FILTER (WHERE NOT vespa_synced) AS unsynced FROM emails;"` | **Audit Postgres <-> Vespa sync state.** Instantly shows whether any Postgres emails are waiting to be pushed to Vespa. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SELECT attachment_kind, count(*) FROM email_attachments GROUP BY attachment_kind;"` | **Audit extracted attachments breakdown.** Distinguishes real `mime_payload` attachments from Enron `inline_reference` markers. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SELECT * FROM ingestion_checkpoints;"` | **Inspect incremental ingestion cursor.** Shows `last_row_index`, cumulative counts, `status`, and any `last_error`. |
| `docker compose exec -T db psql -U vespa_user -d vespa_poc -c "UPDATE emails SET vespa_synced = FALSE;"` | **Force a full re-index into Vespa.** Marks all Postgres emails dirty so `/api/v1/vespa/emails/sync` re-feeds everything (useful after changing Vespa schema fields or adding embeddings in Phase 4). |

---

## 4. Incremental Dataset Ingestion & Vespa Sync

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `docker cp "enron email dataset\emails.csv" vespa-poc-api:/data/enron/emails.csv` | **Stage local Enron CSV into the `enron_data` Docker volume.** Needed once (or after `docker compose down -v`). Uses native Linux ext4 inside Docker to avoid Windows WSL2 bind-mount `Errno 5` I/O errors and maximize streaming speed. |
| `Invoke-RestMethod -Method Post 'http://localhost:8000/api/v1/emails/ingest/enron?limit=2000&chunk_size=250&sync_to_vespa=true'` | **Ingest next incremental batch via HTTP API.** Resumes automatically from `ingestion_checkpoints.last_row_index`, bulk-inserts `2,000` emails + attachments into Postgres (`ON CONFLICT DO NOTHING`), and immediately syncs them into Vespa. |
| `docker compose exec api python scripts/ingest_enron.py --limit 10000 --chunk-size 500 --sync` | **Bulk incremental ingestion via CLI.** Better than HTTP for large batches (`10k–50k+` rows) since it avoids HTTP client timeouts and runs directly inside the container. |
| `Invoke-RestMethod -Method Post 'http://localhost:8000/api/v1/vespa/emails/sync?limit=2000&concurrency=16'` | **Sync unsynced Postgres emails into Vespa independently.** Decouples DB ingestion from Vespa indexing; feeds up to `2,000` unsynced rows concurrently across 16 pooled HTTP workers. |
| `Invoke-RestMethod http://localhost:8000/api/v1/emails/checkpoint` | **Check incremental ingestion cursor via API.** Quick JSON check of how many rows have been ingested so far. |
| `Invoke-RestMethod http://localhost:8000/api/v1/emails/stats` | **Dataset & sync dashboard summary.** Returns total emails, synced/unsynced counts, attachment counts, date span, top 10 senders, and checkpoint state. |

---

## 5. FastAPI Health, CRUD & Search Testing

> **Windows PowerShell 5.1 Tip**: Prefer `Invoke-RestMethod` for JSON APIs. When using `Invoke-WebRequest` (e.g., to inspect HTTP status codes on `DELETE 204` or `/docs`), **always pass `-UseBasicParsing`** so PowerShell 5.1 does not stall initializing the legacy IE HTML parser.

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `Invoke-RestMethod http://localhost:8000/health` | **API liveness check.** Confirms FastAPI is responding and shows configured `vespa_url`. |
| `Invoke-RestMethod http://localhost:8000/health/db` | **PostgreSQL readiness check.** Runs `SELECT current_database(), version()` and reports DB latency in ms. |
| `Invoke-RestMethod http://localhost:8000/health/vespa` | **End-to-end Vespa readiness check.** Checks both `:19071` (config) and `:8080` (query) from inside the FastAPI container over the Docker network. |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=forecast+california&ranking=bm25&limit=5' \| ConvertTo-Json -Depth 5` | **BM25 lexical search across Enron emails.** Searches `subject`, `body`, `attachment_names`, and `attachment_text` using weighted BM25 ranking. |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=property+deed+amendment&has_attachments=true&ranking=hybrid' \| ConvertTo-Json -Depth 5` | **Hybrid (BM25 + HNSW Vector RRF) attachment-filtered search.** Combines 384-dim `bge_small` semantic similarity + weighted BM25 via Reciprocal Rank Fusion with exact `has_attachments` filtering. |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=offsite+retreat&ranking=semantic&limit=5' \| ConvertTo-Json -Depth 5` | **Pure Semantic (HNSW Vector) search.** Finds conceptually similar emails even when exact keywords are absent. |
| `Invoke-RestMethod -Method Post http://localhost:8000/api/v1/rag/retrieve -ContentType 'application/json' -Body (@{query='California power forecast'; mode='hybrid'; sources=@('email','doc'); top_k=5} \| ConvertTo-Json) \| ConvertTo-Json -Depth 5` | **Unified multi-source Agentic RAG retrieval.** Queries both Vespa `email` and `doc` schemas in parallel and returns citation-tagged (`C1`, `C2`, ...) passages ready for LLM grounding. |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=power&ranking=recency_bm25&mailbox=allen-p&limit=5' \| ConvertTo-Json -Depth 5` | **Recency-boosted scoped search.** Combines BM25 relevance with `sent_at` recency scoring, restricted to a single mailbox (`allen-p`). |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/emails?has_attachments=true&limit=5'` | **Query PostgreSQL emails directly.** Supports SQL filters (`sender`, `mailbox`, `folder`, `has_attachments`, `vespa_synced`, `q` `ILIKE`) to compare Postgres results against Vespa. |
| `Invoke-RestMethod "http://localhost:8000/api/v1/emails/<EMAIL_UUID>" \| ConvertTo-Json -Depth 5` | **Inspect full email + attachments from Postgres.** Returns complete headers, full body, and all linked `email_attachments` rows. |
| `Invoke-RestMethod http://localhost:8000/api/v1/connectors \| ConvertTo-Json -Depth 4` | **Inspect enterprise connector registry.** Lists `enron_csv`, `outlook`, `exchange`, `onedrive`, and `laserfiche` with config status, required env vars, and Postgres/Vespa counts. |
| `Invoke-RestMethod -Method Post http://localhost:8000/api/v1/rag/chat -ContentType 'application/json' -Body (@{question='What are our Western power compliance rules and California tariff limits?'; mode='hybrid'; top_k=4} \| ConvertTo-Json) \| ConvertTo-Json -Depth 5` | **Run Agentic AI RAG chat.** Auto-infers Vespa filters, executes deduplicated hybrid retrieval across `email` + `doc`, and returns a grounded `[C#]`-cited answer with full `agent_trace`. |
| `curl.exe -F "file=@sample.pdf" -F "title=Policy PDF" -F "sync_to_vespa=true" http://localhost:8000/api/v1/connectors/laserfiche/upload` | **Upload a real binary PDF/DOCX/XLSX/EML file via connector.** Extracts text (`pypdf`/`python-docx`/`openpyxl`), chunks long docs, saves to Postgres, and HNSW-embeds into Vespa. |
| `Invoke-RestMethod http://localhost:8000/api/v1/monitor/metrics \| ConvertTo-Json -Depth 5` | **Inspect live backend HTTP metrics & dependencies.** Shows uptime, per-route request counts, avg/max latencies, error rate, and live Postgres/Vespa health. |
| `Invoke-RestMethod 'http://localhost:8000/api/v1/monitor/logs?level=ERROR&limit=25' \| ConvertTo-Json -Depth 4` | **Query recent structured backend logs via API.** Filter by `level`, `logger_contains`, or `request_id` (`X-Request-ID`) directly from PowerShell or Swagger UI. |
| `(Invoke-WebRequest -UseBasicParsing http://localhost:8000/docs).StatusCode` | **Verify Swagger OpenAPI UI.** Returns `200`; open `http://localhost:8000/docs` in a browser for interactive point-and-click testing. |

---

## 6. Frontend (Next.js 15) Developer Commands

| Command | Purpose & Why It Is Used |
| :--- | :--- |
| `npm --prefix frontend install` | **Install frontend dependencies.** Installs Next.js 15, React 19, Tailwind CSS v4, TanStack Query v5, Zustand v5, Axios, and `lucide-react` inside `frontend/`. |
| `docker compose up -d --build --wait frontend` | **Rebuild & restart only the Dockerized Next.js UI container.** Rebuilds `vespa-poc-frontend` (`node:22-alpine` standalone) on port `3000` without restarting Postgres, Vespa, or FastAPI. |
| `npm --prefix frontend run dev` | **Start local Next.js hot-reload dev server on `http://localhost:3000`** *(stop `vespa-poc-frontend` first if running in Docker to free port 3000)*. |
| `npm --prefix frontend run typecheck` | **Run strict TypeScript check (`tsc --noEmit`).** Catches type mismatches across adapters, hooks, stores, and UI components before build time. |
| `npm --prefix frontend run lint` | **Run ESLint (`next lint`).** Enforces React Hooks rules, accessibility checks, and Next.js best practices. |
| `npm --prefix frontend run build` | **Verify production build & bundle size.** Compiles App Router pages, checks types/lint, fetches `next/font/google`, and outputs First Load JS sizes. |
| `npm --prefix frontend audit --omit=dev` | **Audit production npm dependencies.** Checks runtime packages for known CVEs before releases. |
| `Invoke-RestMethod http://localhost:3000/api/health` | **Check Next.js frontend health endpoint.** Returns minimal `{ status, service, timestampUtc }` with `Cache-Control: no-store`. |

---

## 7. Troubleshooting Quick Playbook

| Symptom | Diagnostic Command | Root Cause & Fix |
| :--- | :--- | :--- |
| **`localhost:8080` refuses connections** | `docker compose logs vespa-init` | Vespa `:8080` does not open until an app package is deployed. Run `docker compose run --rm vespa-init` and check for schema validation errors. |
| **Vespa deploy fails with HTTP `400`** | `docker compose logs vespa-init` | Invalid `.sd` or `services.xml` syntax (e.g., naming a schema `document`, which is reserved). Fix under `vespa/app/` and re-run `docker compose run --rm vespa-init`. |
| **Vespa container OOM / keeps restarting** | `docker stats --no-stream` / `docker info --format '{{.MemTotal}}'` | Vespa needs at least ~4 GB RAM allocated to Docker Desktop (~2.5 GB resident). Increase Docker Desktop memory limit if below 4 GB. |
| **`Bind for 0.0.0.0:5432 failed`** | `docker ps` | Another Postgres instance owns `5432`. Keep `POSTGRES_HOST_PORT=5433` in `.env` (or change to another free port). |
| **`Errno 5: Input/output error` or `locked a portion of the file` on `emails.csv`** | `docker compose logs --tail=50 api` | Another Windows app (Excel, editor, archive tool) has locked `emails.csv`, or WSL2 bind-mount choked on the 1.36 GB file. Close the locking app and stage into `enron_data` with `docker cp`. |
| **PowerShell `Invoke-WebRequest` hangs on `DELETE 204`** | N/A | Windows PowerShell 5.1 invokes the IE DOM parser by default. Always pass `-UseBasicParsing` or use `Invoke-RestMethod`. |

---

# Part 2 — Chronological Execution Audit Log

> Exact record of every command run during development (including background tasks and failed diagnostic runs that led to fixes).

## Conventions & Execution Contexts

| Context Tag | Description |
| :--- | :--- |
| **Host PowerShell** | Windows PowerShell 5.1 running on the host (Docker CLI/daemon & host-to-container HTTP calls). |
| **Sandboxed PowerShell** | Restricted workspace-local Windows PowerShell 5.1 (no network / external host access). |
| **Background Task** | Long-running command executed asynchronously (image pulls, builds, large copies, batch ingestion). |
| **Container Internal** | Commands executed automatically inside Docker containers (`Dockerfile`, `docker-compose.yml` entrypoints, init containers, healthchecks, or `docker compose exec`). |

---

## Executive Summary of Phases

| Phase | Scope | Commands Logged | Status |
| :--- | :--- | :---: | :--- |
| **Phase 1** | Environment Audit, FastAPI + PostgreSQL Docker Stack & CRUD Verification | `#01 – #09` | Passed |
| **Phase 2** | Vespa Engine (`8.804.15`) Docker Setup, Schema Deployment & Sync/Search | `#10 – #17` | Passed |
| **Phase 3** | Enron Dataset (`1.36 GB`) Incremental Ingestion, Attachments & Vespa Email Sync | `#18 – #30` | Passed |
| **Phase 4** | Hybrid HNSW Vector Search (`bge-small-en-v1.5`), RRF & Unified RAG Retrieval | `#31 – #36` | Passed |
| **Phase 5** | `message_id` Dedup, Binary Extractors, Enterprise Connectors & Agentic RAG Chat | `#37 – #38` | Passed |

---

## Phase 1 — Environment Audit & FastAPI + PostgreSQL Docker Setup (2026-12-17)

### `#01` Workspace & Docker CLI Discovery
- **Context**: Sandboxed PowerShell
- **Command**:
  ```powershell
  Get-ChildItem -Force; docker --version; docker compose version
  ```
- **Result**: `Exit 1` — Workspace empty; `Docker version 29.9.3, build 5457199` detected. `docker compose` failed inside sandbox due to `Access is denied` reading `C:\Users\GOKUL\.docker\config.json`.

### `#02` Docker Compose Version & Active Host Containers Audit
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker compose version; docker ps
  ```
- **Result**: `Exit 0` — `Docker Compose version v5.7.1`. Discovered pre-existing containers occupying host ports `5432` (`email-chat-poc-db-1`) and `6379` (`email-chat-poc-redis-1`). Informed decision to map `vespa-poc-db` to host port **`5433:5432`**.

### `#03` Host Listening Port Check
- **Context**: Sandboxed PowerShell · **Background Task** (`8s`)
- **Command**:
  ```powershell
  Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -in @(5432, 5433, 8000, 8001, 8080, 19071) } |
    Select-Object LocalAddress, LocalPort, OwningProcess |
    Format-Table -AutoSize
  ```
- **Result**: `Exit 0` — No conflicting listeners on planned ports `5433`, `8000`, `8080`, or `19071`.

### `#04` Initial Stack Build & Startup (PostgreSQL + FastAPI)
- **Context**: Host PowerShell · **Background Task** (`1m 11s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait
  ```
- **Container-Internal Commands Executed Automatically**:
  - Image build (`Dockerfile`):
    ```sh
    pip install --upgrade pip && pip install -r requirements.txt
    adduser --disabled-password --gecos "" appuser && chown -R appuser:appuser /app
    ```
  - `vespa-poc-db` healthcheck:
    ```sh
    pg_isready -U vespa_user -d vespa_poc
    ```
  - `vespa-poc-api` entrypoint & healthcheck:
    ```sh
    uvicorn app.main:app --host 0.0.0.0 --port 8000
    python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"
    ```
- **Result**: `Exit 0` — Pulled `postgres:16-alpine` & `python:3.12-slim`, installed resolved Python dependencies (`fastapi 0.168.2`, `uvicorn 0.58.0`, `sqlalchemy 2.1.10`, `asyncpg 0.32.0`, `pydantic 2.14.4`, `httpx 0.29.0`), both containers reached `healthy`.

### `#05` Container Status & PostgreSQL Schema Inspection
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-db`)
- **Command**:
  ```powershell
  docker compose ps; docker compose exec -T db psql -U vespa_user -d vespa_poc -c "\dt" -c "\d documents"
  ```
- **Result**: `Exit 0` — Confirmed `vespa-poc-db` (`5433->5432`) and `vespa-poc-api` (`8000->8000`) `healthy`; verified `public.documents` table and 4 indexes (`documents_pkey`, `ix_documents_source`, `ix_documents_title`, `ix_documents_vespa_synced`).

### `#06` Sandboxed Localhost Health Probe (Expected Block)
- **Context**: Sandboxed PowerShell · **Background Task** (Cancelled)
- **Command**:
  ```powershell
  Invoke-RestMethod -Uri http://localhost:8000/health | ConvertTo-Json -Depth 5
  ```
- **Result**: Cancelled — Sandbox network isolation blocked reaching Docker host port `8000`; subsequent HTTP verification moved to Host PowerShell.

### `#07` Phase 1 Live API Health & CRUD Smoke Test
- **Context**: Host PowerShell · **Background Task** (Cancelled after Step 6 hang)
- **Command**:
  ```powershell
  $ErrorActionPreference = 'Stop'
  Invoke-RestMethod -Uri http://localhost:8000/health | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri http://localhost:8000/health/db | ConvertTo-Json -Compress
  $body = @{
    title = 'Vespa Postgres POC Smoke Test'
    content = 'Initial document verifying FastAPI to PostgreSQL persistence in Docker.'
    source = 'email'
    doc_metadata = @{ thread_id = 'thr-001'; tags = @('poc', 'vespa') }
  } | ConvertTo-Json -Depth 4
  $created = Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/v1/documents -ContentType 'application/json' -Body $body
  Invoke-RestMethod -Uri http://localhost:8000/api/v1/documents | ConvertTo-Json -Compress -Depth 4
  $patch = @{ title = 'Vespa Postgres POC Smoke Test (Updated)' } | ConvertTo-Json
  Invoke-RestMethod -Method Patch -Uri "http://localhost:8000/api/v1/documents/$($created.id)" -ContentType 'application/json' -Body $patch | ConvertTo-Json -Compress -Depth 4
  Invoke-WebRequest -Method Delete -Uri "http://localhost:8000/api/v1/documents/$($created.id)" | Select-Object StatusCode
  ```
- **Result**: Steps 1–5 succeeded (`GET /health` `200`, `GET /health/db` `200` at `3.9 ms` on `PostgreSQL 16.16`, `POST` `201`, `GET` `200`, `PATCH` `200`). Step 6 executed the HTTP `204` delete on the server, then hung client-side because Windows PowerShell 5.1 `Invoke-WebRequest` invoked the IE DOM parser without `-UseBasicParsing`.

### `#08` Post-Delete 404 Confirmation
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $id = '8b676595-dba8-46dc-b91d-e26425daf4a3'
  Invoke-RestMethod -Uri "http://localhost:8000/api/v1/documents/$id" | ConvertTo-Json -Compress -Depth 4
  ```
- **Result**: `Exit 1` (expected HTTP `404 Not Found`: `{"detail":"Document not found"}`) — Confirmed Step 6 deletion from `#07` persisted in PostgreSQL.

### `#09` Root, Post-Delete List, OpenAPI Docs & API Log Check
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $ErrorActionPreference = 'Stop'
  Invoke-RestMethod -Uri http://localhost:8000/ | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri http://localhost:8000/api/v1/documents | ConvertTo-Json -Compress
  (Invoke-WebRequest -UseBasicParsing -Uri http://localhost:8000/docs).StatusCode
  docker compose logs --tail=25 api
  ```
- **Result**: `Exit 0` — `/` returned service links, `/api/v1/documents` returned `total: 0`, `/docs` returned `200`, and API logs were clean.

---

## Phase 2 — Vespa Engine Docker Integration & Schema Deployment (2026-12-17)

### `#10` Docker Desktop CPU/RAM Capacity & Port Check
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker info --format 'CPUs: {{.NCPU}}, MemBytes: {{.MemTotal}}';
  docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
  ```
- **Result**: `Exit 0` — `12 CPUs`, `12,393,312,256 bytes` (`11.54 GiB` RAM) available; ports `8080` and `19071` free.

### `#11` First Vespa Stack Pull, Boot & Schema Deployment Attempt
- **Context**: Host PowerShell · **Background Task** (`1m 55s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait
  ```
- **Container-Internal Commands Executed Automatically**:
  - `vespa-poc-vespa` healthcheck:
    ```sh
    curl -fsS http://127.0.0.1:19071/state/v1/health | grep -q '"code" : "up"' ||
    curl -fsS http://127.0.0.1:19071/state/v1/health | grep -q '"code":"up"'
    ```
  - `vespa-poc-vespa-init` one-shot deployment:
    ```sh
    python /vespa/deploy.py
    ```
- **Result**: `Exit 1` — `vespaengine/vespa` pulled and started to `healthy` on `:19071`, then `vespa-init` exited `1`.

### `#12` Vespa Deployment Failure Diagnostic
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker compose logs vespa-init
  ```
- **Result**: `Exit 0` — Captured Vespa HTTP `400 INVALID_APPLICATION_PACKAGE`: `"Document type 'document' cannot inherit itself"` (`document` is Vespa's reserved base type).

### `#13` Remove Reserved-Name Vespa Schema File
- **Context**: Sandboxed PowerShell
- **Command**:
  ```powershell
  Remove-Item -Force "vespa\app\schemas\document.sd"
  ```
- **Result**: `Exit 0` — Replaced with `vespa/app/schemas/doc.sd` (`schema doc`).

### `#14` Redeploy Renamed Vespa `doc` Schema & Start Stack
- **Context**: Host PowerShell · **Background Task** (`1m 05s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait
  ```
- **Result**: `Exit 0` — `vespa-init` activated Session 3, waited ~50s for Vespa `:8080/state/v1/health` to report `"up"`, exited `0`; `db`, `vespa`, and `api` all reached `healthy`.

### `#15` Container Status, Deploy Logs & Vespa Engine Version Check
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-vespa`)
- **Command**:
  ```powershell
  docker compose ps -a;
  docker compose logs vespa-init;
  docker compose exec -T vespa /opt/vespa/bin/vespa-print-default version
  ```
- **Result**: `Exit 0` — Confirmed Vespa engine version **`8.804.15`** and Session 3 activation with zero restart/refeed warnings.

### `#16` Phase 2 End-to-End Postgres-to-Vespa Sync & BM25 Search Verification
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $ErrorActionPreference = 'Stop'
  Invoke-RestMethod http://localhost:8000/health/vespa | ConvertTo-Json -Compress
  Invoke-RestMethod http://localhost:8000/health/db | ConvertTo-Json -Compress
  $d1 = Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/v1/documents -ContentType 'application/json' -Body (@{
    title = 'Vespa Hybrid Search Architecture'
    content = 'Vespa combines BM25 lexical scoring with HNSW vector search for low-latency RAG retrieval.'
    source = 'email'
    doc_metadata = @{ thread_id = 'thr-101'; priority = 'high' }
  } | ConvertTo-Json -Depth 4)
  $d2 = Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/v1/documents -ContentType 'application/json' -Body (@{
    title = 'PostgreSQL Source of Truth Notes'
    content = 'PostgreSQL stores relational metadata, transactions, and sync flags for search pipelines.'
    source = 'note'
    doc_metadata = @{ category = 'db'; team = 'backend' }
  } | ConvertTo-Json -Depth 4)
  Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/v1/vespa/sync | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri "http://localhost:8000/api/v1/documents/$($d1.id)"
  Invoke-RestMethod -Uri 'http://localhost:8000/api/v1/vespa/search?q=vespa+hybrid+search&ranking=bm25' | ConvertTo-Json -Compress -Depth 5
  Invoke-RestMethod -Uri 'http://localhost:8000/api/v1/vespa/search?q=search&source=note' | ConvertTo-Json -Compress -Depth 5
  Invoke-RestMethod -Method Patch -Uri "http://localhost:8000/api/v1/documents/$($d1.id)" -ContentType 'application/json' -Body (@{ title = 'Vespa Hybrid Search Architecture v2' } | ConvertTo-Json)
  Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/v1/vespa/sync/$($d1.id)" | ConvertTo-Json -Compress
  (Invoke-WebRequest -UseBasicParsing -Method Delete -Uri "http://localhost:8000/api/v1/documents/$($d1.id)").StatusCode
  (Invoke-WebRequest -UseBasicParsing -Method Delete -Uri "http://localhost:8000/api/v1/documents/$($d2.id)").StatusCode
  Invoke-RestMethod -Uri http://localhost:8000/api/v1/documents | ConvertTo-Json -Compress
  Invoke-RestMethod -Uri 'http://localhost:8000/api/v1/vespa/search?q=vespa' | ConvertTo-Json -Compress
  ```
- **Result**: `Exit 0` — All 9 stages passed (`vespa_synced` flipped `false -> true`, BM25 scored #1 `2.56` vs #2 `0.19`, `source=note` filter `35.03 ms`, cascade delete left `0` docs in both stores).

### `#17` Container Memory & CPU Baseline Snapshot
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' vespa-poc-db vespa-poc-vespa vespa-poc-api
  ```
- **Result**: `Exit 0` — `vespa-poc-db`: `36.98 MiB` (`0.31%`), `vespa-poc-api`: `64.40 MiB` (`0.54%`), `vespa-poc-vespa`: `2.457 GiB` (`21.29%`).

---

## Phase 3 — Incremental Enron Ingestion, Attachments & Vespa Email Sync (2026-12-17)

### `#18` Enron Dataset File Size Inspection
- **Context**: Sandboxed PowerShell
- **Command**:
  ```powershell
  Get-Item "enron email dataset\emails.csv" |
    Select-Object Name, Length, @{Name='SizeMB';Expression={[math]::Round($_.Length/1MB,2)}}
  ```
- **Result**: `Exit 0` — `emails.csv` is `1,426,122,219 bytes` (`1,360.06 MB`). Excluded from `.dockerignore` & `.gitignore`.

### `#19` Enron CSV Header & Sample Row Preview
- **Context**: Sandboxed PowerShell
- **Command**:
  ```powershell
  Get-Content -Path "enron email dataset\emails.csv" -TotalCount 50
  ```
- **Result**: `Exit 0` — Verified Kaggle Enron format: `"file","message"` with RFC-2822 headers (`Message-ID`, `Date`, `From`, `To`, `Subject`, `X-Folder`, `X-FileName`, etc.).

### `#20` Attachment Pattern Scan Across First 5,000 Enron Rows
- **Context**: Sandboxed PowerShell (Host Python)
- **Command**:
  ```powershell
  python -c "import csv, email, re; csv.field_size_limit(10**7); f=open(r'enron email dataset\emails.csv', encoding='utf-8', errors='replace'); r=csv.DictReader(f); mp=0; cd=0; inline=0; samples=[];
  for i,row in enumerate(r):
   if i>=5000: break
   msg=email.message_from_string(row['message'])
   if msg.is_multipart(): mp+=1
   if 'Content-Disposition' in row['message']: cd+=1
   m=re.findall(r'<<\s*File:\s*([^>]+?)>>', row['message'])
   if m:
    inline+=1
    if len(samples)<3: samples.append((i, row['file'], m))
  print(f'Scanned 5000 rows -> multipart={mp}, content_disposition={cd}, inline_file_refs={inline}, samples={samples}')"
  ```
- **Result**: `Exit 0` — `multipart=0`, `content_disposition=4`, `inline_file_refs=59` (e.g., `Summary of 10-15-01 Comments.doc`, `Special Warranty\n     Deed (AllenAgape).DOC`). Informed dual-mode attachment extractor (`mime_payload` + `inline_reference`).

### `#21` Rebuild API & Deploy Vespa `email.sd` Schema
- **Context**: Host PowerShell · **Background Task** (`17s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait
  ```
- **Result**: `Exit 0` — Docker build context stayed at **`61.23 kB`**, `vespa-init` activated Session 5 (`doc.sd` + `email.sd`), all services `healthy`.

### `#22` Verify Vespa Session 5 & New PostgreSQL Tables
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-db`)
- **Command**:
  ```powershell
  docker compose logs vespa-init;
  docker compose exec -T db psql -U vespa_user -d vespa_poc -c "\dt"
  ```
- **Result**: `Exit 0` — Confirmed Vespa Session 5 activation and 4 tables in `vespa_poc`: `documents`, `emails`, `email_attachments`, `ingestion_checkpoints`.

### `#23` Initial Enron Incremental Batch Attempt (Bind-Mount I/O Failure)
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/emails/ingest/enron?limit=1500&chunk_size=250&sync_to_vespa=true' | ConvertTo-Json -Depth 5
  ```
- **Result**: `Exit 1` — HTTP `500 Internal Server Error`.

### `#24` API Traceback & Container Read Diagnostics
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`)
- **Commands**:
  ```powershell
  docker compose logs --tail=60 api
  docker compose exec -T api sh -c "ls -la /data/enron; head -c 100 /data/enron/emails.csv"
  ```
- **Result**: Identified `OSError: [Errno 5] Input/output error` on bind-mounted `/data/enron/emails.csv` inside WSL2 container despite `ls -la` showing `1,426,122,219` bytes.

### `#25` Windows File Attributes & Free Disk Space Verification
- **Context**: Sandboxed PowerShell
- **Commands**:
  ```powershell
  (Get-Item "enron email dataset\emails.csv").Attributes
  Get-PSDrive C | Select-Object Name, @{Name='FreeGB';Expression={[math]::Round($_.Free/1GB,2)}}
  [System.IO.DriveInfo]::GetDrives() | Select-Object Name, DriveType, @{Name='FreeGB';Expression={[math]::Round($_.AvailableFreeSpace/1GB,2)}}, @{Name='TotalGB';Expression={[math]::Round($_.TotalSize/1GB,2)}} | Format-Table -AutoSize
  ```
- **Result**: `Exit 0` — Attribute `Archive`; `C:\` confirmed **`227.55 GB`** free (`Get-PSDrive` masked free space in sandbox; `DriveInfo` reported exact values).

### `#26` Switch to `enron_data` Docker Volume & Staging Attempt 1 (Root Cause Found)
- **Context**: Host PowerShell · **Background Task** (`11s`)
- **Command**:
  ```powershell
  docker compose up -d --wait api;
  docker cp "enron email dataset\emails.csv" vespa-poc-api:/data/enron/emails.csv;
  docker compose exec -T api sh -c "ls -lh /data/enron/emails.csv && head -n 3 /data/enron/emails.csv"
  ```
- **Result**: Created `vespa-poc_enron_data` volume and recreated `vespa-poc-api` (`healthy`). `docker cp` exposed the exact Windows error: `The process cannot access the file because another process has locked a portion of the file`.

### `#27` Readable Byte-Range Diagnostic Probe
- **Context**: Sandboxed PowerShell (Host Python)
- **Command**:
  ```powershell
  python -c "
  p = r'enron email dataset\emails.csv'
  with open(p, 'rb') as f:
      total = 0
      try:
          while True:
              chunk = f.read(1024*1024)
              if not chunk: break
              total += len(chunk)
          print(f'Readable end-to-end: {total} bytes')
      except Exception as e:
          print(f'Locked after {total} bytes: {e}')
  "
  ```
- **Result**: `Exit 0` — Output: `Locked after 0 bytes: [Errno 13] Permission denied`. Paused and requested user to release the external Windows lock.

### `#28` Stage `emails.csv` into `enron_data` Volume (Post-Lock Release)
- **Context**: Host PowerShell · **Background Task** (`1m 02s`)
- **Command**:
  ```powershell
  docker cp "enron email dataset\emails.csv" vespa-poc-api:/data/enron/emails.csv;
  docker compose exec -T api sh -c "ls -lh /data/enron/emails.csv && head -n 3 /data/enron/emails.csv"
  ```
- **Result**: `Exit 0` — Copied `1.4G` cleanly into native Linux volume `/data/enron/emails.csv` and verified header/first row readable inside `vespa-poc-api`.

### `#29` Incremental Enron Ingestion (2 Batches = 3,000 Emails) + Concurrent Vespa Sync
- **Context**: Host PowerShell · **Background Task** (`22s`)
- **Command**:
  ```powershell
  $ErrorActionPreference = 'Stop'
  # Batch 1: rows 0..1499
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/emails/ingest/enron?limit=1500&chunk_size=250&sync_to_vespa=true' | ConvertTo-Json -Depth 5
  # Batch 2: auto-resumes from checkpoint at row 1500..2999
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/emails/ingest/enron?limit=1500&chunk_size=250&sync_to_vespa=true' | ConvertTo-Json -Depth 5
  ```
- **Result**: `Exit 0`
  - **Batch 1**: `1,500` emails + `110` attachments ingested in `2,051 ms`; `1,500` synced to Vespa in `9,307 ms` (`0` errors).
  - **Batch 2**: `1,500` emails + `221` attachments ingested in `1,737 ms`; `1,500` synced to Vespa in `8,048 ms` (`0` errors).
  - **Cumulative Checkpoint**: `last_row_index = 3000`, `total_ingested = 3000`, `total_attachments = 331`, `remaining_unsynced = 0`.

### `#30` Live Verification of Stats, Attachments & Vespa Email Search
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $ErrorActionPreference = 'Stop'
  Invoke-RestMethod http://localhost:8000/api/v1/emails/stats | ConvertTo-Json -Depth 5
  $attList = Invoke-RestMethod 'http://localhost:8000/api/v1/emails?has_attachments=true&limit=1'
  Invoke-RestMethod "http://localhost:8000/api/v1/emails/$($attList.items[0].id)" |
    Select-Object id, source_file, sender, subject, has_attachments, attachment_count, vespa_synced, attachments |
    ConvertTo-Json -Depth 5
  Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=forecast+california&ranking=bm25&limit=3' | ConvertTo-Json -Depth 5
  Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=Warranty+Deed&has_attachments=true&ranking=bm25&limit=3' | ConvertTo-Json -Depth 5
  (Invoke-RestMethod 'http://localhost:8080/search/?yql=select+id+from+email+where+true&hits=0').root.fields.totalCount
  ```
- **Result**: `Exit 0`
  - Postgres stats: `3,000` emails (`3,000` synced, `0` unsynced), `216` emails with `331` attachments.
  - Vespa BM25 (`forecast california`): `214` hits in `39.18 ms`.
  - Vespa attachment-filtered BM25 (`Warranty Deed`, `has_attachments=true`): `3` exact thread hits in **`19.58 ms`**.
  - Direct Vespa index count: **`3000`** (exact 1:1 parity with PostgreSQL).

---

## Phase 4 — Hybrid Vector Search (`bge-small-en-v1.5` HNSW), RRF & Unified RAG Retrieval (2026-12-17)

### `#31` Deploy Vespa `bge_small` ONNX Embedder + HNSW Schemas & Rebuild API
- **Context**: Host PowerShell · **Background Task** (`17s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait
  ```
- **Result**: `Exit 0` — Rebuilt `vespa-poc-api` (`48.70 kB` build context), `vespa-init` deployed `services.xml` (`bge_small` `hugging-face-embedder` + `<document-processing />`) + updated `doc.sd` and `email.sd` (384-dim `embedding` HNSW field, `semantic` and `hybrid` RRF rank profiles).

### `#32` Inspect Vespa Deploy Logs & Verify ONNX Runtime Initialization
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-vespa`)
- **Commands**:
  ```powershell
  docker compose logs vespa-init
  docker compose exec -T vespa /opt/vespa/bin/vespa-logfmt -N -l info,warning,error /opt/vespa/logs/vespa/vespa.log | Select-Object -Last 25
  ```
- **Result**: `Exit 0` (Note: initial `vespa-logfmt` call without the log file path streamed stdin and was cancelled; passing `/opt/vespa/logs/vespa/vespa.log` exited cleanly). Confirmed ONNX Runtime loaded `BAAI/bge-small-en-v1.5` (`Session successfully initialized`) and Vespa hot-swapped to **Application Config Generation 7**.

### `#33` Reset Sync Flags & Run 50-Email ONNX Embedding Pilot
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-db`)
- **Command**:
  ```powershell
  docker compose exec -T db psql -U vespa_user -d vespa_poc -c "UPDATE emails SET vespa_synced = FALSE, vespa_synced_at = NULL;"
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/vespa/emails/sync?limit=50&concurrency=8' | ConvertTo-Json -Depth 5
  ```
- **Result**: `Exit 0` — Marked `3,000` emails unsynced; pilot embedded and HNSW-indexed `50` emails in **`2,455.58 ms`** (~`20.4 emails/sec`, `0` errors).

### `#34` Re-Index Remaining 2,950 Enron Emails with 384-Dim BGE Embeddings
- **Context**: Host PowerShell · **Background Task** (`1m 56s`)
- **Command**:
  ```powershell
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/vespa/emails/sync?limit=1500&concurrency=8' | ConvertTo-Json -Depth 5
  Invoke-RestMethod -Method Post -Uri 'http://localhost:8000/api/v1/vespa/emails/sync?limit=1500&concurrency=8' | ConvertTo-Json -Depth 5
  ```
- **Result**: `Exit 0` — Batch A: `1,500` synced in `57.28 s` (`26.2/s`); Batch B: `1,450` synced in `57.87 s` (`25.1/s`); `remaining_unsynced = 0`, `failed_count = 0`.

### `#35` Benchmark BM25 vs Semantic vs Hybrid RRF & Test Unified `/api/v1/rag/retrieve`
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $q = [uri]::EscapeDataString('informal offsite retreat instead of formal corporate conference')
  foreach ($mode in @('bm25', 'semantic', 'hybrid')) {
    Invoke-RestMethod "http://localhost:8000/api/v1/vespa/emails/search?q=$q&ranking=$mode&limit=3"
  }
  Invoke-RestMethod 'http://localhost:8000/api/v1/vespa/emails/search?q=property+deed+amendment&has_attachments=true&ranking=hybrid&limit=3'
  # Plus POST /api/v1/documents (simulated OneDrive policy) -> sync -> POST /api/v1/rag/retrieve (email + doc) -> DELETE test doc
  ```
- **Result**: `Exit 0`
  - Conceptual query: `bm25` `25.54 ms`, `semantic` `58.65 ms` (closeness `0.7194`), `hybrid` `73.72 ms` (RRF `0.0315`).
  - Hybrid + attachment filter (`property deed amendment`): `64` hits in **`35.31 ms`**, folded subjects cleanly normalized.
  - Unified `/api/v1/rag/retrieve` (`email` + `doc`, `mode=hybrid`): **`51.4 ms`**, returned `[C1]` OneDrive doc (`RRF 0.0328`) + `[C2–C4]` Enron emails (`daily.pdf` attachments). Discovered duplicate folder copies sharing `message_id` -> logged for Phase 5 Vespa grouping/dedup.

### `#36` Post-ONNX & HNSW Container Resource Snapshot
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' vespa-poc-db vespa-poc-vespa vespa-poc-api
  ```
- **Result**: `Exit 0` — `vespa-poc-db`: `50.2 MiB` (`0.42%`), `vespa-poc-api`: `78.7 MiB` (`0.67%`), `vespa-poc-vespa`: `4.235 GiB` (`36.69%`).

---

## Phase 5 — Deduplicated RAG, Binary Extractors, Enterprise Connectors & Agentic AI Chat (2026-12-18)

### `#37` Rebuild FastAPI Container with Binary Extractors, Connectors & Agentic RAG
- **Context**: Host PowerShell · **Background Task** (`50s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait api
  ```
- **Result**: `Exit 0` — Installed `pypdf 5.9.0`, `python-docx 1.2.0`, `openpyxl 3.1.5`, `python-multipart 0.0.36`, `lxml 6.2.1` and restarted `vespa-poc-api` cleanly without restarting PostgreSQL or Vespa (`vespa-poc-vespa` kept its 3,000 embedded HNSW vectors intact).

### `#38` End-to-End Phase 5 Verification (Connectors, Dedup, DOCX/XLSX Uploads & Agentic RAG Chat)
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`)
- **Command**:
  ```powershell
  Get-Content -Raw "<scratch>\verify_phase5.py" | docker compose exec -T api python -
  ```
- **Result**: `Exit 0`
  - `GET /api/v1/connectors` listed all 5 connectors (`enron_csv`: `3000/3000`, plus `outlook`, `exchange`, `onedrive`, `laserfiche`).
  - `POST /api/v1/rag/retrieve` collapsed duplicate folder copies (`dup_folders=['discussion_threads', 'notes_inbox']`) and surfaced distinct emails.
  - `POST /api/v1/connectors/laserfiche/upload` (`.docx` via `python-docx`, `135` chars) and `POST /api/v1/connectors/onedrive/upload` (`.xlsx` via `openpyxl`, `93` chars) persisted to Postgres and synced to Vespa (`vespa_synced: 1`).
  - `POST /api/v1/rag/chat` (multi-source) completed in **`49.27 ms`** with 3-step `agent_trace` and grounded `[C1]`–`[C4]` citations spanning **Enron emails + Laserfiche `.docx` + OneDrive `.xlsx`**.
  - `POST /api/v1/rag/chat` (attachment intent) auto-inferred `sources=['email'], has_attachments=True` in `0.05 ms` and retrieved 3 attachment-bearing hits in `32.0 ms`. Synthetic test docs deleted (`204`).

### `#39` Rebuild API Container with Structured Logging & Monitoring Module
- **Context**: Host PowerShell · **Background Task** (`23s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait api
  ```
- **Result**: `Exit 0` — Rebuilt `vespa-poc-api` (`54.97 kB` context, cached pip layers) with `app/core/logging.py` and `app/api/routes/monitoring.py`.

### `#40` Verify Request Correlation (`X-Request-ID`), `/api/v1/monitor/*` & Clean Docker Logs
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  $resp = Invoke-WebRequest -UseBasicParsing -Method Post -Uri http://localhost:8000/api/v1/rag/chat -Headers @{ 'X-Request-ID' = 'demo-req-001' } -ContentType 'application/json' -Body (@{ question = 'California power forecast'; mode = 'hybrid'; top_k = 2 } | ConvertTo-Json)
  Invoke-RestMethod 'http://localhost:8000/api/v1/monitor/logs?request_id=demo-req-001' | ConvertTo-Json -Depth 5
  Invoke-RestMethod 'http://localhost:8000/api/v1/monitor/metrics' | ConvertTo-Json -Depth 5
  docker compose logs --tail=15 api
  ```
- **Result**: `Exit 0` — Verified `X-Request-ID=demo-req-001` & `X-Response-Time-Ms=92.06`, correlated logs across `app.services.agentic_rag` and `app.http`, live per-route metrics (`vespa_latency_ms: 11.09`), and zero `/health 200` probe spam in Docker stdout.

### `#41` Rebuild API (Chunked CLI Sync) & Ingest +20,000 Enron Emails into PostgreSQL
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`) · **Background Task** (`42s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait api;
  docker compose exec -T api python scripts/ingest_enron.py --limit 20000 --chunk-size 500
  ```
- **Result**: `Exit 0` — Ingested rows `3000..23000` (`20,000` emails + `1,835` attachments) into PostgreSQL in **`24.82 s`** (~`805.7 emails/sec`, `0` errors). Totals in Postgres: **`23,000` emails**, **`2,166` attachments** (across `1,344` emails).

### `#42` Launch Detached Chunked Vespa HNSW Sync for 20,000 Unsynced Emails
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`, detached)
- **Command**:
  ```powershell
  docker compose exec -d api sh -c "python scripts/ingest_enron.py --sync-only --sync-batch-size 1000 --concurrency 8 > /tmp/vespa_sync_20k.log 2>&1"
  ```
- **Result**: `Exit 0` — Background sync active inside `vespa-poc-api`, committing every `1,000` embedded emails (~40s/batch, ~13 min total). Monitor progress via `GET http://localhost:8000/api/v1/emails/stats` or `docker compose exec -T api cat /tmp/vespa_sync_20k.log`.

---

## UI Phase 1 — Next.js 15 Frontend Setup & Verification (2026-12-18)

### `#43` Check Local Node.js & npm Runtime
- **Context**: Sandboxed PowerShell
- **Command**:
  ```powershell
  node --version; npm --version
  ```
- **Result**: `Exit 0` — Node.js `v22.14.0`, npm `11.5.1`.

### `#44` Install Next.js 15 Frontend Dependencies
- **Context**: Host PowerShell · **Background Task** (`1m 59s`)
- **Command**:
  ```powershell
  npm --prefix frontend install
  ```
- **Result**: `Exit 0` — Installed `414` packages (`next 15.5.31`, `react 19.1`, `@tanstack/react-query 5`, `zustand 5`, `axios`, `tailwindcss 4`, `lucide-react`).

### `#45` Frontend TypeScript & ESLint Gates
- **Context**: Sandboxed PowerShell · **Background Task** (`22s`)
- **Command**:
  ```powershell
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  ```
- **Result**: `Exit 0` — `tsc --noEmit` passed (`0` errors) and `next lint` passed (`No ESLint warnings or errors`). Added `outputFileTracingRoot` to `frontend/next.config.mjs` to eliminate lockfile root warning.

### `#46` Frontend Production Build & Production Dependency Audit
- **Context**: Host PowerShell · **Background Task** (`36s`)
- **Commands**:
  ```powershell
  npm --prefix frontend run build
  npm --prefix frontend audit --omit=dev
  ```
- **Result**: `next build` exited `0` (`Compiled successfully in 9.9s`, `8/8` pages generated, `153 kB` First Load JS on `/`). `npm audit --omit=dev` flagged Next 15's internal `postcss` advisory (requires breaking upgrade to Next 16; tracked for post-POC).

### `#47` Dockerize & Start Next.js Frontend Container (`vespa-poc-frontend`)
- **Context**: Host PowerShell · **Background Task** (`2m 43s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait frontend
  ```
- **Result**: `Exit 0` — Built multi-stage `node:22-alpine` standalone image (`vespa-poc-frontend:latest`, `353 MB`, non-root `nextjs`), started `vespa-poc-frontend` on `0.0.0.0:3000->3000/tcp` (`healthy`).

### `#48` Verify Live Frontend Container, Health & Security Headers (Caught Localhost CSP Fix)
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  docker compose ps --format 'table {{.Name}}\t{{.Status}}\t{{.Ports}}'
  Invoke-WebRequest -UseBasicParsing http://localhost:3000/api/health
  Invoke-WebRequest -UseBasicParsing http://localhost:3000/
  ```
- **Result**: `Exit 0` — Confirmed `200 OK`, `Cache-Control: no-store`, no `X-Powered-By`, and caught that `upgrade-insecure-requests` in CSP would rewrite `http://localhost:8000` calls to `https://` on local HTTP Docker. Gated `upgrade-insecure-requests` to HTTPS API targets in `frontend/next.config.mjs`.

### `#49` Rebuild Frontend Container with Localhost-Safe CSP
- **Context**: Host PowerShell · **Background Task** (`1m 13s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait frontend
  ```
- **Result**: `Exit 0` — All 4 containers (`vespa-poc-db`, `vespa-poc-vespa`, `vespa-poc-api`, `vespa-poc-frontend`) `Up (healthy)`.

---

## UI Phase 2 — Locked Gemini Shell, Radix/shadcn & Agentic RAG Chat (2026-12-18)

### `#50` Inspect Served Tailwind v4 CSS & Install Radix/shadcn + Markdown Packages
- **Context**: Host PowerShell · **Background Task** (`16s`)
- **Command**:
  ```powershell
  npm --prefix frontend install @radix-ui/react-dialog @radix-ui/react-collapsible @radix-ui/react-tooltip class-variance-authority react-markdown remark-gfm
  ```
- **Result**: `Exit 0` — Added Radix UI primitives, `class-variance-authority`, and `react-markdown` + `remark-gfm` (`131` packages).

### `#51` UI Phase 2 TypeScript & ESLint Verification
- **Context**: Sandboxed PowerShell · **Background Task** (`23s`)
- **Command**:
  ```powershell
  Remove-Item -Force "frontend\src\components\shared\phase1-workspace.tsx";
  npm --prefix frontend run typecheck;
  npm --prefix frontend run lint
  ```
- **Result**: `Exit 0` — `0` TypeScript errors, `No ESLint warnings or errors`.

### `#52` Rebuild & Deploy UI Phase 2 Docker Container + Live Chrome Audit & Polish
- **Context**: Host PowerShell · **Background Task** (`2m 07s`, then cached polish rebuilds `~1m 15s`)
- **Command**:
  ```powershell
  docker compose up -d --build --wait frontend
  ```
- **Result**: `Exit 0` — Deployed `vespa-poc-frontend` (`healthy`, `239 kB` First Load JS on `/`). Live Chrome verification (`1440x900`) confirmed locked sidebar scroll (`window.scrollY === 0`), live `23,000`-email RAG chat (`161 ms`), Agent Trace expand, `[C1]` Evidence Drawer with Postgres attachments, and verified fixes for `/icon.svg`, collapsed `68px` rail centering, form `id`/`name`, and `mounted` Suspense hydration guard.

### `#53` Ground-Truth Check & API Rebuild for Sender-Name RAG Fix
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-db`) · **Background Task** (`17s`)
- **Commands**:
  ```powershell
  docker compose exec -T db psql -U vespa_user -d vespa_poc -c "SELECT source_file, sender, headers_metadata->>'x_from' AS x_from, left(subject, 80) AS subject FROM emails WHERE sender ILIKE '%muthu%' OR headers_metadata->>'x_from' ILIKE '%muthu%';"
  docker compose up -d --build --wait api
  ```
- **Result**: `Exit 0` — Confirmed 6 Enron rows (2 unique emails across 3 folders) from `muthukumar.krishnan@owen2002.vanderbilt.edu`; rebuilt `vespa-poc-api` with sender-name extraction, Vespa YQL `sender matches` regex filtering, filter-only mode, and honest 0-match abstention.

### `#54` Live Verification of Sender-Name Queries & Honest 0-Match Abstention
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  Invoke-RestMethod -Method Post http://localhost:8000/api/v1/rag/chat -ContentType 'application/json' -Body (@{ question = "is there any email related from sender name 'Muthu'"; mode = 'semantic'; top_k = 5 } | ConvertTo-Json)
  ```
- **Result**: `Exit 0` — Extracted `sender=Muthu`, executed `vespa_sender_filter_search`, returned the 2 exact deduplicated emails (`Summer Associate Program at Enron`, `133.88 ms`); non-existent sender `ZzzNonExistent` honestly returned `0` citations.

### `#55` Multi-Turn RAG Memory, Postgres Citation Hydration & Vertex AI Express Rebuild
- **Context**: Host PowerShell · **Background Tasks** (`api` + `frontend`)
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck
  docker compose up -d --build --wait frontend
  docker compose up -d --build --wait api
  ```
- **Result**: `Exit 0` — Rebuilt `vespa-poc-frontend` (sends last 8 chat turns as `history` + latest assistant `previous_citations`) and `vespa-poc-api` (`coreference_resolver` -> `postgres_get_by_ids` full-body hydration, `x-goog-api-key` header auth with auto-routing for `AQ.` Vertex AI Express & `AIza...` AI Studio keys, hardened secret redaction in `app/core/logging.py`, and upstream HTTP error surfacing in fallback responses).

### `#56` Live 2-Turn Follow-Up Verification & Vertex AI Express Diagnostic
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`)
- **Commands**:
  ```powershell
  # Turn 1 ("is there any emails from Muthu ?") -> Turn 2 ("summarize these 2 emails for me") with history + previous_citations
  # Checked GET http://localhost:8000/api/v1/monitor/logs?level=WARNING&limit=5 (0 leaked keys)
  # Probed aiplatform.googleapis.com response body inside vespa-poc-api (without printing key)
  ```
- **Result**: `Exit 0`
  - Turn 1: `query_analyzer -> vespa_sender_filter_search` returned the 2 exact Muthu emails (`2001-01-31` & `2001-01-24`).
  - Turn 2: `coreference_resolver -> postgres_get_by_ids` hydrated both exact Muthu emails from PostgreSQL (`0` unrelated hits).
  - `/api/v1/monitor/logs` confirmed `0` leaked credentials (`x-goog-api-key` header + `RAW_KEY_RE` redaction).
  - Diagnosed Gemini `403 Forbidden`: `aiplatform.googleapis.com` is currently disabled on GCP project `1094882147852` (user can enable it in GCP Console or switch to an AI Studio `AIza...` key in `.env`).

### `#57` Detect Host Ollama & GPU, Pull `qwen2.5:3b`, and Switch API to Local Ollama
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`) · **Background Task** (`ollama pull`)
- **Commands**:
  ```powershell
  ollama --version; ollama list; nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader
  ollama pull qwen2.5:3b
  docker compose exec -T api python -c "import httpx; r = httpx.get('http://host.docker.internal:11434/api/tags', timeout=5); print(r.status_code)"
  docker compose up -d --build --wait api
  ```
- **Result**: `Exit 0` — Confirmed host Ollama `0.40.22` + NVIDIA RTX 4050 (`6 GiB` VRAM), pulled `qwen2.5:3b` (`1.9 GB`, runs `100% GPU` at `num_ctx=8192`), verified `http://host.docker.internal:11434` reachable (`HTTP 200`) from `vespa-poc-api`, and switched `.env` to `RAG_LLM_PROVIDER=ollama` / `OLLAMA_MODEL=qwen2.5:3b`.

### `#58` Live Multi-Turn RAG Verification with Ollama `qwen2.5:3b` (Warm GPU)
- **Context**: Host PowerShell
- **Command**:
  ```powershell
  # Turn 1 ("is there any emails from Muthu ?") -> Turn 2 ("summarize these 2 emails for me") against POST http://localhost:8000/api/v1/rag/chat
  ollama ps
  ```
- **Result**: `Exit 0` — `qwen2.5:3b` loaded `100% GPU` (`2.4 GB` VRAM, `8192` ctx). Turn 1 completed in **`1.10 s`** (`query_analyzer -> vespa_sender_filter_search -> ollama`), Turn 2 completed in **`2.20 s`** (`coreference_resolver -> postgres_get_by_ids -> ollama`) with accurate `[C1]`/`[C2]` cited summaries.

---

## Phase 6 — LangGraph Tool-Calling Agent, Explicit `fastembed` Vectors & Cross-Encoder Reranking (2026-12-18)

### `#59` Syntax, TypeScript & Full Docker Rebuild (`langgraph` + `fastembed` + `model_cache`)
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Task** (`1m 41s`)
- **Commands**:
  ```powershell
  python -m py_compile app/core/config.py app/main.py app/services/embeddings.py app/services/vespa.py app/services/agentic_rag.py app/api/routes/rag.py app/agent/__init__.py app/agent/state.py app/agent/tools.py app/agent/graph.py
  npm --prefix frontend run typecheck
  docker compose up -d --build --wait api frontend
  ```
- **Result**: `Exit 0` — Installed `langgraph`, `langchain-core`, `langchain-ollama`, `langchain-openai`, `fastembed`, `cachetools`, `tenacity`; created persistent volume `vespa-poc_model_cache`; warmed `BAAI/bge-small-en-v1.5` (`18.5 s`) and `Xenova/ms-marco-MiniLM-L-6-v2` (`12.5 s`) in background; rebuilt `vespa-poc-frontend` with trace icons for `embed_query`, `rerank`, `agent_plan`, `corpus_stats`, and `direct_reply`.

### `#60` Live 5-Scenario LangGraph Agentic Verification Suite
- **Context**: Host PowerShell · **Background Task** (`13s`)
- **Command**:
  ```powershell
  python "<scratch>\verify_langgraph.py"
  ```
- **Result**: `Exit 0` — All 5 scenarios passed live:
  1. Conversation (`"Hi! What can you help me with today?"`): `881 ms`, `direct_reply` (`0` Vespa calls).
  2. Typo + `"mails"` (`"is these any mails from Muthu"`): `2.36 s`, `agent_plan -> search_emails(sender="Muthu")` -> 2 exact emails.
  3. Multi-turn follow-up (`"summarize these 2 emails for me"`): `2.47 s`, `agent_plan -> get_full_records(["C1","C2"])` -> `postgres_get_by_ids (10.15 ms)`.
  4. Cyclic self-correction + explicit 384-dim vector + Cross-Encoder rerank (`"California electricity price forecast and power crisis"`): `4.18 s`, `search_documents (0 hits)` -> cyclic loop to `search_emails` -> `embed_query (0.07 ms cache hit)` -> `vespa_vector_email_search (15 candidates, explicit_vector)` -> `fastembed_cross_encoder (15->4, top_score=3.2393)`.
  5. Corpus stats (`"How many emails and documents are currently indexed?"`): `1.81 s`, `postgres_corpus_stats` (`23,000` emails, `2,166` attachments, `0` docs).

### `#61` Futuristic `AgentTracePanel` Redesign Typecheck, Lint & Frontend Docker Rebuild
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait frontend
  ```
- **Result**: `Exit 0` — `0` TypeScript errors, `0` ESLint warnings/errors; rebuilt `vespa-poc-frontend` with the glassmorphic non-technical AI Insight Timeline (`Simple` / `Tech` switcher, glowing neural timeline, speed bars, copy summary, and zero-match guidance).

### `#62` Harden LangGraph Tool Schemas Against Small-Model Enum Hallucination & Verify Live
- **Context**: Sandboxed PowerShell + Host PowerShell
- **Commands**:
  ```powershell
  python -m py_compile app/agent/tools.py
  docker compose up -d --build --wait api
  # Live test: "summarise Muthu responses to interviews for the Summer Associate Program at Enron to arora"
  ```
- **Result**: `Exit 0` — Removed `mode` enum from `SearchEmailsInput` (always honors user UI composer mode), added `ConfigDict(extra="ignore")` + defensive validators (`_clean_opt_str`, `_clean_opt_bool`, `_clamp_top_k`) across all LangGraph tools. Exact prompt now completes cleanly in **`3.44 s`**: `agent_plan -> embed_query (17.4 ms, 384-dim) -> vespa_vector_email_search (35.1 ms, 2 hits) -> rerank (160.1 ms) -> synthesize (2.17 s)`.

### `#63` Simplify `AgentTracePanel` & Seed XecTec Enterprise Demo Pack (Outlook, Exchange, OneDrive, Laserfiche)
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Task** (`frontend` rebuild)
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck
  python "<scratch>\seed_demo_corpus.py"
  docker compose up -d --build --wait frontend
  ```
- **Result**: `Exit 0` — Simplified `AgentTracePanel` to a minimal step-by-step progress list (`0` TS errors); ingested and Vespa-synced **5 Outlook emails** (+ 3 attachments), **2 Exchange emails**, **1 OneDrive policy doc**, and **1 Laserfiche MSA doc** (`vespa_failed=0`, corpus now `23,007` emails + `2` docs).

### `#64` Add Next.js Same-Origin Backend Proxy (`/api/backend/* -> http://api:8000/*`) & Verify Single-Port Demo Mode
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Task** (`1m 28s`)
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck
  docker compose up -d --build --wait frontend
  # Verified GET /api/backend/health, GET /api/backend/api/v1/emails/stats, POST /api/backend/api/v1/rag/chat strictly through http://localhost:3000
  ```
- **Result**: `Exit 0` — Rebuilt `vespa-poc-frontend` with `NEXT_PUBLIC_API_BASE_URL=/api/backend`, `INTERNAL_API_URL=http://api:8000`, `proxyTimeout: 120000`, and tightened CSP `connect-src 'self'`. Ready for single-port sharing via LAN IP or `cloudflared tunnel`.

### `#65` Launch Detached Chunked Vespa HNSW Sync for 30,000 New Unsynced Emails
- **Context**: Host PowerShell + **Container Internal** (`vespa-poc-api`, detached)
- **Command**:
  ```powershell
  docker compose exec -d api sh -c "python -u scripts/ingest_enron.py --sync-only --sync-batch-size 1000 --concurrency 8 > /tmp/vespa_sync_30k.log 2>&1"
  ```
- **Result**: `Exit 0` — Corpus in PostgreSQL grew to **`73,007` emails** (`43,007` synced, `30,000` unsynced, `10,038` attachments; Vespa RAM `4.82 GiB / 11.54 GiB`). Started detached unbuffered batch sync committing every `1,000` embedded emails (~`18–20 min` total). Monitor live via `GET http://localhost:8000/api/v1/emails/stats` or `docker compose exec -T api cat /tmp/vespa_sync_30k.log`.

---

## Phase 7 — Vespa `bfloat16` Quantization, `paged` Metadata & UI Phase 3 (`/explorer`) (2026-12-18)

### `#66` Upgrade Vespa Schemas (`bfloat16` + `paged`), Deploy & Restart `searchnode`
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Task** (`1m 01s`)
- **Commands**:
  ```powershell
  python -m py_compile app/schemas/email.py app/schemas/document.py app/api/routes/vespa.py
  docker compose up -d --build --wait vespa-init api
  docker compose restart vespa
  docker compose up -d --wait vespa api
  ```
- **Result**: `Exit 0` — Upgraded `email.sd` and `doc.sd` to `tensor<bfloat16>(x[384])` (in-RAM HNSW per Vespa best practice) + `attribute: paged` on `source_file`, `message_id`, `mailbox`, `folder`, `recipients`; added `validation-overrides.xml` and `GET /api/v1/vespa/info`. Vespa RAM dropped from `5.143 GiB` -> `3.699 GiB` (`-1.44 GiB`).

### `#67` Priority `bfloat16` Re-Feed, Live Search Benchmark, UI Phase 3 Build & Background Re-Index
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait frontend
  # Priority re-feed of 2 docs + 600 emails (XecTec + Muthu + 500 Enron) -> live semantic/hybrid verification
  # Launched detached bfloat16 re-index for remaining Enron rows: /tmp/vespa_sync_bfloat16.log
  ```
- **Result**: `Exit 0` — `0` TS/ESLint errors; `/explorer` deployed (`177 kB` First Load JS, HTTP `200`); `bfloat16` Semantic HNSW closeness `0.8577` on Project Helios budget and Hybrid RRF `0.0328` on AI hiring & Apex Cloud SLA docs; full background `bfloat16` re-index active.

---

## Phase 8 — 768d `bge-base-en-v1.5` + `bge-reranker-base` + `qwen2.5:7b`, Recipient/Date Filters, `/sync` UI & 12-Case Eval (2026-12-18)

### `#68` Pull `qwen2.5:7b`, Upgrade Vespa to 768d `bge-base-en-v1.5`, Deploy Sync Manager & `/sync` UI
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  ollama pull qwen2.5:7b
  python -m py_compile app/core/config.py app/main.py app/services/vespa.py app/services/sync_manager.py app/services/eval_suite.py app/api/routes/sync.py app/api/routes/vespa.py app/api/routes/rag.py app/schemas/rag.py app/agent/tools.py app/agent/graph.py scripts/eval_rag.py
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait vespa-init api frontend
  ```
- **Result**: `Exit 0` — `0` Python/TS/ESLint errors; Vespa activated 768-dim `bge_base` (`tensor<bfloat16>(x[768])`) with zero restart needed; `/sync` (`153 kB` First Load JS) and updated `/explorer` (`179 kB`) deployed healthy; `qwen2.5:7b` (`4.7 GB`) configured in `.env`.

### `#69` Live 12-Case Golden Evaluation Suite & `qwen2.5:7b` Recipient + Date Tool-Calling Verification
- **Context**: Host PowerShell
- **Commands**:
  ```powershell
  # Priority synced 2 docs + 7 Outlook/Exchange emails via POST /api/backend/api/v1/sync/start (902 ms)
  # Verified POST /api/backend/api/v1/rag/eval?use_reranker=true
  # Verified POST /api/backend/api/v1/rag/chat ("Show me emails Gokul sent to Priya in December 2026")
  ollama ps
  ```
- **Result**: `Exit 0` — **12/12 (100.0%)** Recall@5, **MRR `0.9583`** across BM25, Semantic (`768d bfloat16`), and Hybrid RRF + `BAAI/bge-reranker-base`; `qwen2.5:7b` (`79% GPU / 21% CPU` on RTX 4050) emitted exact `search_emails(sender="Gokul", recipient="Priya", date_from="2026-12-01", date_to="2026-12-31")` (`27.2 ms` Vespa retrieval).

### `#70` Monochrome Antigravity IDE UI Typecheck, Lint, Docker Rebuild & Live Route Verification
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Task** (`2m 41s`)
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait frontend
  foreach ($path in @('/', '/explorer', '/sync', '/api/health', '/api/backend/health')) {
    $r = Invoke-WebRequest -UseBasicParsing "http://localhost:3000$path"
    Write-Output "$path -> $($r.StatusCode) ($($r.RawContentLength) bytes)"
  }
  ```
- **Result**: `Exit 0` — `0` TS errors, `0` ESLint warnings/errors; rebuilt `vespa-poc-frontend` (`healthy`, `/` `246 kB`, `/explorer` `178 kB`, `/sync` `153 kB` First Load JS); live HTTP `200` confirmed across `/`, `/explorer`, `/sync`, `/api/health`, and `/api/backend/health`.

### `#71` Build, Deploy & Live-Verify Dedicated Nested Hardware Usage Monitor (`/hardware` & `/api/v1/monitor/hardware`)
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  python -m py_compile app/services/hardware_monitor.py app/api/routes/monitoring.py
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait api frontend
  Invoke-WebRequest -UseBasicParsing 'http://localhost:3000/hardware'
  Invoke-RestMethod 'http://localhost:3000/api/backend/api/v1/monitor/hardware'
  ```
- **Result**: `Exit 0` — `0` Python/TS/ESLint errors; `/hardware` (`155 kB` First Load JS) returned HTTP `200`; `/api/v1/monitor/hardware` returned `5/5` healthy services in **`221 ms`** (`12 vCPU`, `5.62 GiB` Project RAM, `11.45 GiB` Disk, `11` Vespa daemons, `2` Proton schemas, `5` threadpools, `5` Ollama models, `4` PG tables / `19` indexes, `2` mounted API volumes, and Node `v22.24.0` V8 heap telemetry).

### `#72` Build, Deploy & Live-Verify End-to-End SSE Agent Thinking & Token Streaming
- **Context**: Sandboxed PowerShell + Host PowerShell + **Container Internal** (`vespa-poc-api`) · **Background Tasks**
- **Commands**:
  ```powershell
  python -m py_compile app/agent/state.py app/agent/graph.py app/services/agentic_rag.py app/api/routes/rag.py
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait api frontend
  Get-Content -Raw "<scratch>\verify_sse.py" | docker compose exec -T api python -
  ```
- **Result**: `Exit 0` — `0` Python/TS/ESLint errors; `POST http://frontend:3000/api/backend/api/v1/rag/chat/stream` returned `200 text/event-stream` with zero proxy buffering: **`5` live status transitions**, **`3` completed trace steps**, **`1` early citations event**, and **`252` individual LLM tokens** streamed live from `qwen2.5:7b` before `done`.

### `#73` UI Phase 4 — Build, Deploy & Live-Verify Enterprise Connectors & Binary Upload Hub (`/connectors`)
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait frontend
  # Verified GET /connectors (200), GET /api/backend/api/v1/connectors, POST /api/backend/api/v1/connectors/onedrive/ingest -> Vespa sync -> DELETE /api/backend/api/v1/documents/{id} (204)
  ```
- **Result**: `Exit 0` — `0` TS/ESLint errors; rebuilt `vespa-poc-frontend` (`/connectors` `161 kB` First Load JS, `healthy`); live HTTP `200` + end-to-end OneDrive ingest → Vespa 768d sync → `204` cascading delete confirmed.

### `#74` UI Phase 5 (`/monitor`), Live Single-Record Postgres/Vespa JSON Inspector & Release `v0.9.0`
- **Context**: Sandboxed PowerShell + Host PowerShell · **Background Tasks**
- **Commands**:
  ```powershell
  python -m py_compile app/api/routes/sync.py
  npm --prefix frontend run typecheck; npm --prefix frontend run lint
  docker compose up -d --build --wait api frontend
  # Verified HTTP 200 across all 6 routes (/, /explorer, /sync, /hardware, /connectors, /monitor), /sync/sample-record, and /monitor/*
  ```
- **Result**: `Exit 0` — `0` Python/TS/ESLint errors; all 6 UI screens live (`200 OK`, `/monitor` `155 kB`, `/sync` `162 kB`), `/sync/sample-record` confirmed live Postgres JSON + Vespa verification, tagged and pushed `v0.9.0`.

---

*All 5 UI phases complete (`v0.9.0`). Post-POC roadmap items will be appended starting at `#75`.*
