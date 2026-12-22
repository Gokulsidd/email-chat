"""Typed LangChain/LangGraph tools backed by fastembed, Vespa HNSW, Cross-Encoder reranking, and PostgreSQL."""

from __future__ import annotations

from datetime import datetime, timezone
import time
from typing import Any
from uuid import UUID

from langchain_core.tools import BaseTool, tool
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.agent.state import AgentRunContext
from app.db.models import (
    Document,
    DocumentCollection,
    Email,
    EmailAttachment,
    EmailCollection,
)
from app.schemas.rag import RagContextItem
from app.services.embeddings import embedding_service
from app.services.vespa import vespa_client


def _format_ts(ts: int | None) -> str:
    if not ts:
        return "unknown date"
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")


def _format_tool_observations(items: list[RagContextItem], max_chars: int = 900) -> str:
    if not items:
        return "No matching records found."
    lines: list[str] = []
    for item in items:
        meta = [f"{item.source_type}/{item.source_system}", _format_ts(item.sent_at)]
        if item.sender:
            meta.append(f"from={item.sender}")
        if item.attachment_names:
            meta.append("attachments=" + ", ".join(item.attachment_names[:5]))
        rerank_score = (item.metadata or {}).get("rerank_score")
        if rerank_score is not None:
            meta.append(f"rerank={rerank_score}")
        snippet = (item.content_snippet or "").strip().replace("\r\n", "\n")[:max_chars]
        lines.append(f"[{item.citation_id}] {item.title} ({', '.join(meta)})\n{snippet}")
    return "\n\n".join(lines)


def _clean_opt_str(v: Any) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    if not s or s.lower() in {"none", "null", "n/a", "nil", "any", "all"}:
        return None
    return s


def _clean_opt_bool(v: Any) -> bool | None:
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return v
    s = str(v).strip().lower()
    if s in {"true", "yes", "1"}:
        return True
    if s in {"false", "no", "0", "none", "null"}:
        return False
    return None


def _clamp_top_k(v: Any) -> int:
    try:
        n = int(v)
    except (TypeError, ValueError):
        return 5
    return max(1, min(10, n))


class SearchEmailsInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    query: str = Field(
        default="",
        description=(
            "Semantic or keyword search topic (subject, body, attachments). "
            "Leave EMPTY string '' when the user only asks for emails from/by a sender without a topic."
        ),
    )
    sender: str | None = Field(
        default=None,
        description="Sender name or email address to filter by (e.g. 'Muthu', 'Gokul', 'Phillip Allen').",
    )
    recipient: str | None = Field(
        default=None,
        description="Recipient name or email address to filter by (e.g. 'Priya', 'Arora', 'meera.krishnan@xectec.io').",
    )
    has_attachments: bool | None = Field(
        default=None,
        description="Set true ONLY if the user specifically asks for emails with attachments, PDFs, spreadsheets, or files.",
    )
    date_from: str | None = Field(
        default=None,
        description="Optional start date in ISO format YYYY-MM-DD or YYYY-MM (e.g. '2026-12-01' or '2026-12').",
    )
    date_to: str | None = Field(
        default=None,
        description="Optional end date in ISO format YYYY-MM-DD or YYYY-MM (e.g. '2026-12-31' or '2026-12').",
    )
    folder: str | None = Field(default=None, description="Optional email folder filter.")
    top_k: int = Field(default=5, description="Maximum number of emails to return (1 to 10).")

    @field_validator("query", mode="before")
    @classmethod
    def _v_query(cls, v: Any) -> str:
        return "" if v is None else str(v).strip()

    @field_validator("sender", "recipient", "date_from", "date_to", "folder", mode="before")
    @classmethod
    def _v_opt_str(cls, v: Any) -> str | None:
        return _clean_opt_str(v)

    @field_validator("has_attachments", mode="before")
    @classmethod
    def _v_bool(cls, v: Any) -> bool | None:
        return _clean_opt_bool(v)

    @field_validator("top_k", mode="before")
    @classmethod
    def _v_top_k(cls, v: Any) -> int:
        return _clamp_top_k(v)


class SearchDocumentsInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    query: str = Field(
        default="",
        description="Semantic or keyword query to search across OneDrive, Laserfiche, and uploaded enterprise documents.",
    )
    doc_source: str | None = Field(
        default=None,
        description="Optional connector filter such as 'onedrive' or 'laserfiche'.",
    )
    top_k: int = Field(default=5, description="Maximum number of documents to return (1 to 10).")

    @field_validator("query", mode="before")
    @classmethod
    def _v_query(cls, v: Any) -> str:
        return "" if v is None else str(v).strip()

    @field_validator("doc_source", mode="before")
    @classmethod
    def _v_src(cls, v: Any) -> str | None:
        return _clean_opt_str(v)

    @field_validator("top_k", mode="before")
    @classmethod
    def _v_top_k(cls, v: Any) -> int:
        return _clamp_top_k(v)


class GetFullRecordsInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    citation_ids: list[str] | None = Field(
        default=None,
        description=(
            "List of citation IDs from the conversation to read in full from PostgreSQL (e.g. ['C1', 'C2']). "
            "Leave empty or null to load ALL citations referenced in the previous turn."
        ),
    )

    @field_validator("citation_ids", mode="before")
    @classmethod
    def _v_cids(cls, v: Any) -> list[str] | None:
        if v is None or v == "":
            return None
        if isinstance(v, str):
            parts = [p.strip() for p in v.replace("[", "").replace("]", "").split(",") if p.strip()]
            return parts or None
        if isinstance(v, list):
            parts = [str(p).strip() for p in v if p is not None and str(p).strip()]
            return parts or None
        return None


def build_agent_tools(ctx: AgentRunContext) -> list[BaseTool]:
    """Create request-bound LangGraph tools that emit structured trace steps and collect citations."""

    @tool("search_emails", args_schema=SearchEmailsInput)
    async def search_emails(
        query: str = "",
        sender: str | None = None,
        recipient: str | None = None,
        has_attachments: bool | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        folder: str | None = None,
        top_k: int = 5,
    ) -> str:
        """Search indexed enterprise emails (Enron/Outlook/Exchange) in Vespa using explicit 768-dim bfloat16 vectors, BM25, RRF, structured sender/recipient/date filters, and Cross-Encoder reranking."""
        clean_query = (query or "").strip()
        effective_sender = ctx.req.sender or (sender.strip() if sender else None)
        effective_recipient = ctx.req.recipient or (recipient.strip() if recipient else None)
        effective_attachments = (
            ctx.req.has_attachments if ctx.req.has_attachments is not None else has_attachments
        )
        effective_date_from = ctx.req.date_from or (date_from.strip() if date_from else None)
        effective_date_to = ctx.req.date_to or (date_to.strip() if date_to else None)
        effective_folder = ctx.req.folder or (folder.strip() if folder else None)
        effective_mailbox = ctx.req.mailbox
        effective_mode = ctx.req.mode
        effective_top_k = min(max(1, top_k), ctx.req.top_k or 10)

        # Respect explicit user source selection if they restricted UI to docs only
        if ctx.req.sources and "email" not in ctx.req.sources:
            return "Email search is disabled by the user's current source filter (docs only)."

        # Immutable server-side Security Group ACL (LLM cannot drop or override)
        if ctx.security is None or not ctx.security.effective_sg_slugs:
            return "Access denied: no authorized Security Groups active for this request."
        sg_slugs = list(ctx.security.effective_sg_slugs)

        # Step A: Explicit 768-dim query embedding via fastembed when vector search applies
        query_vector: list[float] | None = None
        if clean_query and effective_mode in ("hybrid", "semantic"):
            emb_res = await embedding_service.embed_query(clean_query)
            if emb_res is not None:
                query_vector = emb_res.vector
                ctx.add_trace(
                    action="embed_query",
                    tool="fastembed_bge_small",
                    query=clean_query,
                    filters={
                        "model": emb_res.model,
                        "dims": emb_res.dims,
                        "l2_norm": emb_res.l2_norm,
                        "cache_hit": emb_res.cache_hit,
                    },
                    hits_returned=0,
                    latency_ms=emb_res.latency_ms,
                    note=f"Embedded query into {emb_res.dims}-dim unit vector {emb_res.preview}...",
                )

        # Step B: Vespa HNSW + BM25 + RRF search (fetch wider pool when reranking a topic query)
        candidate_limit = max(effective_top_k * 3, 15) if clean_query else effective_top_k
        vespa_res = await vespa_client.search_emails(
            query=clean_query,
            sender=effective_sender,
            recipient=effective_recipient,
            mailbox=effective_mailbox,
            folder=effective_folder,
            has_attachments=effective_attachments,
            date_from=effective_date_from,
            date_to=effective_date_to,
            limit=candidate_limit,
            ranking=effective_mode,
            snippet_chars=1200,
            deduplicate=True,
            query_vector=query_vector,
            security_group_ids=sg_slugs,
        )

        raw_hits = vespa_res.get("hits", [])
        tool_label = (
            "vespa_sender_filter_search"
            if ((effective_sender or effective_recipient or effective_date_from or effective_date_to) and not clean_query)
            else "vespa_vector_email_search"
        )
        ctx.add_trace(
            action="retrieve",
            tool=tool_label,
            query=clean_query or f"sender:{effective_sender or '*'} to:{effective_recipient or '*'}",
            filters={
                "mode": effective_mode if clean_query else "unranked_recency",
                "vector_source": vespa_res.get("vector_source", "none"),
                "security_groups": sg_slugs,
                "sender": effective_sender,
                "recipient": effective_recipient,
                "date_from": effective_date_from,
                "date_to": effective_date_to,
                "has_attachments": effective_attachments,
                "folder": effective_folder,
            },
            hits_returned=len(raw_hits),
            latency_ms=vespa_res.get("latency_ms", 0.0),
            note=f"Vespa returned {len(raw_hits)} deduplicated candidate(s) (total_hits={vespa_res.get('total_hits', 0)})",
        )

        candidates = [
            RagContextItem(
                citation_id="C0",
                source_type="email",
                source_system=hit.get("source_system") or "enron_csv",
                document_id=hit["id"],
                title=hit.get("subject") or "(no subject)",
                content_snippet=(hit.get("body_preview") or "")[:1200],
                score=float(hit.get("relevance") or 0.0),
                sender=hit.get("sender") or None,
                recipients=hit.get("recipients") or [],
                sent_at=hit.get("sent_at"),
                attachment_names=hit.get("attachment_names") or [],
                metadata={
                    "message_id": hit.get("message_id"),
                    "source_file": hit.get("source_file"),
                    "mailbox": hit.get("mailbox"),
                    "folder": hit.get("folder"),
                    "has_attachments": hit.get("has_attachments"),
                    "duplicate_folders": hit.get("duplicate_folders", []),
                },
            )
            for hit in raw_hits
        ]

        # Step C: Cross-Encoder reranking + abstention gate (only when searching by topic text)
        final_items = candidates[:effective_top_k]
        if clean_query and len(candidates) > 0:
            rr = await embedding_service.rerank(
                query=clean_query,
                items=candidates,
                top_k=effective_top_k,
                # Do not hard-drop when an explicit sender filter already narrowed exact emails
                apply_abstention_gate=not bool(
                    effective_sender or effective_recipient or effective_date_from or effective_date_to
                ),
            )
            final_items = rr.items
            if rr.model != "disabled":
                ctx.add_trace(
                    action="rerank",
                    tool="fastembed_cross_encoder",
                    query=clean_query,
                    filters={
                        "model": rr.model,
                        "candidates_in": rr.input_count,
                        "kept": rr.output_count,
                        "dropped_noise": rr.dropped_low_relevance,
                        "top_score": rr.top_score,
                    },
                    hits_returned=rr.output_count,
                    latency_ms=rr.latency_ms,
                    note=f"Reranked {rr.input_count} -> {rr.output_count} hit(s) (dropped {rr.dropped_low_relevance} low-relevance)",
                )

        registered = ctx.register_citations(final_items)
        if not registered:
            return (
                f"No relevant emails found for query='{clean_query}', sender={effective_sender}, "
                f"has_attachments={effective_attachments}. Do NOT invent emails."
            )
        return _format_tool_observations(registered, max_chars=900)

    @tool("search_documents", args_schema=SearchDocumentsInput)
    async def search_documents(
        query: str,
        doc_source: str | None = None,
        top_k: int = 5,
    ) -> str:
        """Search uploaded or synced enterprise documents (OneDrive, Laserfiche, PDFs, DOCX, XLSX) in Vespa using explicit 384-dim query vectors and Cross-Encoder reranking."""
        clean_query = (query or "").strip()
        if not clean_query:
            return "Please provide a non-empty search query for documents."
        if ctx.req.sources and "doc" not in ctx.req.sources:
            return "Document search is disabled by the user's current source filter (emails only)."
        if ctx.security is None or not ctx.security.effective_sg_slugs:
            return "Access denied: no authorized Security Groups active for this request."
        sg_slugs = list(ctx.security.effective_sg_slugs)

        effective_source = ctx.req.doc_source or (doc_source.strip().lower() if doc_source else None)
        effective_mode = ctx.req.mode
        effective_top_k = min(max(1, top_k), ctx.req.top_k or 10)

        query_vector: list[float] | None = None
        if effective_mode in ("hybrid", "semantic"):
            emb_res = await embedding_service.embed_query(clean_query)
            if emb_res is not None:
                query_vector = emb_res.vector
                ctx.add_trace(
                    action="embed_query",
                    tool="fastembed_bge_small",
                    query=clean_query,
                    filters={
                        "model": emb_res.model,
                        "dims": emb_res.dims,
                        "cache_hit": emb_res.cache_hit,
                    },
                    hits_returned=0,
                    latency_ms=emb_res.latency_ms,
                    note=f"Embedded document query into {emb_res.dims}-dim vector {emb_res.preview}...",
                )

        candidate_limit = max(effective_top_k * 3, 15)
        vespa_res = await vespa_client.search_documents(
            query=clean_query,
            source=effective_source,
            limit=candidate_limit,
            ranking=effective_mode,
            query_vector=query_vector,
            security_group_ids=sg_slugs,
        )
        raw_hits = vespa_res.get("hits", [])
        ctx.add_trace(
            action="retrieve",
            tool="vespa_vector_doc_search",
            query=clean_query,
            filters={
                "mode": effective_mode,
                "vector_source": vespa_res.get("vector_source", "none"),
                "security_groups": sg_slugs,
                "doc_source": effective_source,
            },
            hits_returned=len(raw_hits),
            latency_ms=vespa_res.get("latency_ms", 0.0),
        )

        candidates = [
            RagContextItem(
                citation_id="C0",
                source_type="doc",
                source_system=hit.get("source") or "manual",
                document_id=hit["id"],
                title=hit.get("title") or "(untitled document)",
                content_snippet=(hit.get("content") or "")[:1200],
                score=float(hit.get("relevance") or 0.0),
                sender=None,
                recipients=[],
                sent_at=hit.get("created_at"),
                attachment_names=[],
                metadata=hit.get("doc_metadata") or {},
            )
            for hit in raw_hits
        ]

        final_items = candidates[:effective_top_k]
        if candidates:
            rr = await embedding_service.rerank(
                query=clean_query,
                items=candidates,
                top_k=effective_top_k,
                apply_abstention_gate=True,
            )
            final_items = rr.items
            if rr.model != "disabled":
                ctx.add_trace(
                    action="rerank",
                    tool="fastembed_cross_encoder",
                    query=clean_query,
                    filters={
                        "model": rr.model,
                        "candidates_in": rr.input_count,
                        "kept": rr.output_count,
                        "dropped_noise": rr.dropped_low_relevance,
                        "top_score": rr.top_score,
                    },
                    hits_returned=rr.output_count,
                    latency_ms=rr.latency_ms,
                )

        registered = ctx.register_citations(final_items)
        if not registered:
            return (
                f"No relevant enterprise documents found for query='{clean_query}'. "
                "If this topic may be discussed in emails, call search_emails with this query now."
            )
        return _format_tool_observations(registered, max_chars=900)

    @tool("get_full_records", args_schema=GetFullRecordsInput)
    async def get_full_records(citation_ids: list[str] | None = None) -> str:
        """Fetch full un-truncated email bodies, attachments, or document text directly from PostgreSQL for cited records from this conversation."""
        if ctx.db is None:
            return "PostgreSQL session unavailable."
        if ctx.security is None or not ctx.security.effective_collection_ids:
            return "Access denied: no authorized Collections active for this request."
        allowed_col_ids = list(ctx.security.effective_collection_ids)

        started = time.perf_counter()
        # Look up in current collected citations first, then previous_citations
        targets: list[tuple[str, str]] = []
        if citation_ids:
            wanted = {c.strip().strip("[]").upper() for c in citation_ids if c and c.strip()}
            for item in ctx.collected_citations:
                if item.citation_id.upper() in wanted:
                    targets.append((item.source_type, item.document_id))
            if not targets:
                for ref in ctx.resolve_prior_refs(citation_ids):
                    targets.append((ref.source_type, ref.document_id))
        else:
            if ctx.req.previous_citations:
                for ref in ctx.req.previous_citations:
                    targets.append((ref.source_type, ref.document_id))
            else:
                for item in ctx.collected_citations:
                    targets.append((item.source_type, item.document_id))

        if not targets:
            return "No prior citations available in this conversation to hydrate."

        email_uuids: list[UUID] = []
        doc_uuids: list[UUID] = []
        for src_type, doc_id in targets:
            try:
                uid = UUID(doc_id)
            except ValueError:
                continue
            if src_type == "email":
                email_uuids.append(uid)
            else:
                doc_uuids.append(uid)

        email_map: dict[str, Email] = {}
        if email_uuids:
            rows = (
                await ctx.db.execute(
                    select(Email)
                    .join(EmailCollection, EmailCollection.email_id == Email.id)
                    .options(selectinload(Email.attachments))
                    .where(
                        Email.id.in_(email_uuids),
                        EmailCollection.collection_id.in_(allowed_col_ids),
                    )
                    .distinct()
                )
            ).scalars().all()
            email_map = {str(r.id): r for r in rows}

        doc_map: dict[str, Document] = {}
        if doc_uuids:
            rows = (
                await ctx.db.execute(
                    select(Document)
                    .join(DocumentCollection, DocumentCollection.document_id == Document.id)
                    .where(
                        Document.id.in_(doc_uuids),
                        DocumentCollection.collection_id.in_(allowed_col_ids),
                    )
                    .distinct()
                )
            ).scalars().all()
            doc_map = {str(r.id): r for r in rows}

        hydrated: list[RagContextItem] = []
        for src_type, doc_id in targets:
            if src_type == "email" and doc_id in email_map:
                em = email_map[doc_id]
                att_names = [a.filename for a in (em.attachments or []) if a.filename]
                att_texts = [
                    f"[Attachment: {a.filename}]\n{a.extracted_text[:1000]}"
                    for a in (em.attachments or [])
                    if a.extracted_text
                ]
                full_body = (em.body or "").strip()
                if att_texts:
                    full_body = (full_body + "\n\n" + "\n\n".join(att_texts)).strip()
                hydrated.append(
                    RagContextItem(
                        citation_id="C0",
                        source_type="email",
                        source_system=em.source_system or "enron_csv",
                        document_id=str(em.id),
                        title=em.subject or "(no subject)",
                        content_snippet=full_body[:4000],
                        score=1.0,
                        sender=em.sender or None,
                        recipients=list(em.recipients_to or []),
                        sent_at=int(em.sent_at.timestamp()) if em.sent_at else None,
                        attachment_names=att_names,
                        metadata={
                            "message_id": em.message_id,
                            "source_file": em.source_file,
                            "mailbox": em.mailbox,
                            "folder": em.folder,
                            "has_attachments": em.has_attachments,
                            "hydrated_from": "postgres_full_record",
                        },
                    )
                )
            elif src_type == "doc" and doc_id in doc_map:
                doc = doc_map[doc_id]
                hydrated.append(
                    RagContextItem(
                        citation_id="C0",
                        source_type="doc",
                        source_system=doc.source or "manual",
                        document_id=str(doc.id),
                        title=doc.title,
                        content_snippet=(doc.content or "")[:4000],
                        score=1.0,
                        sender=None,
                        recipients=[],
                        sent_at=int(doc.created_at.timestamp()) if doc.created_at else None,
                        attachment_names=[],
                        metadata={**(doc.doc_metadata or {}), "hydrated_from": "postgres_full_record"},
                    )
                )

        registered = ctx.register_citations(hydrated)
        ctx.add_trace(
            action="fetch_full_records",
            tool="postgres_get_by_ids",
            query=", ".join(c.citation_id for c in registered),
            filters={"requested": citation_ids or "all_previous", "hydrated_count": len(registered)},
            hits_returned=len(registered),
            latency_ms=(time.perf_counter() - started) * 1000,
            note=f"Loaded full bodies for {len(registered)} record(s) from PostgreSQL",
        )
        return _format_tool_observations(registered, max_chars=2500)

    @tool("get_corpus_stats")
    async def get_corpus_stats() -> str:
        """Return live counts of indexed emails, attachments, and enterprise documents accessible within the user's active Security Groups."""
        if ctx.db is None:
            return "PostgreSQL session unavailable."
        if ctx.security is None or not ctx.security.effective_collection_ids:
            return "Access denied: no authorized Security Groups active."

        started = time.perf_counter()
        allowed_col_ids = list(ctx.security.effective_collection_ids)
        sg_slugs = list(ctx.security.effective_sg_slugs)

        allowed_email_subq = (
            select(EmailCollection.email_id)
            .where(EmailCollection.collection_id.in_(allowed_col_ids))
            .distinct()
            .subquery()
        )
        allowed_doc_subq = (
            select(DocumentCollection.document_id)
            .where(DocumentCollection.collection_id.in_(allowed_col_ids))
            .distinct()
            .subquery()
        )

        total_emails = int(
            (
                await ctx.db.scalar(
                    select(func.count(Email.id)).where(Email.id.in_(select(allowed_email_subq.c.email_id)))
                )
            )
            or 0
        )
        synced_emails = int(
            (
                await ctx.db.scalar(
                    select(func.count(Email.id)).where(
                        Email.id.in_(select(allowed_email_subq.c.email_id)),
                        Email.vespa_synced.is_(True),
                    )
                )
            )
            or 0
        )
        total_atts = int(
            (
                await ctx.db.scalar(
                    select(func.count(EmailAttachment.id)).where(
                        EmailAttachment.email_id.in_(select(allowed_email_subq.c.email_id))
                    )
                )
            )
            or 0
        )
        doc_rows = (
            await ctx.db.execute(
                select(Document.source, func.count(Document.id))
                .where(Document.id.in_(select(allowed_doc_subq.c.document_id)))
                .group_by(Document.source)
            )
        ).all()
        doc_summary = {src or "manual": int(cnt) for src, cnt in doc_rows}
        total_docs = sum(doc_summary.values())

        ctx.add_trace(
            action="corpus_stats",
            tool="postgres_corpus_stats",
            query="corpus inventory",
            filters={
                "security_groups": sg_slugs,
                "emails": total_emails,
                "synced": synced_emails,
                "documents": total_docs,
            },
            hits_returned=0,
            latency_ms=(time.perf_counter() - started) * 1000,
        )
        return (
            f"Scoped Enterprise Corpus Inventory (Security Groups: {', '.join(sg_slugs)}):\n"
            f"- Accessible Emails in PostgreSQL: {total_emails:,} (Vespa HNSW synced: {synced_emails:,})\n"
            f"- Accessible Email Attachments extracted: {total_atts:,}\n"
            f"- Accessible Enterprise Documents (OneDrive/Laserfiche/Manual): {total_docs:,} ({doc_summary or 'none accessible'})\n"
            f"- Active Collections: {', '.join(ctx.security.effective_collection_slugs) or 'none'}"
        )

    return [search_emails, search_documents, get_full_records, get_corpus_stats]
