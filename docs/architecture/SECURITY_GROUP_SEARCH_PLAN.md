# Security Group (SG) Scoped Search — Architecture, Decisions & Lead Review Plan

> **Document Purpose**: Complete design specification, discovery Q&A log, architectural trade-offs, and phased implementation plan for implementing **Security Group–scoped search & chat** across PostgreSQL, Vespa, FastAPI/LangGraph RAG, and the Next.js frontend in `vespa-poc`.
>
> **Status**: Design aligned via interactive architecture interview · **Pending Lead Review** on open trade-offs (Section 3) before implementation begins.

---

## 1. Executive Summary

### Production Requirement
- Every authenticated user belongs to **one or more Security Groups (SGs)** sourced from user/identity data.
- Each **Security Group** grants access to **one or more Collections**, and Collections contain emails (and enterprise documents).
- All search, Agentic RAG chat, citation hydration, and corpus analytics MUST strictly filter data to **only the Collections belonging to the user's authorized Security Groups** (fail-closed — zero cross-SG leakage).
- Emails and documents also carry **dynamic metadata**, and users/ingest flows can choose target Collections.

### POC Implementation Goal (No Real Login Yet)
Because `vespa-poc` does not yet have SSO/OIDC login integrated, we will faithfully **simulate the production authorization model**:
1. **Mock User Switcher** in the global `AppShell` header (3–4 demo personas with overlapping SG memberships + an Admin/All-SGs persona) to mimic logged-in user identity.
2. **Multi-Select Security Group Dropdown** in the **Chat tab** scoped strictly to the active user's authorized SGs (with an **"All my groups"** convenience toggle and per-SG collection/email counts).
3. **Fail-Closed Backend Enforcement** via a pluggable FastAPI dependency (`get_security_context`) so swapping from POC mock identity (`AUTH_MODE=mock`) to production JWT/OIDC (`AUTH_MODE=oidc`) requires **zero changes** to Vespa queries, LangGraph tools, or UI filtering.
4. **End-to-End Scope Enforcement** across Chat, Search Explorer, LangGraph tools (`search_emails`, `search_documents`, `get_full_records`, `get_corpus_stats`), Classic RAG fallback, and direct PostgreSQL detail/evidence endpoints.

---

## 2. Design Discovery & Decision Log

Every branch of the design tree was walked through one decision at a time. Below is the exact record of questions asked, alternatives evaluated, and decisions reached.

| # | Design Branch | Question Asked | Alternatives Evaluated | Decision Made & Rationale |
| :---: | :--- | :--- | :--- | :--- |
| **Q1** | **Domain & Index Data Model** | How do SGs, Collections, and Emails relate in Postgres and Vespa? | 1. Relational M:N (`SG <-> Collection <-> Email`) in Postgres + denormalized `security_group_ids` & `collection_ids` on Vespa's single `email` schema<br>2. Flat 1:1 disjoint collections/SGs<br>3. Separate Vespa schemas/indexes per SG<br>4. Direct SG tags on emails (no Collection entity) | **Selected Option 1**: Relational M:N tables in Postgres (source of truth) + denormalized `array<string>` `fast-search` attributes on Vespa's single schema. Avoids schema sprawl in Vespa while supporting real enterprise M:N sharing. |
| **Q2** | **Scope of Enterprise Docs (`doc`)** | How should `doc` (OneDrive/Laserfiche) behave when SGs are active? | 1. Scope `email` strictly AND add `security_group_ids` / `collection_ids` to `doc.sd` + `Document` (unassigned docs stay hidden)<br>2. Disable `search_documents` completely in SG chat<br>3. Keep `doc` globally visible across all SGs | **Selected Option 1**: Both `email` and `doc` enforce SG scoping fail-closed. Prevents cross-SG leakage when "All sources" is selected in Chat, while remaining ready for Laserfiche/OneDrive ACLs. |
| **Q3** | **POC Seed Data & Mapping** | How should we populate SGs, Collections, and map existing emails/docs? | 1. Seed 4–6 realistic enterprise SGs with multiple & shared M:N collections, deterministically partitioning existing emails/docs + CRUD/assign APIs<br>2. Mirror custom production SG names<br>3. 1:1 mailbox-to-SG mapping<br>4. Empty tables + APIs only | **Selected Option 1**: Seed realistic enterprise SGs (e.g., Executive, Trading/Finance, Legal, Operations, IT/Engineering) including shared collections across 2+ SGs to prove M:N behavior, plus REST APIs for managing mappings. |
| **Q4** | **Empty Selection & Fail-Closed Auth** | What happens when 0 SGs are selected, and how should backend prep for prod login? | 1. Fail-closed everywhere (UI disables send at 0 SGs, backend rejects empty SGs via pluggable FastAPI dependency)<br>2. POC convenience unrestricted mode when empty<br>3. Auto-select first SG on load | **Selected Option 1 + "All Groups" toggle**: Backend strictly fails closed (403/422 on empty or unauthorized SGs). UI includes an **"All my groups"** option that explicitly selects all of the active user's authorized SG IDs (never sends an empty/wildcard filter). |
| **Q5** | **Mid-Conversation SG Switch & Hydration Security** | What happens if SGs change mid-thread, and should Postgres hydration (`get_full_records`, Evidence Drawer, `get_corpus_stats`) enforce SGs? | 1. Strict isolation: start new chat on SG change + enforce SG on all Postgres hydration/stats<br>2. Keep thread open on SG change, enforce server-side hydration<br>3. Vespa-only filtering | **Refined via Team Discussion → Led to Q6**: Distinguished between *switching users* vs *narrowing SGs within the same logged-in user's authorized set*. Enforcing SG filtering on Postgres hydration & stats is mandatory in all cases. |
| **Q6** | **Mock User Switcher + SG Filter UX** | Should we add a Mock User Switcher alongside the SG multi-select? | 1. Mock User Switcher (3–4 demo personas + Admin) + multi-select SG filter scoped to that user's SGs. Switching **User** starts a new/isolated chat; changing **SG filter** within the same user keeps the chat open while scoping queries & hydration<br>2. SG multi-select only (no mock user)<br>3. Mock User Switcher only (no SG dropdown) | **Selected Option 1**: Mirrors production cleanly (`User → Authorized SGs → Active SG Filter`). Backend enforces `requested_sgs ⊆ user_authorized_sgs` (HTTP 403 if tampered). Switching user cleanly isolates/resets the chat thread and closes the Evidence Drawer. |
| **Q7** | **Vespa Indexing & Re-sync Strategy** | How should Vespa store/update SG & Collection ACLs when membership changes? | 1. Denormalize `security_group_ids` + `collection_ids` in Vespa; use **Vespa Partial Updates** (`PUT` `assign`) for fast backfill & live SG/collection changes without re-embedding<br>2. Full re-index via `SyncManager` on changes<br>3. Store only `collection_ids` in Vespa and resolve `SGs → Collections` in Postgres at query time | **Proceeding with Option 1 — Flagged for Lead Discussion**: Option 1 is planned for now, with **Option 1 vs Option 3** explicitly documented in Section 3.1 for architectural sign-off with the lead before finalizing production scale behavior. |
| **Q8** | **UI Placement & Tab Scope** | Where should Mock User Switcher & SG dropdown live, and should Explorer enforce SGs? | 1. Mock User Switcher in global `AppShell` header; Multi-Select SG Dropdown in Chat tab; **Search Explorer** (`/explorer`) also enforces active user's SGs<br>2. Both strictly inside Chat tab only<br>3. Both in global `AppShell` header filtering all tabs | **Selected Option 1**: Global header reflects logged-in identity; Chat tab owns the SG multi-select filter; Search Explorer also enforces active user SGs so there is no unguarded backdoor in the UI. |
| **Q9** | **Collection Visibility in Dropdown** | How should underlying Collections appear in the Chat SG dropdown? | 1. Filter at SG level, displaying each SG's associated collections & email count as subtle metadata/subtext inside the dropdown<br>2. Two-level cascading SG → Collection selector<br>3. Hide collection names completely | **Selected Option 1**: Keeps the filter UX clean at the SG level while making the `SG → Collection → Email` hierarchy transparent for end users and stakeholder demos. |
| **Q10** | **New Uploads, Ingestion & Dynamic Metadata** | How should newly uploaded/ingested files get assigned to Collections/SGs? | 1. Optional `collection_ids` on upload/ingest APIs; allow user to **choose the target collection** on upload (fallback to default collection of selected SG); unassigned records stay hidden (fail-closed)<br>2. Require explicit `collection_id` on every call (422 if omitted)<br>3. Auto-assign to global Admin-only Unassigned collection | **Selected Option 1 + User Collection Picker + Dynamic Metadata**: Users can pick the target Collection on upload, and the design must account for **dynamic email/document metadata** (documented in Section 3.2 for lead alignment). |
| **Q11** | **Next Step** | Write design doc first for lead review, or start coding immediately? | 1. Write comprehensive planning & decision doc first and pause for lead review<br>2. Write doc and begin Phase 1 immediately | **Selected Option 1**: Produce this reference document first for lead sign-off before modifying schema/code. |

---

## 3. Open Architectural Discussions & Doubts for Lead Review

> [!IMPORTANT]
> The items below are **explicitly flagged for discussion with the Tech Lead** before locking production behavior. We have documented our default POC recommendation alongside the production trade-offs.

### 3.1 Vespa ACL Storage: Denormalized `security_group_ids` + Partial Updates (Option 1) vs. Query-Time `SG → Collection` Resolution (Option 3)

This is the single most important scale/consistency trade-off in the design.

| Dimension | Option 1 (Current Plan): Store `security_group_ids` + `collection_ids` in Vespa + Partial Updates | Option 3 (Alternative): Store ONLY `collection_ids` in Vespa; Resolve `SGs → Collections` in Postgres at Query Time |
| :--- | :--- | :--- |
| **Query-Time Speed** | Zero extra DB joins for collection expansion; single Vespa YQL `in` filter on `security_group_ids` (tiny list: usually 1–20 SGs per user). | Requires 1 fast indexed Postgres query (or short-TTL cache) to map `user_sgs → collection_ids`, then passes `collection_ids` in Vespa YQL. |
| **Permission Revocation Immediacy** | **Eventual consistency**: Removing Collection X from SG A requires running Vespa Partial Updates on every email in Collection X. If Collection X has 500k emails, revocation lags until the batch finishes (seconds to minutes) unless also guarded at hydration. | **Instantaneous (0 ms lag)**: Removing Collection X from SG A in Postgres immediately stops including Collection X in future YQL queries — **zero Vespa document writes**. |
| **Bulk Admin Reassignment Cost** | High write amplification if an admin moves a 200k-email collection between SGs (200k Vespa `PUT` partial updates — fast without re-embedding, ~500–2,000 docs/sec, but still an async background job with retry/drift handling). | Zero Vespa updates when `SG <-> Collection` mappings change. Vespa only updates when an individual email changes collections. |
| **Large Collection Count Risk** | Unaffected by how many collections an SG owns (1 SG could own 5,000 collections; YQL still only filters by 1 SG ID). | If a user's SGs span **thousands of collections**, the Vespa YQL `collection_ids in (...)` clause grows large (needs benchmarking/chunking or `weightedSet` parameter tuning). |
| **Hybrid Option (Best of Both?)** | Store **both** `collection_ids` and `security_group_ids` in Vespa. In POC, filter by `security_group_ids` (updated via Partial Updates); if production has few collections per user (<500) and strict instant-revocation SLA, switching the YQL clause to filter by Postgres-resolved `collection_ids` is a 10-line change with **no schema re-deploy**! | — |

**Questions for Lead:**
1. Roughly how many **Security Groups per user** and **Collections per Security Group** do we expect in production (e.g., 5–50 collections, or 1,000+)?
2. What is our **ACL revocation SLA** when a Collection is removed from a Security Group (must revocation be immediate `<1s`, or is async partial-update sync acceptable)?
3. Do we like the **Hybrid approach** (store both `collection_ids` and `security_group_ids` in Vespa schema now, so we keep optionality without re-deploying Vespa schemas)?

---

### 3.2 Dynamic Email & Document Metadata Strategy

You noted that we will be dealing with **dynamic metadata** on emails and documents (where different collections, connectors, or tenants may attach arbitrary key-value attributes).

Currently in `vespa-poc`:
- **PostgreSQL**: `emails.headers_metadata` (`JSONB`) and `documents.doc_metadata` (`JSONB`) already store arbitrary dynamic JSON.
- **Vespa**: `doc.sd` stores `metadata_json` (`indexing: summary` only — not searchable/filterable). `email.sd` currently does **not** store `headers_metadata` at all.

**Questions for Lead:**
1. **How will dynamic metadata be used during search/chat?**
   - **Display / LLM context only**: Store in Postgres `JSONB` + `metadata_json` summary field in Vespa (simplest, zero memory overhead).
   - **Exact structured filtering** (e.g., `client_id = "ACME"`, `project_code = "P-402"`): Add a Vespa `map<string, string>` field (with `struct-field key { indexing: attribute; attribute: fast-search }` and `struct-field value { indexing: attribute; attribute: fast-search }`) or `weightedset<string>` encoded as `"key:value"` tokens.
   - **Full-text / Semantic search over metadata values**: Append selected metadata key-value pairs into `embed_text` and/or a BM25 `metadata_text` index field.
2. **Are dynamic metadata schemas defined per Collection** (e.g., Collection "Legal Contracts" defines custom fields `matter_id`, `jurisdiction`) or completely free-form per email/document?

---

### 3.3 Cross-SG Email Deduplication & Shared Mailboxes

Currently in `app/services/vespa.py` (`search_emails`, lines 494–531), Vespa deduplicates folder copies of the same email using `message_id` and `sender|subject|sent_at|len(body)`, attaching `duplicate_folders`.

**Edge Case / Doubt for Lead:**
- Suppose the **same email** (`message_id = <abc@corp.com>`) is ingested into **Collection A (Legal SG)** AND **Collection B (Finance SG)** (e.g., sent from Legal to Finance):
  - **Model A (Single deduplicated `Email` row + M:N `email_collections`)**: One Postgres `Email` row links to both Collection A and Collection B. Wait — what if `folder` or `mailbox` or `headers_metadata` differs between Legal's copy and Finance's copy?
  - **Model B (One `Email` row per `source_file` / collection ingestion, as Enron currently does)**: Each copy is its own `Email` row belonging to its respective collection. Because Vespa **pre-filters by SG before deduplication**, a Finance user only ever sees Finance's copy (Legal's copy is filtered out by Vespa before `duplicate_folders` is built — zero folder/mailbox metadata leak!).
- **Recommendation**: In `vespa-poc`, `Email.source_file` is already `UNIQUE`, and Vespa filters by SG *before* Python-side deduplication — meaning Model B already prevents cross-SG `duplicate_folders` leakage as long as each row's `security_group_ids` reflects only its own collection(s). Confirm with lead whether production ingestion deduplicates emails globally across collections or stores per-collection/per-mailbox copies.

---

### 3.4 Production Identity Provider (IdP) & Group Claims Limits

- **Entra ID (Azure AD) Group Overage Claim**: If a production user belongs to >150–200 security groups, Entra ID omits the `groups` array from the JWT and sends `_claim_names` instead, requiring a Microsoft Graph `/me/memberOf` lookup (cached in Redis/memory with short TTL).
- **Group Identifier Format**: Confirm whether production `SecurityGroup.external_id` will be Entra ID GUIDs (e.g., `d4f2-...`), Okta group IDs, or internal integer/UUID IDs from an existing user service. Storing an `external_id` column on `security_groups` now keeps the mapping clean.

---

### 3.5 Database Migrations Strategy

- Currently `app/db/session.py` uses `Base.metadata.create_all` at startup, which creates **new** tables automatically but does **not** alter existing columns (`ALTER TABLE`) if we add columns to `emails` or `documents`.
- Because our M:N design puts `security_groups`, `collections`, `security_group_collections`, `email_collections`, `document_collections`, `mock_users`, and `mock_user_security_groups` in **brand-new tables**, existing `emails` and `documents` tables need **zero destructive column alterations** for POC!
- **For Production**: Introduce **Alembic** migrations (already tracked in `docs/project/POST_POC_ROADMAP.md`) before deploying to shared staging/production DBs.

---

## 4. Target System Architecture & Data Model

### 4.1 Entity-Relationship Diagram (PostgreSQL)

```mermaid
erDiagram
    MOCK_USER ||--o{ MOCK_USER_SECURITY_GROUP : belongs_to
    SECURITY_GROUP ||--o{ MOCK_USER_SECURITY_GROUP : grants
    SECURITY_GROUP ||--o{ SECURITY_GROUP_COLLECTION : accesses
    COLLECTION ||--o{ SECURITY_GROUP_COLLECTION : assigned_to
    COLLECTION ||--o{ EMAIL_COLLECTION : contains
    EMAIL ||--o{ EMAIL_COLLECTION : indexed_in
    COLLECTION ||--o{ DOCUMENT_COLLECTION : contains
    DOCUMENT ||--o{ DOCUMENT_COLLECTION : indexed_in

    MOCK_USER {
        uuid id PK
        string username UK
        string display_name
        string email
        string role_label
        boolean is_admin
    }

    SECURITY_GROUP {
        uuid id PK
        string slug UK
        string name
        string external_id "Nullable Entra/Okta ID"
        text description
        datetime created_at
    }

    COLLECTION {
        uuid id PK
        string slug UK
        string name
        text description
        jsonb metadata_schema "Optional dynamic metadata config"
        datetime created_at
    }

    SECURITY_GROUP_COLLECTION {
        uuid security_group_id PK,FK
        uuid collection_id PK,FK
    }

    EMAIL_COLLECTION {
        uuid email_id PK,FK
        uuid collection_id PK,FK
        jsonb custom_metadata "Optional per-collection dynamic metadata"
    }

    DOCUMENT_COLLECTION {
        uuid document_id PK,FK
        uuid collection_id PK,FK
        jsonb custom_metadata
    }
```

> [!NOTE]
> Keeping `mock_users` and `mock_user_security_groups` cleanly separated from `security_groups` and `collections` means when real SSO/OIDC arrives in production, you simply disable `mock_users` (`AUTH_MODE=oidc`) while retaining 100% of `security_groups`, `collections`, and join tables.

---

### 4.2 Vespa Schema Updates (`email.sd` & `doc.sd`)

Add two `fast-search` multi-value string attributes (and optional dynamic metadata summary) to **both** `vespa/app/schemas/email.sd` and `vespa/app/schemas/doc.sd`:

```vespa
field security_group_ids type array<string> {
    indexing: summary | attribute
    attribute: fast-search
}

field collection_ids type array<string> {
    indexing: summary | attribute
    attribute: fast-search
}

# Optional for dynamic email metadata (see Section 3.2 for Lead sign-off on indexing mode)
field metadata_json type string {
    indexing: summary
}
```

#### Why `attribute: fast-search` Matters in Vespa
- In Vespa, `nearestNeighbor(embedding, q_emb)` performs **pre-filtering** over attribute posting lists before HNSW graph traversal.
- Marking `security_group_ids` and `collection_ids` as `attribute: fast-search` builds an in-memory B-tree/dictionary posting list so filtering `security_group_ids in ("sg_finance", "sg_legal")` executes in sub-millisecond time **before** vector similarity ranking — ensuring:
  1. **Zero unauthorized leakage** into candidate pools or RRF reranking.
  2. **High recall (`top_k` accuracy)**: Vespa returns the top `K` matches *inside* the allowed SGs instead of fetching global top `K` and post-filtering down to 0 hits!

#### Vespa YQL Filter Clause
Every email and document search query appends a mandatory, non-optional ACL predicate:

```sql
-- Example YQL for a user with active SGs ["sg-finance", "sg-legal"]
select * from email
where (({targetHits:50}nearestNeighbor(embedding, q_emb)) or userQuery())
  and (security_group_ids in ("sg-finance", "sg-legal"))
```

- All SG IDs are validated server-side against UUID/slug allowlists (never raw interpolated user strings) before building YQL.
- If `security_group_ids` is empty, **the query is never sent to Vespa** (fail-closed error / empty result).

#### Fast Vespa Partial Updates (No Re-Embedding!)
When seeding existing emails or updating `SG <-> Collection` mappings, we use Vespa's Document v1 **Partial Update (`PUT`)**:

```json
PUT /document/v1/{namespace}/email/docid/{email_id}
{
  "fields": {
    "security_group_ids": { "assign": ["sg-finance", "sg-legal"] },
    "collection_ids": { "assign": ["col-q4-trading", "col-exec-briefings"] }
  }
}
```
- Updates only the in-memory attributes in Vespa without invoking the ONNX `bge_base` embedder (`~10x–50x` faster than full re-indexing).
- Standard full `upsert_email` / `upsert_document` will also populate `security_group_ids` and `collection_ids` for all newly synced records and full re-indexes.

---

### 4.3 Security Boundary & Production Auth Handoff

#### Pluggable FastAPI Dependency (`app/core/security.py`)

```mermaid
flowchart LR
    REQ["Incoming Request<br/>(Headers + Optional requested_sg_ids)"] --> MODE{"AUTH_MODE"}
    MODE -->|"mock (POC)"| MOCK["Read X-Mock-User-Id header<br/>Load User + Authorized SGs from Postgres"]
    MODE -->|"oidc (Production)"| JWT["Verify Bearer JWT / User Service<br/>Extract User + Authorized SGs"]
    MOCK --> VAL["Validate requested_sg_ids"]
    JWT --> VAL
    VAL -->|"Empty effective SGs"| E422["403 / 422 Fail-Closed"]
    VAL -->|"Any SG not in user.authorized_sgs"| E403["403 Forbidden (Tamper Blocked)"]
    VAL -->|"Valid subset"| CTX["SecurityContext<br/>user_id, authorized_sg_ids,<br/>effective_sg_ids, effective_collection_ids"]
```

**Rules Enforced by `SecurityContext`:**
1. **Fail-Closed Default**: Missing user identity or empty effective SG list raises `403 Forbidden` (or `422` when user explicitly deselected all SGs).
2. **Subset Authorization Check**: `effective_sg_ids` MUST be a non-empty subset of `user.authorized_sg_ids`. If a client manually injects an unauthorized SG ID in the payload, the backend immediately rejects with `403 Forbidden`.
3. **Production Swap**: Moving to production only replaces the identity extractor behind `AUTH_MODE=oidc` (decoding Entra ID/Okta JWT or calling your user service). Zero downstream code changes.

#### Complete Data-Leakage Prevention Audit (Every Touchpoint)

| Layer / File | Existing Behavior | Required SG Enforcement |
| :--- | :--- | :--- |
| `app/services/vespa.py` (`search_emails`, `search_documents`, `retrieve_for_rag`) | No ACL filter | Require `security_group_ids: list[str]` (raise `ValueError` if empty). Always inject `security_group_ids in (...)` into YQL. |
| `app/agent/tools.py` (`search_emails`, `search_documents`) | Passes user filters from `ctx.req` | Always pass `ctx.security.effective_sg_ids` (immutable from LLM tool arguments — LLM can NEVER override or drop SGs). |
| `app/agent/tools.py` (`get_full_records`) | `SELECT Email WHERE id IN (...)` | Join `email_collections` + `security_group_collections` filtered by `ctx.security.effective_sg_ids` (same for `Document`). Out-of-scope IDs are silently excluded / refused. |
| `app/agent/tools.py` (`get_corpus_stats`) | Counts ALL Postgres rows | Count ONLY distinct emails/attachments/docs accessible under `ctx.security.effective_sg_ids`. |
| `app/services/agentic_rag.py` (Classic RAG fallback) | `_fetch_full_records_from_postgres` + relaxed filter fallback | Enforce `effective_sg_ids` on Postgres hydration AND ensure the `relaxed` fallback retrieval **never drops `security_group_ids`**. |
| `app/api/routes/rag.py` (`/chat`, `/chat/stream`, `/retrieve`) | Unauthenticated | Inject `SecurityContext = Depends(get_security_context)`, validate `payload.security_group_ids ⊆ ctx.authorized_sg_ids`. |
| `app/api/routes/vespa.py` (`/emails/search`, `/search`) | Unauthenticated | Enforce `SecurityContext` so **Search Explorer** (`/explorer`) is strictly SG-scoped. |
| `app/api/routes/emails.py` (`GET /emails`, `GET /emails/{id}`, `GET /emails/stats`) | Unauthenticated | Filter list/stats by `effective_sg_ids`; return `404` / `403` on `GET /emails/{id}` (used by **Evidence Drawer**) if email is outside active SGs. |
| `app/api/routes/documents.py` (`GET /documents`, `GET /documents/{id}`) | Unauthenticated | Same SG enforcement as emails. |
| `app/api/routes/connectors.py` (`/upload`, `/ingest`) | No collection assignment | Accept `collection_ids` (and optional `custom_metadata` JSON); verify user has access to target collection(s) before attaching; auto-compute `security_group_ids` on Vespa sync. |

---

## 5. POC Seed Data Strategy

To make testing and stakeholder demos immediate and convincing, we will provide an idempotent seed script (`scripts/seed_security_groups.py` + optional admin endpoint):

### 5.1 Demo Security Groups & Collections (M:N Overlap)

| Security Group (`slug`) | Collections Assigned | Purpose / Test Scenario |
| :--- | :--- | :--- |
| **Executive Leadership** (`sg-executive`) | `col-exec-board`, `col-company-announcements` *(shared)*, `col-outlook-demo` *(shared)* | Tests senior access + shared collections |
| **Trading & Finance** (`sg-finance`) | `col-enron-trading`, `col-budget-procurement` *(shared)*, `col-company-announcements` *(shared)* | Tests heavy Enron volume + cross-SG shared procurement docs |
| **Legal & Compliance** (`sg-legal`) | `col-legal-contracts`, `col-budget-procurement` *(shared)* | Tests sensitive legal isolation + shared procurement overlap with Finance |
| **Operations & HR** (`sg-operations`) | `col-ops-scheduling`, `col-company-announcements` *(shared)* | Tests disjoint operational mailboxes |
| **IT & Engineering** (`sg-engineering`) | `col-it-infra`, `col-outlook-demo` *(shared)* | Tests engineering/Outlook demo emails & technical docs |

### 5.2 Demo Mock Users (Mimicking Production Login)

| Mock User | Assigned Security Groups | What It Tests |
| :--- | :--- | :--- |
| **Priya Menon (Finance & Legal)** | `sg-finance`, `sg-legal` | Multi-SG user narrowing between 1 or 2 SGs + shared collection dedup |
| **Arjun Rao (Engineering)** | `sg-engineering` | Single-SG strict isolation (cannot see Legal/Finance emails even if asking directly!) |
| **Meera Krishnan (Executive & Ops)** | `sg-executive`, `sg-operations` | Cross-department executive visibility |
| **Gokul Nair (Platform Admin)** | *All 5 SGs* | Full corpus visibility & "All my groups" verification |

### 5.3 Deterministic Assignment of Existing Records
- Partition existing PostgreSQL `emails` deterministically by `source_system` + hash of `mailbox` (and explicit rules for Outlook/Exchange demo emails) into the seeded collections.
- Partition existing `documents` (OneDrive/Laserfiche/Manual) into matching collections (e.g., procurement policies → `col-budget-procurement`, contracts → `col-legal-contracts`, tech specs → `col-it-infra`).
- Run Vespa Partial Updates (`PUT assign`) to backfill `security_group_ids` and `collection_ids` on all already-synced Vespa documents in seconds.

---

## 6. Frontend UI / UX Plan

### 6.1 Global `AppShell` Top Header (`frontend/src/components/shared/app-shell.tsx`)
- Add a clean **Mock User Switcher** dropdown pill on the right side of the header (displaying user avatar initials, name, and count of assigned SGs, tagged subtly with a `POC Persona` badge).
- **On User Switch**:
  1. Updates `activeMockUserId` in `ui-store.ts` (persisted in `sessionStorage` or `localStorage`).
  2. Resets `selectedSecurityGroupIds` to the new user's authorized SGs (`All my groups` by default).
  3. **Starts a fresh / user-partitioned chat session** in `chat-store.ts` and calls `closeCitation()` so zero messages or citations leak across users.
  4. Invalidates TanStack Query caches (`emails`, `vespa`, `stats`, `security-groups`) so all counts refresh immediately for the new user.

### 6.2 Chat Tab Multi-Select SG Dropdown (`ChatWorkspace` / `ChatComposer`)
- Placed prominently in the Chat tab (top scoped context bar or directly integrated with `ChatComposer` so the user always sees their active security scope before typing).
- **Features**:
  - **Multi-select checklist** showing ONLY the active user's authorized Security Groups.
  - **"All my groups"** quick toggle at the top (checks/unchecks all authorized SGs; sends explicit list of authorized SG IDs to backend).
  - **Rich subtext per SG**: Shows associated **Collection names** and **email/doc counts** (e.g., `Trading & Finance · 3 collections (Trading Desk, Budget & Procurement, Announcements) · 4,820 emails`).
  - **Fail-Closed Empty State**: If the user unchecks every SG (`selectedSecurityGroupIds.length === 0`), display an inline amber notice (`Select at least one Security Group to search or chat`) and **disable the Send button / Enter submit** until at least 1 SG is selected.
  - **Same-User SG Filter Change**: Stays in the current chat thread without wiping history, while all subsequent queries, LangGraph tool calls, and citation hydrations strictly enforce the newly selected SG subset.
  - **Upload Collection Picker**: When uploading a file via Chat `+` / drag-and-drop (or Connectors Hub), allow choosing a target Collection from the collections accessible under the user's selected SGs (with a sensible default pre-selected and optional dynamic metadata fields).

### 6.3 Search Explorer (`/explorer`) & HTTP Client
- Update `frontend/src/services/http/client-pool.ts` (and the SSE stream proxy route `frontend/src/app/api/backend/api/v1/rag/chat/stream/route.ts`) to forward the `X-Mock-User-Id` header on every API call.
- Update `SearchExplorer` (`frontend/src/components/explorer/search-explorer.tsx`) to display the active user's SG scope (and optional SG multi-select filter within their authorized SGs) so Explorer enforces the exact same security boundary as Chat.

---

## 7. New Backend API Surface

| Endpoint | Method | Purpose |
| :--- | :---: | :--- |
| `/api/v1/security/mock-users` | `GET` | List POC mock users with their authorized SGs (disabled automatically when `AUTH_MODE != mock`) |
| `/api/v1/security/me` | `GET` | Return current resolved user (from mock header or prod JWT), authorized SGs, collections per SG, and scoped email/doc counts |
| `/api/v1/security/groups` | `GET` / `POST` | List / create Security Groups |
| `/api/v1/security/collections` | `GET` / `POST` | List / create Collections (with optional dynamic `metadata_schema`) |
| `/api/v1/security/groups/{sg_id}/collections` | `PUT` | Assign/unassign Collections to a Security Group + trigger Vespa Partial Updates |
| `/api/v1/security/collections/{col_id}/assign` | `POST` | Assign email IDs or document IDs (with optional dynamic `custom_metadata`) to a Collection + trigger Vespa Partial Updates |

---

## 8. Phased Implementation Plan

1. **Phase 1 — PostgreSQL Models, Seed Script & Security APIs**
   - Add `SecurityGroup`, `Collection`, `SecurityGroupCollection`, `EmailCollection`, `DocumentCollection`, `MockUser`, `MockUserSecurityGroup` to `app/db/models.py`.
   - Build `app/core/security.py` (`get_security_context`, `AUTH_MODE=mock|oidc`, fail-closed subset validation).
   - Add `/api/v1/security/*` router (`app/api/routes/security.py`) and `scripts/seed_security_groups.py`.
2. **Phase 2 — Vespa Schema & Fast Partial-Update Sync**
   - Add `security_group_ids` and `collection_ids` (`array<string>`, `attribute: fast-search`) to `vespa/app/schemas/email.sd` and `vespa/app/schemas/doc.sd`, plus `metadata_json` summary on `email.sd`.
   - Deploy updated Vespa application via `vespa/deploy.py`.
   - Add `partial_update_email_acls` / `partial_update_doc_acls` (batched concurrent `PUT` `assign`) and populate SG/collection arrays in `upsert_email`, `upsert_document`, and `SyncManager`.
3. **Phase 3 — Backend Retrieval, Agent & Endpoint Enforcement**
   - Enforce mandatory `security_group_ids` in `VespaClient` (`search_emails`, `search_documents`, `retrieve_for_rag`).
   - Enforce `SecurityContext` in `app/agent/tools.py` (`search_emails`, `search_documents`, `get_full_records`, `get_corpus_stats`), `app/services/agentic_rag.py`, `app/api/routes/rag.py`, `vespa.py`, `emails.py`, `documents.py`, and `connectors.py` (with collection selection + dynamic metadata on upload).
4. **Phase 4 — Frontend Persona Switcher, SG Multi-Select & Explorer Alignment**
   - Extend `ui-store.ts`, `chat-store.ts` (user-isolated threads), `client-pool.ts`, and SSE route proxy with `X-Mock-User-Id` and `security_group_ids`.
   - Build `MockUserSwitcher` in `AppShell`, `SecurityGroupMultiSelect` in Chat tab (with "All my groups", collection/email counts, fail-closed empty state, upload collection picker), and SG scoping in `SearchExplorer`.
5. **Phase 5 — Verification & Negative Security Testing**
   - **Isolation test**: Query a known Legal email as Engineering user → **0 hits** in both Chat and Explorer.
   - **Tamper test**: Send `security_group_ids: ["sg-legal"]` with Engineering's `X-Mock-User-Id` header → **HTTP 403 Forbidden**.
   - **Fail-closed test**: Send empty `security_group_ids: []` or missing user header → **HTTP 403 / 422**.
   - **Multi-SG & M:N test**: Select 1 SG vs 2 SGs vs "All my groups" as Finance+Legal user; verify shared collection emails appear without duplication and narrow cleanly when unchecking 1 SG.
   - **Hydration test**: Attempt `GET /api/v1/emails/{legal_email_id}` or `get_full_records` as Engineering user → **403 / 404 / excluded**.
   - **Persona switch test**: Switch Mock User in header → chat thread resets/isolates, Evidence Drawer closes, and corpus stats update immediately.

---

## 9. Ingestion & Backfill Plan for 80k Existing + 400k+ Remaining Emails

Because `vespa-poc` already has **~80,000 emails ingested** and **400,000+ Enron CSV rows remaining**, we handle existing and new records through two complementary paths so **zero existing embeddings are wasted** and **all new rows get SG/Collection tags on first write**.

### 9.1 The 80k Already-Ingested Emails (One-Time Fast Backfill — No Re-Embedding)

1. **PostgreSQL Bulk Mapping (~2–5 seconds)**:
   - Run a single idempotent SQL backfill (`scripts/seed_security_groups.py`) inserting into `email_collections` using a **deterministic rule on `mailbox` + `source_system`** (e.g., consistent hash of `mailbox` across the seeded Enron collections, plus explicit mappings for `outlook`/`exchange` demo emails).
   - Hashing by `mailbox` (rather than random per row) guarantees that all emails from the same custodian (e.g., `allen-p`, `lay-k`, `skilling-j`) consistently land in the **same Collection(s) & Security Group(s)** across both the 80k existing rows and the 400k remaining rows.
2. **Vespa Partial-Update Backfill (~1–3 minutes, Zero Re-Embedding)**:
   - Deploy the updated `email.sd` (adding `security_group_ids` + `collection_ids` with `attribute: fast-search`).
   - Run a batched concurrent **Vespa Partial Update** job (`PUT /document/v1/{ns}/email/docid/{id}` with `assign` on `security_group_ids` & `collection_ids`) for all emails where `vespa_synced = True` (`batch_size=1000`, `concurrency=16..32`).
   - **Why this matters**: Full re-indexing runs the ONNX `bge_base` embedder (`~25 emails/sec` ≈ 53 min for 80k). Vespa Partial Updates skip embedding completely and patch only the in-memory attributes at `~500–2,000 docs/sec`.

### 9.2 The 400k+ Remaining Enron Emails (Tag During Ingestion!)

Extend `_flush_chunk()` in `app/services/enron.py`, `POST /api/v1/emails/ingest/enron`, and `scripts/ingest_enron.py` to assign Collections **inside the same Postgres transaction** as the email & attachment insert:

```mermaid
flowchart LR
    CSV["Enron CSV<br/>(Rows 80k -> 517k)"] --> PARSE["parse_enron_row()"]
    PARSE --> ROUTE["Collection Resolver<br/>(Explicit --collection-ids OR<br/>Deterministic mailbox rule)"]
    ROUTE --> PG["Single PG Transaction (_flush_chunk)<br/>1. INSERT emails (RETURNING id, mailbox)<br/>2. INSERT email_attachments<br/>3. INSERT email_collections"]
    PG --> SYNC["SyncManager / sync_emails_to_vespa()<br/>Batch SQL JOIN: email -> collections -> SGs<br/>Single Vespa upsert_email() (Embed + ACLs together)"]
```

Support **two ingestion modes** on `scripts/ingest_enron.py` and `POST /api/v1/emails/ingest/enron`:

1. **Mode A — Deterministic Auto-Routing (`--auto-assign-collections`, default for bulk Enron)**:
   - Maps each chunk's `mailbox` through the exact same deterministic function used for the 80k backfill (including optional shared-collection rules so select mailboxes belong to 2+ collections/SGs).
   - Bulk-inserts `email_collections` rows via `pg_insert(EmailCollection).values(...).on_conflict_do_nothing()` in the same commit (<5 ms overhead per 500-row chunk).
2. **Mode B — Explicit Target Collection(s) (`--collection-slugs col-enron-trading` or API `collection_ids`)**:
   - Assigns every email in that ingestion run to the explicitly chosen Collection(s) (plus optional batch-level dynamic `custom_metadata`).
   - Useful for targeted corpus slicing (e.g., loading 100k rows into a specific Collection) or testing custom production collections.

**Single-Pass Vespa Sync for the 400k+ Remaining Rows**:
- Because newly ingested rows have `vespa_synced = False`, when `sync_emails_to_vespa()` / `SyncManager` runs, it resolves `(email_id -> collection_ids, security_group_ids)` in **one batch SQL query** per 500–1,000 email batch and writes embeddings + `security_group_ids` + `collection_ids` in **one single Vespa `upsert_email` call**.

### 9.3 Live Connectors & User Uploads (`app/connectors/registry.py`)

- `POST /api/v1/connectors/{source_system}/ingest`: Accept optional `collection_ids` (at batch level and/or per email/document item) + dynamic `custom_metadata` JSON.
- `POST /api/v1/connectors/{source_system}/upload`: Accept `collection_ids` (chosen by the user in the UI upload modal/picker) + optional dynamic `custom_metadata` JSON.
- Security check: Validate that the active user's authorized SGs have access to the chosen `collection_ids` before assigning. Records ingested without any collection remain **fail-closed (hidden)** until assigned.

### 9.4 Scale Notes for 500k Total Emails
- **CSV Resume Speed**: Currently `app/services/enron.py` uses `itertools.islice(reader, start_row, ...)` which scans from line 0 on every invocation. When ingesting the remaining 400k+ rows, use larger batches (e.g., `--limit 100000 --chunk-size 1000`) or upgrade `IngestionCheckpoint` with `last_byte_offset` for O(1) file seeking.
- **Vespa Memory Impact of ACL Attributes**: `security_group_ids` and `collection_ids` have **very low cardinality** (5–100 unique strings across 500k emails), so `attribute: fast-search` adds negligible RAM overhead (~tens of MB) compared to the `768d bfloat16` HNSW index.

