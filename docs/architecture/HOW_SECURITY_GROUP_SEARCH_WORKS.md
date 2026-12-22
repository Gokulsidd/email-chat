# How Security Group (SG) Scoped Search Works (`vespa-poc`)

> **Audience**: Written in **two layers** — **Plain English** (for product, leadership, and onboarding) and **Deep Technical Architecture** (for backend, search, and frontend engineers).
>
> **Companion Docs**: [`HOW_SEARCH_WORKS.md`](./HOW_SEARCH_WORKS.md) · [`SECURITY_GROUP_SEARCH_PLAN.md`](./SECURITY_GROUP_SEARCH_PLAN.md) · [`PORTS_AND_ENDPOINTS.md`](./PORTS_AND_ENDPOINTS.md)

---

## 1. Plain-English Overview (The Office Filing Cabinet Analogy)

Imagine your company stores **86,000+ emails and documents** in a giant archive room, organized into labeled **Collections** (filing cabinets), such as:
- *Trading Desk & Markets*
- *Legal Contracts & Deeds*
- *Budget & Procurement (Shared)*
- *IT & Engineering Systems*
- *XecTec Outlook & Exchange (Shared)*

Instead of handing out individual keys to every single email, your company assigns employees to **Security Groups (SGs)** (keycards):
- **Priya Menon** holds **two keycards**: `Trading & Finance` and `Legal & Compliance`.
- **Arjun Rao** holds **one keycard**: `IT & Engineering`.
- **Gokul Nair** holds **all 5 keycards** (Admin).

Notice how **Collections can be shared** across multiple Security Groups (many-to-many):
- *Budget & Procurement* can be opened by **both** the `Trading & Finance` keycard and the `Legal & Compliance` keycard—but **not** by `IT & Engineering`.

### What Happens When Someone Searches or Chats?
1. **Who are you? (User Dropdown in Top Header)**
   - In **Production**, this comes automatically from your corporate login (Entra ID / Okta / JWT).
   - In this **POC** (no login screen yet), the compact **User dropdown** in the top-right header lets you switch personas (`Priya Menon`, `Arjun Rao`, `Meera Krishnan`, `Gokul Nair`) to simulate different logged-in users.
   - Switching users immediately isolates your chat threads and closes any open email drawer so User B never sees User A's screen.
2. **Which of YOUR cabinets do you want to search right now? (SG Multi-Select Dropdown)**
   - Right next to the User dropdown sits the **Security Group dropdown**.
   - It **only** lists the Security Groups that belong to the logged-in user (e.g. Arjun only sees `IT & Engineering`; Priya sees `Trading & Finance` and `Legal & Compliance`).
   - By default, **"All groups"** is selected (all of *that user's* authorized groups). Priya can uncheck `Legal & Compliance` if she only wants to search `Trading & Finance` right now.
   - **Fail-Closed Rule**: If a user unchecks *every* Security Group (0 selected), the system refuses to search—the Chat send button disables and the server rejects the request. We **never** fall back to searching everything.
3. **Zero Leaks Everywhere**
   - Even if Arjun manually asks the AI *"Show me Priya's Legal contracts"*, or tries to tamper with the API request to ask for `sg-legal`, or pastes a Legal email's UUID into the URL:
     - **Tampered SG request** → Server immediately blocks with `403 Forbidden`.
     - **Vespa search** → Only scans documents tagged with `sg-engineering`; Legal emails are invisible before AI ranking even begins.
     - **AI follow-up ("summarize [C1]") & Evidence Drawer** → PostgreSQL double-checks that the email belongs to Arjun's collections before returning a single byte.

---

## 2. End-to-End Request Lifecycle (Technical Architecture)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Next.js UI (AppShell + Chat/Explorer)
    participant Proxy as Next.js SSE Proxy (/api/backend/...)
    participant Auth as FastAPI SecurityContext (app/core/security.py)
    participant Agent as LangGraph Agent (app/agent/graph.py + tools.py)
    participant Vespa as Vespa 8 Proton (email.sd + doc.sd)
    participant PG as PostgreSQL 16 (Source of Truth)

    UI->>Proxy: POST /chat/stream + Header X-Mock-User-Id + body.security_group_ids
    Proxy->>Auth: Forward headers (X-Mock-User-Id / Authorization) + JSON body
    Auth->>PG: Load user + authorized SGs + resolve effective_collection_ids
    alt Missing user / Unauthorized SG / Empty SG list
        Auth-->>UI: Fail-Closed HTTP 401 / 403 / 422 (stream never opens)
    end
    Auth->>Agent: Pass immutable SecurityContext (effective_sg_slugs, effective_collection_ids)
    Agent->>Vespa: YQL: (nearestNeighbor(embedding, q_emb) OR userQuery()) AND security_group_ids in (...)
    Note over Vespa: Pre-filters via in-RAM fast-search posting lists BEFORE HNSW & BM25/RRF
    Vespa-->>Agent: Deduplicated Top-K hits strictly inside allowed SGs
    Agent->>PG: On follow-up / Evidence Drawer: SELECT Email JOIN email_collections WHERE collection_id IN (...)
    PG-->>Agent: Full bodies + attachments (out-of-scope IDs excluded / 403)
    Agent-->>UI: Stream grounded answer + clickable [C#] citations
```

---

## 3. PostgreSQL Relational Data Model (Source of Truth)

Defined in [`app/db/models.py`](../../app/db/models.py). Adding Security Groups required **7 new tables** and **zero destructive alterations** to the existing `emails` and `documents` tables:

```mermaid
erDiagram
    MOCK_USER ||--o{ MOCK_USER_SECURITY_GROUP : "POC only"
    SECURITY_GROUP ||--o{ MOCK_USER_SECURITY_GROUP : grants
    SECURITY_GROUP ||--o{ SECURITY_GROUP_COLLECTION : accesses
    COLLECTION ||--o{ SECURITY_GROUP_COLLECTION : shared_with
    COLLECTION ||--o{ EMAIL_COLLECTION : contains
    EMAIL ||--o{ EMAIL_COLLECTION : belongs_to
    COLLECTION ||--o{ DOCUMENT_COLLECTION : contains
    DOCUMENT ||--o{ DOCUMENT_COLLECTION : belongs_to
```

| Table | Purpose | Production vs. POC |
| :--- | :--- | :--- |
| `security_groups` | Stores `id` (UUID), unique `slug` (e.g. `sg-finance`), `name`, optional `external_id` (for Entra ID / Okta GUID mapping). | **Production** |
| `collections` | Stores `id` (UUID), unique `slug` (e.g. `col-enron-trading`), `name`, and `metadata_schema` (`JSONB`) for dynamic collection metadata. | **Production** |
| `security_group_collections` | Many-to-many link between SGs and Collections. Allows shared collections (e.g. `col-budget-procurement` shared by Finance & Legal). | **Production** |
| `email_collections` | Many-to-many link between `emails.id` and `collections.id`, plus `custom_metadata` (`JSONB`) for per-collection dynamic attributes. | **Production** |
| `document_collections` | Many-to-many link between `documents.id` and `collections.id`, plus `custom_metadata` (`JSONB`). | **Production** |
| `mock_users` & `mock_user_security_groups` | Simulates logged-in users (`priya`, `arjun`, `meera`, `gokul`) and their SG memberships when `AUTH_MODE=mock`. | **POC-Only** (disabled in `AUTH_MODE=oidc`) |

---

## 4. How Search Works Inside Vespa with Security Groups

### 4.1 Schema Attributes (`email.sd` & `doc.sd`)
In [`vespa/app/schemas/email.sd`](../../vespa/app/schemas/email.sd) and [`vespa/app/schemas/doc.sd`](../../vespa/app/schemas/doc.sd), every indexed email and document stores denormalized ACL arrays:

```vespa
field security_group_ids type array<string> {
    indexing: summary | attribute
    attribute: fast-search
}

field collection_ids type array<string> {
    indexing: summary | attribute
    attribute: fast-search
}

field metadata_json type string {
    indexing: summary
}
```

### 4.2 Why Pre-Filtering (`attribute: fast-search`) Matters for Vector Search
A classic trap in naive vector databases is **post-filtering**:
- *Naive Post-Filtering (Broken)*: Search the global vector index for the top 10 emails → then delete any emails the user can't see. If the top 10 global matches belonged to `sg-legal` and the user is in `sg-engineering`, the user gets **0 results** even though 400 matching Engineering emails exist!
- *Vespa Pre-Filtering (What We Built)*: Marking `security_group_ids` with `attribute: fast-search` builds a compact in-RAM posting list (dictionary + doc-ID bitset) inside Vespa Proton. When Vespa executes:

```sql
select * from email
where (({targetHits:100}nearestNeighbor(embedding, q_emb)) or userQuery())
  and security_group_ids in ("sg-finance", "sg-legal")
```

Vespa evaluates `security_group_ids in ("sg-finance", "sg-legal")` **first** (sub-millisecond bitset evaluation) and passes that allowed doc-ID filter **directly into the HNSW graph traversal and BM25 inverted index**:
1. **Accurate Top-K Recall**: Vespa finds the best `K` semantic + lexical matches *within* the user's allowed SGs—never losing recall to unauthorized neighbors.
2. **Zero Ranking / RRF Leakage**: Unauthorized emails never enter candidate scoring, Reciprocal Rank Fusion (`global-phase`), or the BGE Cross-Encoder reranker.
3. **Deduplication Safety**: Folder-copy deduplication (`message_id` collapse in `app/services/vespa.py`) runs *after* Vespa returns only SG-authorized hits, so `duplicate_folders` metadata can never leak folder names from another Security Group.
4. **Tiny Memory Overhead**: Because `security_group_ids` and `collection_ids` have low cardinality (5–100 unique slugs across 86k–500k emails), `fast-search` adds negligible RAM overhead.

### 4.3 YQL Injection Protection & Fail-Closed Guard
In [`app/services/vespa.py`](../../app/services/vespa.py) (`_build_sg_yql_clause`) and [`app/core/security.py`](../../app/core/security.py) (`validate_safe_acl_token`):
- Every SG token is validated against strict regex `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$` before building the YQL `in (...)` clause.
- Passing an empty list `security_group_ids=[]` raises `ValueError` immediately—Vespa is never queried without valid SGs.

---

## 5. Defense-in-Depth Security Controls (6 Layers)

Every single layer enforces the boundary independently—we never rely solely on UI hiding or LLM prompt instructions:

| Layer | File(s) | Exact Enforcement |
| :---: | :--- | :--- |
| **1. Frontend UI** | `security-store.ts`, `chat-workspace.tsx`, `chat-composer.tsx`, `chat-store.ts` | Only renders the active user's authorized SGs; disables sending if 0 SGs are selected; isolates chat sessions per user (`ownerUsername`) and closes the Evidence Drawer on user switch. |
| **2. Next.js Transport & SSE Proxy** | `client-pool.ts`, `rag.api.ts`, `vespa.api.ts`, `app/api/backend/.../chat/stream/route.ts` | Attaches `X-Mock-User-Id` on every Axios and SSE `fetch` request; forwards `X-Mock-User-Id`, `X-Security-Groups`, and `Authorization` headers cleanly to FastAPI. |
| **3. FastAPI Auth & Subset Validator** | `app/core/security.py` (`get_security_context`, `narrow_security_context`) | Rejects missing/unknown user (`401`), empty SG selection (`422`), or any SG not in `user.authorized_sg_ids` (`403 Forbidden`) **before** opening SSE streams or calling Vespa. |
| **4. Immutable LangGraph Tools** | `app/agent/state.py`, `app/agent/tools.py`, `app/agent/graph.py`, `app/services/agentic_rag.py` | `SecurityContext` lives on server-side `AgentRunContext`, NOT in LLM tool arguments. The LLM cannot prompt-inject or drop `security_group_ids`. Classic RAG's relaxed-filter fallback also preserves `security_group_ids`. |
| **5. Vespa Pre-Filter** | `app/services/vespa.py`, `vespa/app/schemas/email.sd`, `doc.sd` | Mandatory `security_group_ids in (...)` YQL clause on `search_emails`, `search_documents`, and `retrieve_for_rag`. |
| **6. PostgreSQL Hydration & REST** | `app/agent/tools.py` (`get_full_records`, `get_corpus_stats`), `emails.py`, `documents.py`, `connectors.py` | Joins `email_collections` / `document_collections` against `ctx.effective_collection_ids`. Direct Evidence Drawer `GET /api/v1/emails/{id}` returns `403 Forbidden` if the email exists outside active SGs. Upload/ingest validates target collection access (`_validate_target_collections`). |

---

## 6. Ingestion, Backfill & Live ACL Updates (How Data Gets Tagged)

### 6.1 Existing 86,007 Emails — Fast Zero-Re-Embedding Backfill
Instead of re-running the slow ONNX `bge_base` embedder (~25 emails/sec = ~57 min for 86k emails):
1. **PostgreSQL** (`scripts/seed_security_groups.py` / `app/services/security_acls.py`): Keyset-paginated anti-join (`LEFT JOIN email_collections WHERE email_id IS NULL`) mapped **`86,007` emails** (`88,743` M:N links) + **`2` docs** in **`18.6 seconds`**.
2. **Vespa Partial Updates (`PUT /document/v1/...`)**: Sends `{"fields": {"security_group_ids": {"assign": [...]}, "collection_ids": {"assign": [...]}}}` with `concurrency=24`. Skips embedding completely—patched all **`86,007` emails + `2` docs** in **`268.7 seconds`** (~`320 docs/sec`, **`0` errors**, **`0` not_found**).

### 6.2 Remaining 400k+ Enron CSV Emails — Single-Transaction Tagging
- In [`app/services/enron.py`](../../app/services/enron.py) (`_flush_chunk`) and [`scripts/ingest_enron.py`](../../scripts/ingest_enron.py):
  - Every chunk inserts `Email`, `EmailAttachment`, and `EmailCollection` in the **same Postgres transaction**.
  - Supports either explicit `--collection-slugs` or POC deterministic `mailbox` SHA-256 routing (`--auto-assign-collections`).
  - When `SyncManager` / `sync_emails_to_vespa` syncs unsynced emails, `compute_email_acls_batch()` resolves `(collection_ids, security_group_ids)` in **one single SQL join per batch** and sends embeddings + ACLs together in **one Vespa `upsert_email` write**.

### 6.3 Live Uploads & Admin Membership Changes
- **File Uploads (`POST /api/v1/connectors/{source}/upload`)**: Users can pick a target Collection (e.g., via the Upload Collection selector in Chat's filter bar) and attach dynamic `custom_metadata` JSON. The backend verifies the user has access to that collection and syncs ACLs immediately to Vespa.
- **SG ↔ Collection Changes (`PUT /api/v1/security/groups/{sg}/collections`)**: Computes the symmetric diff (`old_collections ^ new_collections`) and triggers batched Vespa Partial Updates only for the changed collections.

---

## 7. Moving from POC to Production (Auth Swap Checklist)

All POC-specific pieces are isolated cleanly so production cutover requires **zero changes** to Vespa schemas, YQL filtering, LangGraph tools, or PostgreSQL ACL joins:

| Component | POC (`AUTH_MODE=mock`) | Production (`AUTH_MODE=oidc`) |
| :--- | :--- | :--- |
| **User Identity** | `X-Mock-User-Id` header from `MockUserSwitcher` | Verified `Authorization: Bearer <JWT>` (Entra ID / Okta / Corporate SSO) decoded in `app/core/security.py` |
| **User → SG Resolution** | `mock_users` + `mock_user_security_groups` tables | JWT `groups` claim (or cached Graph `/me/memberOf` lookup for group-overage) matched against `security_groups.external_id` / `slug` |
| **POC Endpoints** | `GET /api/v1/security/mock-users` & `POST /poc/seed-and-backfill` active | Automatically return `404 Not Found` when `AUTH_MODE != mock` |
| **Frontend Header** | Shows `MockUserSwitcher` + `SecurityGroupSelector` | Replace `MockUserSwitcher` with real SSO user profile menu; keep `SecurityGroupSelector` unchanged so users can still narrow among their authorized SGs |
| **Collection Routing** | Deterministic `mailbox` hash for Enron CSV | Explicit connector-to-collection mapping (Outlook/Exchange/OneDrive/Laserfiche sync jobs) + admin CRUD APIs |
