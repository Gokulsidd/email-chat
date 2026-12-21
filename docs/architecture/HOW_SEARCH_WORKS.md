# How Search & Agentic Retrieval Works (`vespa-poc`)

> **Document Purpose**: Complete, transparent, stage-by-stage explanation of how data is indexed and how every user query travels end-to-end through **Next.js -> FastAPI -> LangGraph Agent -> FastEmbed (384-dim Vectors) -> Vespa Hybrid Engine (BM25 + HNSW + RRF) -> Cross-Encoder Reranker -> PostgreSQL Hydration -> Grounded Cited Answer**.
>
> **Companion Reports**: [`PROJECT_STATUS_REPORT.md`](./PROJECT_STATUS_REPORT.md) | [`ARCHITECTURE_AND_INFRA_REPORT.md`](./ARCHITECTURE_AND_INFRA_REPORT.md) | [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md)

---

## TL;DR — Where Is the Query Searched: Vespa or PostgreSQL?

**100% of searching happens in Vespa — NEVER in PostgreSQL.**

Think of it like a library:
- **Vespa = The Search Engine (Catalog)**: Every search — keyword (BM25), meaning/vector (HNSW), hybrid (RRF), sender filter (`"mails from Gokul"`), or attachment filter — runs **exclusively in Vespa**.
- **PostgreSQL = The Source-of-Truth Vault (Bookshelf)**: PostgreSQL is **not** searched during chat. It is only queried by **exact UUID primary key** *after* Vespa already found the matching IDs (e.g., when you click `[C1]` in the Evidence Drawer or ask `"summarize these 2 emails"` to load the full un-truncated body), or for exact `COUNT(*)` stats.

| Action | Runs in Vespa? | Runs in PostgreSQL? | Why |
| :--- | :---: | :---: | :--- |
| Search by topic (`"Project Helios budget"`) | **YES** | No | Vespa runs 384-dim HNSW vector + BM25 + RRF in ~30–180 ms. |
| Search by sender (`"any mails from Gokul?"`) | **YES** | No | Vespa filters its in-memory `sender` attribute (`sender matches "gokul"`) in ~11–38 ms. |
| Search by attachments (`"emails with PDFs"`) | **YES** | No | Vespa filters `has_attachments = true` + searches `attachment_names` & `attachment_text`. |
| Click `[C1]` or follow-up `"summarize these 2"` | No | **YES** (`WHERE id IN (...)`) | Exact primary-key lookup by UUIDs Vespa already returned, to fetch the full un-truncated body & attachments. |
| Ask `"how many emails are indexed?"` | No | **YES** (`SELECT COUNT(*)`) | Exact ACID count from the source-of-truth tables. |
| Ingest new email / upload PDF | **Synced 2nd** | **Saved 1st** | Saved safely in Postgres first, then embedded & indexed into Vespa. |

### Do Both Store Copies? And Where Does Vespa Store It?
**Yes — this is the standard enterprise "Source-of-Truth + Derived Search Index" pattern** (the same pattern used with Postgres + Elasticsearch/OpenSearch):
- **PostgreSQL (`postgres_data` Docker volume -> `/var/lib/postgresql/data`)** holds the **canonical full record** (relational tables, raw headers JSON, child `email_attachments` rows with SHA-256 hashes, checkpoints).
- **Vespa (`vespa_data` Docker volume -> `/opt/vespa/var`)** holds a **search-optimized flattened copy** managed by Vespa's C++ **Proton** engine across 3 internal stores:
  1. **Document Store (Disk)**: compressed field summaries (`subject`, `body`, `metadata`) under `/opt/vespa/var/db/vespa/search/`.
  2. **BM25 Inverted Index (Disk + OS Page Cache)**: tokenized word -> document postings for keyword search.
  3. **Attributes + 384-Dim HNSW Vector Graph (RAM + Disk Transaction Log)**: `sender`, `sent_at`, `has_attachments`, and the 384-dim embeddings stay in RAM for millisecond search while transaction logs/snapshots persist to `vespa_data` so restarts never lose data.

---

## 1. Big-Picture Overview: Two Pipelines Working Together

Search in `vespa-poc` is split into **two decoupled pipelines**:

1. **Write / Indexing Pipeline (Offline / Near-Real-Time)**: Parses emails, attachments, and enterprise files -> persists canonical rows in **PostgreSQL** -> pushes normalized fields into **Vespa**, which simultaneously builds a **BM25 lexical index**, **structured attribute filters**, and a **384-dimensional HNSW vector graph**.
2. **Read / Agentic Query Pipeline (Real-Time, `~0.9 – 4 s`)**: Takes a natural-language question -> lets a **LangGraph tool-calling agent** plan the right tool(s) -> encodes the query into an **explicit 384-dim unit vector** -> queries **Vespa** with **Hybrid BM25 + HNSW + Global RRF** -> deduplicates folder copies -> reranks candidates with a **Neural Cross-Encoder** -> optionally self-corrects or loads full bodies from **PostgreSQL** -> synthesizes a **grounded `[C#]`-cited answer**.

---

## 2. Part A — The Indexing Pipeline (How Data Becomes Searchable)

```mermaid
flowchart LR
    SRC["Data Sources<br/>Enron CSV · Outlook · Exchange<br/>OneDrive · Laserfiche · Uploads"] --> PARSE["Stage A1: Parse & Extract<br/>RFC-2822 MIME · pypdf<br/>python-docx · openpyxl"]
    PARSE --> PG[("Stage A2: PostgreSQL<br/>emails · email_attachments<br/>documents · checkpoints<br/>(vespa_synced = FALSE)")]
    PG --> SYNC["Stage A3: Async Sync Worker<br/>Sanitize XML/Null bytes<br/>Compose embed_text"]
    SYNC --> VESPA["Stage A4: Vespa Feed API<br/>/document/v1/poc/{email|doc}/docid/{uuid}"]

    subgraph VESPA_BUILD ["Inside Vespa 8 (Single Atomic Write)"]
        direction TB
        BM25["1. BM25 Inverted Index<br/>subject · body · attachment_names · attachment_text"]
        ATTR["2. In-Memory Attributes<br/>sender · folder · mailbox · has_attachments · sent_at · message_id"]
        HNSW["3. ONNX Embedder -> HNSW Graph<br/>BAAI/bge-small-en-v1.5 -> tensor float(x[384])<br/>distance-metric: prenormalized-angular"]
    end

    VESPA --> VESPA_BUILD
    VESPA_BUILD -->|"HTTP 200 OK"| MARK["Stage A5: Mark Synced<br/>vespa_synced = TRUE<br/>vespa_synced_at = NOW()"]
```

### Stage A1 — Ingestion, Binary Extraction & Sanitization
- **Where**: `app/services/enron.py`, `app/services/extractors.py`, `app/connectors/registry.py`.
- **What Happens**:
  - Emails (RFC-2822 MIME or Connector JSON) are parsed into normalized headers (`sender`, `recipients_to/cc/bcc`, `subject`, `message_id`, `mailbox`, `folder`, `sent_at`), clean `body`, and child attachments.
  - Binary files (`.pdf`, `.docx`, `.xlsx`, `.eml`, `.txt`, `.csv`, `.md`) are extracted using `pypdf`, `python-docx`, and `openpyxl`. Long documents are split using overlapping character chunks (`chunk_size=1200`, `chunk_overlap=200`).
  - Control bytes (`\x00` and illegal XML control chars) are stripped so neither PostgreSQL nor Vespa ever rejects legacy corporate emails.

### Stage A2 — Source-of-Truth Persistence in PostgreSQL
- **Where**: `app/db/models.py` (`emails`, `email_attachments`, `documents`, `ingestion_checkpoints`).
- **What Happens**:
  - Records are inserted transactionally into PostgreSQL with `ON CONFLICT (source_file) DO NOTHING` (idempotent — re-running ingestion never creates duplicates).
  - Every new row starts with `vespa_synced = FALSE` so any interrupted sync automatically resumes from the exact unsynced rows.

### Stage A3 & A4 — Dual Lexical + Vector Indexing in Vespa
- **Where**: `app/services/vespa.py` (`upsert_email`, `upsert_document`), `vespa/app/schemas/email.sd`, `vespa/app/schemas/doc.sd`, `vespa/app/services.xml`.
- **How `embed_text` Is Composed** (for each email):
  ```text
  Subject: <clean_subject>
  From: <clean_sender>
  Attachments: <up to 10 attachment filenames>
  <first 3,000 chars of email body>
  <first 1,000 chars of extracted attachment text>
  ```
- **What Vespa Builds Atomically on Every Upsert**:
  1. **BM25 Inverted Index (`index: enable-bm25`)**: Tokenizes and stems `subject`, `body`, `attachment_names`, and `attachment_text` (or `title` + `content` for `doc.sd`) for exact keyword & phrase matching.
  2. **Structured Attribute Store (`indexing: attribute`)**: Stores `sender`, `mailbox`, `folder`, `has_attachments`, `sent_at`, `source_system`, and `message_id` in RAM for millisecond exact/regex filtering and sorting.
  3. **384-Dim HNSW Vector Index**: Vespa's built-in `bge_small` ONNX Runtime (`BAAI/bge-small-en-v1.5`) converts `embed_text` into a unit-normalized `tensor<float>(x[384])` vector and inserts it into an **HNSW** (Hierarchical Navigable Small World) nearest-neighbor graph (`max-links-per-node: 16`, `neighbors-to-explore-at-insert: 200`, `distance-metric: prenormalized-angular`).

### Stage A5 — Sync Confirmation
- Once Vespa returns `200 OK`, PostgreSQL marks `vespa_synced = TRUE` and stamps `vespa_synced_at`.

---

## 3. Part B — The End-to-End Query & Agentic Search Flow (8 Stages)

```mermaid
flowchart TD
    S1["Stage 1: User Question + Context<br/>UI Mode (Hybrid/Semantic/BM25)<br/>Last 8 Chat Turns + Previous [C#] Citations"] --> S2["Stage 2: LangGraph Agent Planner<br/>ChatOllama (qwen2.5:3b, 100% GPU)<br/>Decides: Direct Reply vs Typed Tool Call"]

    S2 -->|"Greeting / Small Talk /<br/>No Search Needed"| DIRECT["Direct Conversational Reply<br/>(0 Vespa calls · ~880 ms)"]

    S2 -->|"get_corpus_stats()"| STATS["PostgreSQL Live Counts<br/>23,007 emails · 2,169 attachments · 2 docs"]
    S2 -->|"get_full_records([C1, C2])"| HYDRATE["Stage 7B: PostgreSQL Hydration<br/>Full un-truncated bodies + attachment text"]
    S2 -->|"search_emails(...) or<br/>search_documents(...)"| S3["Stage 3: Explicit Query Vectorization<br/>fastembed BAAI/bge-small-en-v1.5 (384-dim)<br/>+ TTLCache (17 ms cold / 0.07 ms hit)"]

    S3 -->|"Raw float[384] vector<br/>+ YQL filters"| S4["Stage 4: Vespa Hybrid Search Engine<br/>HNSW nearestNeighbor(embedding, q_emb)<br/>OR BM25 userQuery()<br/>AND structured filters (sender/attachments)<br/>-> Global-Phase Reciprocal Rank Fusion (RRF)"]

    S4 -->|"Top 15–20 candidates"| S5["Stage 5: Cross-Folder Deduplication<br/>Collapse identical Enron/Exchange copies<br/>by message_id + content signature"]

    S5 -->|"Unique candidates"| S6["Stage 6: Neural Cross-Encoder Reranker<br/>fastembed ms-marco-MiniLM-L-6-v2<br/>Scores (query, doc) pairs -> Top-K<br/>Drops low-relevance noise"]

    S6 -->|"Tool Observation"| S7["Stage 7A: Cyclic Self-Correction Check<br/>0 docs found? -> Loop back to Stage 2<br/>and try search_emails (max 3 iterations)"]

    S7 -->|"Retry tool"| S2
    S7 -->|"Sufficient evidence<br/>(or honest 0 matches)"| S8["Stage 8: Grounded Synthesis & Citations<br/>Ollama generates answer with [C1], [C2] tags<br/>Returns answer + step trace + source cards"]
    HYDRATE --> S8
    STATS --> S8
```

---

### Stage 1 — Request Packaging & Multi-Turn Context
- **Where**: `frontend/src/components/chat/chat-workspace.tsx` -> `POST /api/v1/rag/chat`.
- **What Happens**:
  - The UI sends the user's `question`, chosen search `mode` (`hybrid`, `semantic`, or `bm25`), optional source/attachment toggles, the **last 8 conversation turns** (`history`), and the **citation metadata from the latest assistant reply** (`previous_citations`: `citation_id`, `source_type`, `document_id`, `title`, `sender`).

### Stage 2 — LangGraph Stateful Agentic Planner
- **Where**: `app/agent/graph.py` (`StateGraph`), `app/agent/tools.py`, `app/agent/state.py`.
- **How It Works**:
  - Instead of brittle regex rules, a real **LangGraph `StateGraph`** binds **4 Pydantic-hardened tools** to `ChatOllama` (`qwen2.5:3b` running on your RTX 4050 GPU with `num_ctx=8192`, `temperature=0.2`):
    1. `search_emails(query, sender, has_attachments, folder, top_k)`
    2. `search_documents(query, doc_source, top_k)`
    3. `get_full_records(citation_ids)` — reads complete un-truncated text from PostgreSQL
    4. `get_corpus_stats()` — queries live email/attachment/document counts
  - **Smart Routing**:
    - Greetings (`"hi"`, `"what can you do?"`) bypass search completely -> **`direct_reply`** (`~880 ms`, 0 Vespa calls).
    - Natural phrasing or typos (`"is these any mails from Muthu"`, `"did Gokul email about GPU budget?"`) are parsed into structured arguments (`sender="Muthu"`, `query=""` or `sender="Gokul"`, `query="GPU budget"`).
    - **Schema Hardening**: Every tool schema uses `ConfigDict(extra="ignore")` + defensive validators (ignoring hallucinated keys, normalizing `"null"`/`"none"` strings, clamping `top_k` to `1..10`) and **always honors the UI's selected search mode** so small local models never trip Pydantic validation.
  - **Resilience Fallback**: If no LLM is configured or Ollama is offline, `app/services/agentic_rag.py` gracefully falls back to our expanded deterministic planner + extractive synthesis.

### Stage 3 — Explicit Query Vectorization (`fastembed`)
- **Where**: `app/services/embeddings.py` (`EmbeddingRerankService.embed_query`).
- **Why Vector-Space Alignment Matters**:
  - All `23,007` emails and `2` docs in Vespa were indexed using **`BAAI/bge-small-en-v1.5`** (**384 dimensions**, L2 unit-normalized, `prenormalized-angular`).
  - For every topic search in `hybrid` or `semantic` mode, FastAPI explicitly runs **`fastembed` `TextEmbedding("BAAI/bge-small-en-v1.5")`** (inside `asyncio.to_thread` so the event loop never blocks):
    1. Prepends BGE's retrieval query prompt (`"Represent this sentence for searching relevant passages: "`).
    2. Computes the 384-float vector and verifies unit L2 norm ($\|v\|_2 = 1.0$).
    3. Stores the vector in an in-memory `TTLCache(maxsize=512, ttl=3600)`.
  - **Measured Latency**: **`~17 – 32 ms`** on first query; **`0.07 ms`** on cache hit!
  - The raw 384-float array is passed directly to Vespa as `input.query(q_emb): {"values": [float_0, ..., float_383]}` (tagged `vector_source="explicit_vector"` in telemetry).

### Stage 4 — Vespa Query Compilation & Hybrid Retrieval
- **Where**: `app/services/vespa.py` (`search_emails`, `search_documents`) + `vespa/app/schemas/email.sd` / `doc.sd`.
- **Structured Pre-Filters (YQL `where` clauses)**:
  - **Sender filter**: `"Phillip Allen"` -> case-insensitive Vespa regex `sender matches "phillip.*allen"`; `"Muthu"` -> `sender matches "muthu"` (matches `muthukumar.krishnan@owen2002.vanderbilt.edu`).
  - **Attachment filter**: `has_attachments = true`.
  - **Folder / Mailbox / Connector filter**: `folder contains "..."`, `mailbox contains "..."`, `source contains "onedrive"`.
- **The 4 Vespa Retrieval & Ranking Modes**:
  1. **Hybrid Mode (Default — Best Overall Accuracy)**:
     - **Recall clause**: `({targetHits:N}nearestNeighbor(embedding, q_emb)) or userQuery()` — fetches candidates that match EITHER by semantic vector proximity OR by lexical keywords!
     - **First-Phase Scoring** (fast per-node filter):
       $$\text{first\_phase} = \text{closeness}(\text{embedding}) + 0.1 \times \text{lexical\_score}$$
       where:
       $$\text{lexical\_score} = 2.5 \cdot \text{BM25}(\text{subject}) + 1.0 \cdot \text{BM25}(\text{body}) + 2.0 \cdot \text{BM25}(\text{attachment\_names}) + 1.0 \cdot \text{BM25}(\text{attachment\_text})$$
     - **Global-Phase Ranking** (top 100 candidates across shards):
       $$\text{global\_phase} = \text{ReciprocalRankFusion}\big(\text{closeness}(\text{embedding}),\; \text{lexical\_score}\big)$$
       RRF fuses disparate score scales (cosine closeness `0..1` vs BM25 `0..50+`) cleanly by reciprocal rank position ($\frac{1}{k + r_{\text{vec}}} + \frac{1}{k + r_{\text{bm25}}}$) without fragile manual weights!
  2. **Semantic Mode (Pure Meaning Search)**:
     - Runs `{targetHits:N}nearestNeighbor(embedding, q_emb)` ranked purely by `closeness(field, embedding)`. Great for conceptual queries with zero shared keywords.
  3. **BM25 / Recency BM25 Mode (Exact Lexical Search)**:
     - Runs `userQuery()` ranked by weighted BM25 (plus tiny `sent_at` timestamp boost for `recency_bm25`). Zero vector cost (`~15–25 ms`).
  4. **Filter-Only Unranked Recency Mode**:
     - Triggered when a user asks `"any mails from Gokul?"` (`sender="Gokul"`, `query=""`). Vespa runs `where sender matches "gokul" order by sent_at desc` (`ranking.profile = unranked`), returning exact newest-first matches in **`~11 – 38 ms`** with zero unrelated vector noise!
- **Oversampling for Reranking**: When searching by topic, FastAPI asks Vespa for `max(top_k * 3, 15)` unique candidates (internally `fetch_hits = limit * 4` before dedup) so Stage 6's Cross-Encoder has a rich candidate pool.

### Stage 5 — Cross-Folder Deduplication
- **Where**: `app/services/vespa.py` (`search_emails`, lines 408–457).
- **Why Needed**: Corporate PST/Exchange archives (like Enron) store duplicate copies of the exact same email across `all_documents`, `discussion_threads`, `notes_inbox`, and `sent_items`.
- **How It Works**:
  - Collapses duplicates using both `message_id` AND a fallback content signature (`sender | subject | sent_at | len(body)`).
  - Keeps the highest-ranked copy and attaches the extra folder names in `metadata.duplicate_folders` (shown as `+2 folders` in the UI) so every `[C#]` slot is a distinct email.

### Stage 6 — Neural Cross-Encoder Reranking & Noise Abstention Gate
- **Where**: `app/services/embeddings.py` (`EmbeddingRerankService.rerank`).
- **Why Bi-Encoders Alone Aren't Enough**:
  - Stage 3/4 uses a **bi-encoder** (`bge-small-en-v1.5`), which encodes the query and document independently for millisecond HNSW speed across millions of docs.
  - Stage 6 uses a **Cross-Encoder** (`Xenova/ms-marco-MiniLM-L-6-v2` ONNX), which reads `(query, "Subject/Title + From + Attachments + Snippet")` **jointly with full token-to-token cross-attention** across the top 15–20 Vespa hits (`~150 – 600 ms`).
- **Precision + Abstention Gate**:
  - Re-sorts candidates by Cross-Encoder relevance logit and stores both `vespa_score` and `rerank_score` in citation metadata.
  - On open-ended topic queries (no explicit sender filter), any candidate scoring below `RERANKER_MIN_SCORE` (`-5.5`) is dropped as noise so completely unrelated emails are never passed to the LLM.
  - On explicit sender queries (e.g., `sender="Muthu"`), the abstention gate is disabled so valid filtered emails from that person are never accidentally dropped.

### Stage 7 — Cyclic Self-Correction (7A) & PostgreSQL Full-Record Hydration (7B)
- **Stage 7A — LangGraph Cyclic Self-Correction (`tools -> agent -> tools`)**:
  - Every tool returns a structured observation back to `agent_node`.
  - If the agent searched `search_documents` first and received `0` hits (e.g., `"California electricity price forecast"`), it automatically loops back into **Iteration 2**, calls `search_emails` with the cached 384-dim vector (`0.07 ms` cache hit!), and retrieves the right emails — bounded safely at `rag_max_tool_iterations = 3` (`finalize_node` guarantees termination).
- **Stage 7B — PostgreSQL Full-Record Hydration (`get_full_records`)**:
  - Vespa search returns focused snippets (`1,200` chars) for fast retrieval.
  - When the user follows up with `"summarize these 2 emails"` or `"what did he say in [C1]?"`, LangGraph invokes `get_full_records(["C1", "C2"])`, which queries PostgreSQL directly by UUID (`select(Email).options(selectinload(Email.attachments))`) in **`~10 ms`** and feeds up to `4,000` chars of complete email body + extracted attachment text to the LLM!

### Stage 8 — Grounded Synthesis, Inline `[C#]` Citations & Evidence Drawer
- **Where**: `app/agent/graph.py` -> `frontend/src/components/chat/citation-markdown.tsx` + `evidence-drawer.tsx`.
- **What Happens**:
  - `AgentRunContext.register_citations` assigns deterministic, deduplicated citation IDs (`[C1]`, `[C2]`, ...) across all tool calls in the run.
  - Ollama (`qwen2.5:3b`) synthesizes a conversational response strictly grounded in the tool observations (or honestly abstains if 0 records matched).
  - The API returns `answer`, `citations`, `agent_trace`, `provider_used`, `model_used`, and `total_latency_ms`.
  - In the UI:
    - `AgentTracePanel` shows a clean, plain-English step-by-step progress checklist.
    - `CitationMarkdown` converts `[C1]`/`[C2]` into clickable blue pills.
    - Clicking any `[C#]` pill or source card opens the slide-over **Evidence Drawer**, which calls `GET /api/v1/emails/{id}` to display the complete original email, recipients, timestamps, and extracted attachment contents from PostgreSQL.

---

## 4. Part C — Real End-to-End Trace Walkthroughs (Live Measured Runs)

### Walkthrough 1: Sender Lookup with Typo (`"is these any mails from Muthu"`)
| Step | Stage | Engine / Tool | Time | What Happened |
| :-: | :--- | :--- | :-: | :--- |
| 1 | Agent Plan | `langgraph_ollama` (`qwen2.5:3b`) | `457 ms` | Understood typo `"is these"` + `"mails"` -> emitted `search_emails(sender="Muthu", query="")`. |
| 2 | Vespa Filter | `vespa_sender_filter_search` | `28 ms` | Executed `sender matches "muthu" order by sent_at desc`; collapsed 6 folder copies -> **2 unique emails**. |
| 3 | Synthesis | `ollama` (`qwen2.5:3b`) | `1.85 s` | Produced grounded answer referencing `[C1]` & `[C2]`. |

### Walkthrough 2: Multi-Turn Follow-Up (`"summarize these 2 emails for me"`)
| Step | Stage | Engine / Tool | Time | What Happened |
| :-: | :--- | :--- | :-: | :--- |
| 1 | Agent Plan | `langgraph_ollama` | `655 ms` | Read `PRIOR TURN CITATIONS` -> emitted `get_full_records(citation_ids=["C1", "C2"])`. |
| 2 | Postgres Hydrate | `postgres_get_by_ids` | `10 ms` | Loaded full un-truncated email bodies + attachments directly from PostgreSQL (0 Vespa search needed). |
| 3 | Synthesis | `ollama` | `1.78 s` | Wrote a complete summary of both emails with `[C1]`/`[C2]` citations. |

### Walkthrough 3: Open-Ended Topic + Cyclic Self-Correction + Vector + Rerank (`"California electricity price forecast and power crisis"`)
| Step | Stage | Engine / Tool | Time | What Happened |
| :-: | :--- | :--- | :-: | :--- |
| 1 | Agent Plan (Iter 1) | `langgraph_ollama` | `573 ms` | First checked `search_documents`. |
| 2 | Explicit Embed | `fastembed_bge_small` | `33 ms` | Encoded query -> 384-dim unit vector `[-0.003, -0.0464, ...]` (`cache_hit=False`). |
| 3 | Vespa Doc Search | `vespa_vector_doc_search` | `23 ms` | Hybrid HNSW + BM25 using `explicit_vector` -> `0` matching docs. |
| 4 | Agent Plan (Iter 2) | `langgraph_ollama` | `667 ms` | **Self-corrected automatically** -> called `search_emails`! |
| 5 | Explicit Embed | `fastembed_bge_small` | **`0.07 ms`** | Returned exact 384-dim unit vector from `TTLCache` (`cache_hit=True`). |
| 6 | Vespa Email Search | `vespa_vector_email_search` | `199 ms` | Hybrid RRF across 23k emails (`total_hits=807`) -> returned top **15 deduplicated candidates**. |
| 7 | Neural Rerank | `fastembed_cross_encoder` | `617 ms` | `ms-marco-MiniLM-L-6-v2` scored all 15 pairs (`top_score=3.2393`) -> selected top **4 precision hits**. |
| 8 | Synthesis | `ollama` | `2.03 s` | Synthesized grounded answer citing `[C1]`–`[C4]`. |

---

## 5. Part D — Search Modes Quick Comparison

| Mode | Vector Embedding Used? | BM25 Used? | Ranking Method | Best Used For |
| :--- | :---: | :---: | :--- | :--- |
| **Hybrid** *(Default)* | Yes (384-dim `fastembed` -> HNSW) | Yes (Weighted BM25) | Vespa Global-Phase **RRF** + Cross-Encoder Rerank | Almost all real-world enterprise questions (combines exact terms like `"SOC 2"`, `"$135,000"` with conceptual meaning). |
| **Semantic** | Yes (384-dim `fastembed` -> HNSW) | No | Cosine `closeness(embedding)` + Cross-Encoder Rerank | Pure conceptual questions with different vocabulary (e.g., `"who did we approve to hire for the AI team?"` matching `"Rohan Verma Strong Hire"`). |
| **BM25** | No | Yes (Weighted BM25) | `2.5*subject + body + 2*att_name + att_text` | Exact codes, invoice IDs (`#AC-2026-884`), filenames (`helios_q4_budget.xlsx`), or legal terms. |
| **Filter-Only** *(Auto)* | No | No | `unranked` (`order by sent_at desc`) | Pure metadata queries like `"any mails from Gokul?"` or `"latest emails with attachments"`. |
