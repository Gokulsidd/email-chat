"""Agentic AI RAG orchestrator: multi-turn follow-ups, Postgres hydration, Vespa tool calls, and synthesis."""

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime, timezone
import json
import logging
import re
import time
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.core.security import SecurityContext
from app.db.models import Document, DocumentCollection, Email, EmailCollection
from app.schemas.rag import (
    AgentTraceStep,
    ChatHistoryMessage,
    PriorCitationRef,
    RagChatRequest,
    RagChatResponse,
    RagContextItem,
)
from app.services.vespa import vespa_client

logger = logging.getLogger(__name__)

EMAIL_ADDR_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
SENDER_QUOTED_RE = re.compile(
    r"(?:from\s+sender(?:\s+name)?|sender(?:\s+name)?|sent\s+by|from)\s*[:=]?\s*['\"]([^'\"]{2,80})['\"]",
    re.IGNORECASE,
)
SENDER_UNQUOTED_RE = re.compile(
    r"(?:from\s+sender(?:\s+name)?|sender(?:\s+name)?\s+(?:is\s+)?|(?:(?:e-?)?mails?|messages?|threads?|notes?|anything|correspondence)\s+(?:from|by)|sent\s+by|written\s+by)\s+([A-Za-z][A-Za-z0-9._-]*(?:\s+[A-Za-z][A-Za-z0-9._-]*)?)",
    re.IGNORECASE,
)
SENDER_STOPWORDS = {
    "the",
    "a",
    "an",
    "any",
    "my",
    "our",
    "enron",
    "outlook",
    "exchange",
    "onedrive",
    "laserfiche",
    "inbox",
    "folder",
    "mailbox",
}
BOILERPLATE_RE = re.compile(
    r"\b(?:is\s+(?:there|these|those)\s+any|are\s+(?:there|these|those)\s+any|do\s+we\s+have\s+any|can\s+you\s+find|please\s+find|find\s+me|find|show\s+me|show|get\s+me|search\s+for|search|list|is|are|there|these|those|any|(?:e-?)?mails?|messages?|threads?|related\s+to|related|regarding|about|from|sent\s+by|written\s+by|sender\s+name|sender|named|name)\b",
    re.IGNORECASE,
)
ATTACHMENT_KEYWORDS = (
    "attachment",
    "attached",
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    "pdf",
    "spreadsheet",
    "deed",
)
RECENCY_KEYWORDS = ("latest", "most recent", "newest", "last email")
DOC_CONNECTORS = ("onedrive", "laserfiche")

EXPLICIT_CITATION_REF_RE = re.compile(r"\[?(C\d+)\]?", re.IGNORECASE)
FOLLOWUP_PHRASE_RE = re.compile(
    r"\b(?:these|those|them|both|above|this\s+(?:email|mail|doc|document|thread)|the\s+\d+\s+(?:emails?|mails?|docs?|documents?|results?)|summarize\s+(?:it|them|this|these|those|both|above)|explain\s+(?:it|them|this|these|those)|compare\s+(?:them|these|those|both)|tell\s+me\s+more|more\s+details?|what\s+did\s+(?:he|she|they)\s+say|key\s+(?:points|takeaways)|first\s+(?:one|email|doc)|second\s+(?:one|email|doc)|1st|2nd|3rd)\b",
    re.IGNORECASE,
)


def _detect_followup_targets(
    question: str,
    previous_citations: list[PriorCitationRef],
    explicit_sender: str | None,
) -> list[PriorCitationRef]:
    """Resolve references to prior citations (e.g. 'summarize these 2 emails', '[C1]', 'the first one')."""
    if not previous_citations or explicit_sender:
        return []

    q_lower = question.lower()
    # 1. Explicit [C1], C2 references
    explicit_ids = {m.group(1).upper() for m in EXPLICIT_CITATION_REF_RE.finditer(question)}
    if explicit_ids:
        matched = [c for c in previous_citations if c.citation_id.upper() in explicit_ids]
        if matched:
            return matched

    # 2. Ordinal references ("first email", "second one")
    ordinal_picks: list[PriorCitationRef] = []
    ordinal_map = [
        (("first", "1st"), 0),
        (("second", "2nd"), 1),
        (("third", "3rd"), 2),
        (("fourth", "4th"), 3),
        (("fifth", "5th"), 4),
    ]
    for words, idx in ordinal_map:
        if any(re.search(rf"\b{w}\b", q_lower) for w in words) and idx < len(previous_citations):
            ordinal_picks.append(previous_citations[idx])
    if ordinal_picks:
        return ordinal_picks

    # 3. General follow-up coreference ("summarize these 2 emails", "compare them", "what did he say")
    if FOLLOWUP_PHRASE_RE.search(question):
        return list(previous_citations)

    return []


async def _fetch_full_records_from_postgres(
    db: AsyncSession,
    refs: list[PriorCitationRef],
    max_body_chars: int = 4000,
    security: SecurityContext | None = None,
) -> list[RagContextItem]:
    """Hydrate exact Email (with attachments) and Document records from PostgreSQL (SG-scoped)."""
    if security is not None and not security.effective_collection_ids:
        return []
    allowed_col_ids = list(security.effective_collection_ids) if security is not None else None

    email_uuids: list[UUID] = []
    doc_uuids: list[UUID] = []
    for ref in refs:
        try:
            uid = UUID(ref.document_id)
        except ValueError:
            continue
        if ref.source_type == "email":
            email_uuids.append(uid)
        else:
            doc_uuids.append(uid)

    email_map: dict[str, Email] = {}
    if email_uuids:
        eq = select(Email).options(selectinload(Email.attachments)).where(Email.id.in_(email_uuids))
        if allowed_col_ids is not None:
            eq = (
                eq.join(EmailCollection, EmailCollection.email_id == Email.id)
                .where(EmailCollection.collection_id.in_(allowed_col_ids))
                .distinct()
            )
        rows = (await db.execute(eq)).scalars().all()
        email_map = {str(r.id): r for r in rows}

    doc_map: dict[str, Document] = {}
    if doc_uuids:
        dq = select(Document).where(Document.id.in_(doc_uuids))
        if allowed_col_ids is not None:
            dq = (
                dq.join(DocumentCollection, DocumentCollection.document_id == Document.id)
                .where(DocumentCollection.collection_id.in_(allowed_col_ids))
                .distinct()
            )
        rows = (await db.execute(dq)).scalars().all()
        doc_map = {str(r.id): r for r in rows}

    items: list[RagContextItem] = []
    for idx, ref in enumerate(refs, start=1):
        if ref.source_type == "email" and ref.document_id in email_map:
            em = email_map[ref.document_id]
            att_names = [a.filename for a in (em.attachments or []) if a.filename]
            att_texts = [
                f"[Attachment: {a.filename}]\n{a.extracted_text[:800]}"
                for a in (em.attachments or [])
                if a.extracted_text
            ]
            full_snippet = (em.body or "").strip()
            if att_texts:
                full_snippet = (full_snippet + "\n\n" + "\n\n".join(att_texts)).strip()
            items.append(
                RagContextItem(
                    citation_id=f"C{idx}",
                    source_type="email",
                    source_system=em.source_system or "enron_csv",
                    document_id=str(em.id),
                    title=em.subject or "(no subject)",
                    content_snippet=full_snippet[:max_body_chars],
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
                        "hydrated_from": "postgres_followup",
                    },
                )
            )
        elif ref.source_type == "doc" and ref.document_id in doc_map:
            doc = doc_map[ref.document_id]
            items.append(
                RagContextItem(
                    citation_id=f"C{idx}",
                    source_type="doc",
                    source_system=doc.source or "manual",
                    document_id=str(doc.id),
                    title=doc.title,
                    content_snippet=(doc.content or "")[:max_body_chars],
                    score=1.0,
                    sender=None,
                    recipients=[],
                    sent_at=int(doc.created_at.timestamp()) if doc.created_at else None,
                    attachment_names=[],
                    metadata={**(doc.doc_metadata or {}), "hydrated_from": "postgres_followup"},
                )
            )
    return items


def _extract_sender_and_clean_query(question: str, explicit_sender: str | None) -> tuple[str | None, str]:
    """Extract sender email or person name and strip filter/boilerplate text from the search query."""
    sender = explicit_sender
    remaining = question.strip()

    if not sender:
        email_match = EMAIL_ADDR_RE.search(remaining)
        if email_match:
            sender = email_match.group(0).lower()
            remaining = remaining.replace(email_match.group(0), " ")
        else:
            quoted_match = SENDER_QUOTED_RE.search(remaining)
            if quoted_match:
                candidate = quoted_match.group(1).strip()
                if candidate and candidate.lower() not in SENDER_STOPWORDS:
                    sender = candidate
                    remaining = remaining[: quoted_match.start()] + " " + remaining[quoted_match.end() :]
            else:
                unquoted_match = SENDER_UNQUOTED_RE.search(remaining)
                if unquoted_match:
                    candidate = unquoted_match.group(1).strip()
                    first_word = candidate.split()[0].lower()
                    if candidate and first_word not in SENDER_STOPWORDS:
                        words = candidate.split()
                        if len(words) == 2 and words[1].lower() in {"about", "regarding", "with", "on", "for", "in", "to"}:
                            candidate = words[0]
                        sender = candidate
                        remaining = (
                            remaining[: unquoted_match.start()]
                            + " "
                            + remaining[unquoted_match.end() :]
                        )

    if sender:
        cleaned = BOILERPLATE_RE.sub(" ", remaining)
        cleaned = re.sub(r"[\"'`?!,:;()]+", " ", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        return sender, cleaned

    return None, question.strip()


def _plan_tool_calls(req: RagChatRequest) -> tuple[list[dict[str, Any]], str]:
    """Analyze the user's question to infer structured Vespa filters and sub-queries."""
    q_lower = req.question.lower()

    inferred_sender, effective_query = _extract_sender_and_clean_query(req.question, req.sender)

    inferred_has_attachments = req.has_attachments
    if inferred_has_attachments is None and any(k in q_lower for k in ATTACHMENT_KEYWORDS):
        inferred_has_attachments = True

    inferred_doc_source = req.doc_source
    if not inferred_doc_source:
        for conn in DOC_CONNECTORS:
            if conn in q_lower:
                inferred_doc_source = conn
                break

    inferred_sources = list(req.sources) if req.sources else ["email", "doc"]
    if inferred_sender:
        inferred_sources = ["email"]
    elif req.sources is None:
        mentions_doc_source = inferred_doc_source is not None
        mentions_email = any(k in q_lower for k in ("email", "emails", "mail", "outlook", "exchange", "enron"))
        if mentions_doc_source and not mentions_email:
            inferred_sources = ["doc"]
        elif mentions_email and not mentions_doc_source and "policy" not in q_lower and "document" not in q_lower:
            inferred_sources = ["email"]

    sub_queries = [effective_query]
    if effective_query:
        for sep in (" vs ", " versus ", " compared to "):
            if sep in effective_query.lower():
                parts = [
                    p.strip()
                    for p in re.split(re.escape(sep), effective_query, maxsplit=1, flags=re.IGNORECASE)
                    if len(p.strip()) >= 4
                ]
                if len(parts) == 2:
                    sub_queries = parts
                    break

    calls: list[dict[str, Any]] = []
    for sq in sub_queries:
        calls.append(
            {
                "tool": "vespa_sender_filter_search" if (inferred_sender and not sq) else "vespa_hybrid_retrieve",
                "query": sq,
                "mode": req.mode,
                "sources": inferred_sources,
                "sender": inferred_sender,
                "mailbox": req.mailbox,
                "folder": req.folder,
                "has_attachments": inferred_has_attachments,
                "doc_source": inferred_doc_source,
            }
        )

    if "email" in inferred_sources and effective_query and any(k in q_lower for k in RECENCY_KEYWORDS):
        calls.append(
            {
                "tool": "vespa_recency_email_search",
                "query": effective_query,
                "mode": "recency_bm25",
                "sources": ["email"],
                "sender": inferred_sender,
                "mailbox": req.mailbox,
                "folder": req.folder,
                "has_attachments": inferred_has_attachments,
                "doc_source": None,
            }
        )

    rationale = (
        f"sources={inferred_sources}, sender={inferred_sender}, "
        f"effective_query='{effective_query}', has_attachments={inferred_has_attachments}, "
        f"doc_source={inferred_doc_source}, planned_calls={len(calls)}"
    )
    return calls, rationale


def _build_grounded_prompt(
    question: str,
    contexts: list[RagContextItem],
    history: list[ChatHistoryMessage],
) -> tuple[str, str]:
    system_prompt = (
        "You are an enterprise RAG assistant answering questions strictly from retrieved emails and documents. "
        "Cite every factual claim inline using the citation IDs like [C1], [C2]. "
        "Use clear markdown headings or concise bullet points when summarizing multiple emails/documents. "
        "If the retrieved evidence does not contain the answer, state that clearly without guessing."
    )

    history_block = ""
    if history:
        recent_turns = history[-6:]
        formatted_turns = [
            f"{m.role.capitalize()}: {m.content[:500]}" for m in recent_turns
        ]
        history_block = "Recent Conversation History:\n" + "\n".join(formatted_turns) + "\n\n"

    evidence_blocks: list[str] = []
    for ctx in contexts:
        sent_str = (
            datetime.fromtimestamp(ctx.sent_at, tz=timezone.utc).strftime("%Y-%m-%d")
            if ctx.sent_at
            else "unknown date"
        )
        att_str = f" | Attachments: {', '.join(ctx.attachment_names)}" if ctx.attachment_names else ""
        sender_str = f" | From: {ctx.sender}" if ctx.sender else ""
        evidence_blocks.append(
            f"[{ctx.citation_id}] ({ctx.source_type}/{ctx.source_system} | {sent_str}{sender_str}{att_str})\n"
            f"Title: {ctx.title}\n"
            f"Content:\n{ctx.content_snippet}"
        )

    user_prompt = (
        f"{history_block}"
        f"Current Question: {question}\n\n"
        f"Retrieved Evidence:\n" + "\n\n".join(evidence_blocks) + "\n\n"
        "Provide a clear, accurate, concise answer grounded strictly in the evidence above with inline [C#] citations."
    )
    return system_prompt, user_prompt


async def _call_gemini(system_prompt: str, user_prompt: str, api_key: str, model: str) -> str:
    clean_key = api_key.strip()
    if clean_key.startswith("AQ."):
        # Vertex AI Express Mode endpoint
        url = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent"
    else:
        # Google AI Studio Gemini API endpoint
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {"temperature": 0.2},
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            url,
            headers={"x-goog-api-key": clean_key, "Content-Type": "application/json"},
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()
        return data["candidates"][0]["content"]["parts"][0]["text"].strip()


async def _call_openai_compat(
    system_prompt: str,
    user_prompt: str,
    api_key: str,
    base_url: str,
    model: str,
) -> str:
    url = f"{base_url.rstrip('/')}/chat/completions"
    payload = {
        "model": model,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            url,
            headers={"Authorization": f"Bearer {api_key}"},
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()
        return data["choices"][0]["message"]["content"].strip()


async def _call_ollama(system_prompt: str, user_prompt: str, base_url: str, model: str) -> str:
    url = f"{base_url.rstrip('/')}/api/chat"
    payload = {
        "model": model,
        "stream": False,
        "options": {"temperature": 0.2, "num_ctx": 8192},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
        return data["message"]["content"].strip()


def _extractive_fallback(
    question: str,
    contexts: list[RagContextItem],
    is_followup: bool = False,
    fallback_reason: str | None = None,
) -> str:
    if not contexts:
        return (
            f"No matching emails or documents were found in Vespa for: \"{question}\". "
            "Try broadening your query or removing restrictive filters."
        )

    reason_text = (
        f"extractive fallback — {fallback_reason}"
        if fallback_reason
        else "extractive fallback — configure GEMINI_API_KEY, OPENAI_API_KEY, or OLLAMA_BASE_URL in `.env` and restart `api` for generative LLM synthesis"
    )
    header = (
        f"Summary of the {len(contexts)} referenced source(s) from this conversation ({reason_text}):"
        if is_followup
        else f"Grounded summary from {len(contexts)} retrieved source(s) ({reason_text}):"
    )
    lines = [header]
    max_len = 500 if is_followup else 260
    for ctx in contexts:
        meta_bits = [f"{ctx.source_type}/{ctx.source_system}"]
        if ctx.sent_at:
            meta_bits.append(
                datetime.fromtimestamp(ctx.sent_at, tz=timezone.utc).strftime("%Y-%m-%d")
            )
        if ctx.sender:
            meta_bits.append(f"from {ctx.sender}")
        if ctx.attachment_names:
            meta_bits.append(f"attachments: {', '.join(ctx.attachment_names[:3])}")
        snippet = re.sub(r"\s+", " ", ctx.content_snippet).strip()[:max_len]
        lines.append(
            f"- [{ctx.citation_id}] **{ctx.title}** ({', '.join(meta_bits)}): {snippet}"
        )
    return "\n".join(lines)


async def _synthesize_answer(
    question: str,
    contexts: list[RagContextItem],
    history: list[ChatHistoryMessage],
    is_followup: bool = False,
) -> tuple[str, str, str]:
    """Return (answer, provider_used, model_used)."""
    if not contexts:
        return _extractive_fallback(question, contexts, is_followup), "extractive_fallback", "deterministic"

    settings = get_settings()
    provider, model_name, base_url, api_key = settings.resolve_llm_target()
    system_prompt, user_prompt = _build_grounded_prompt(question, contexts, history)

    try:
        if provider == "gemini" and api_key:
            text = await _call_gemini(system_prompt, user_prompt, api_key, model_name)
            return text, "gemini", model_name

        if provider in ("groq", "openai") and api_key:
            text = await _call_openai_compat(
                system_prompt,
                user_prompt,
                api_key,
                base_url,
                model_name,
            )
            return text, provider, model_name

        if provider == "ollama" and base_url:
            text = await _call_ollama(system_prompt, user_prompt, base_url, model_name)
            return text, "ollama", model_name
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        detail = ""
        try:
            err_json = exc.response.json()
            if isinstance(err_json, dict):
                err_obj = err_json.get("error")
                if isinstance(err_obj, dict) and err_obj.get("message"):
                    detail = str(err_obj["message"]).strip()
                elif isinstance(err_obj, str):
                    detail = err_obj.strip()
        except Exception:
            detail = exc.response.text.strip()[:200]
        detail_short = (detail[:220] + "…") if len(detail) > 220 else detail
        logger.warning(
            "Configured LLM synthesis failed (HTTP %s: %s); falling back to extractive synthesis.",
            status,
            detail_short or str(exc),
        )
        reason = f"configured LLM returned HTTP {status}" + (f": {detail_short}" if detail_short else "")
        return _extractive_fallback(question, contexts, is_followup, fallback_reason=reason), "extractive_fallback", "deterministic"
    except Exception as exc:
        logger.warning("Configured LLM synthesis failed (%s); falling back to extractive synthesis.", exc)
        return (
            _extractive_fallback(question, contexts, is_followup, fallback_reason=f"configured LLM error: {exc}"),
            "extractive_fallback",
            "deterministic",
        )

    return _extractive_fallback(question, contexts, is_followup), "extractive_fallback", "deterministic"


async def run_agentic_rag(
    req: RagChatRequest,
    db: AsyncSession | None = None,
    security: SecurityContext | None = None,
) -> RagChatResponse:
    settings = get_settings()
    sg_slugs: list[str] | None = list(security.effective_sg_slugs) if security is not None else None
    if settings.rag_agent_mode.lower() == "langgraph":
        try:
            from app.agent.graph import run_langgraph_agent

            lg_response = await run_langgraph_agent(req, db=db, security=security)
            if lg_response is not None:
                return lg_response
        except Exception as exc:
            logger.warning("LangGraph agent failed (%s); falling back to classic RAG pipeline.", exc)

    started = time.perf_counter()
    trace: list[AgentTraceStep] = []

    # Step 1: Check if this is a multi-turn follow-up referencing prior citations (e.g. "summarize these 2 emails")
    plan_start = time.perf_counter()
    followup_refs = _detect_followup_targets(
        req.question,
        req.previous_citations,
        req.sender,
    )

    citations: list[RagContextItem] = []
    step_num = 2
    is_followup = False

    if followup_refs and db is not None:
        is_followup = True
        trace.append(
            AgentTraceStep(
                step=1,
                action="plan_query",
                tool="coreference_resolver",
                query=req.question,
                filters={
                    "followup_citation_ids": [r.citation_id for r in followup_refs],
                    "history_turns": len(req.history),
                },
                hits_returned=0,
                latency_ms=round((time.perf_counter() - plan_start) * 1000, 2),
                note=f"Detected follow-up referencing {len(followup_refs)} prior citation(s); hydrating full PostgreSQL bodies directly.",
            )
        )
        fetch_start = time.perf_counter()
        citations = await _fetch_full_records_from_postgres(db, followup_refs, security=security)
        trace.append(
            AgentTraceStep(
                step=step_num,
                action="fetch_full_records",
                tool="postgres_get_by_ids",
                query=", ".join(r.citation_id for r in followup_refs),
                filters={"record_count": len(followup_refs)},
                hits_returned=len(citations),
                latency_ms=round((time.perf_counter() - fetch_start) * 1000, 2),
                note="Loaded complete body & extracted attachment text from PostgreSQL.",
            )
        )
        step_num += 1
    else:
        planned_calls, rationale = _plan_tool_calls(req)
        trace.append(
            AgentTraceStep(
                step=1,
                action="plan_query",
                tool="query_analyzer",
                query=req.question,
                filters={
                    "planned_calls": len(planned_calls),
                    "history_turns": len(req.history),
                },
                hits_returned=0,
                latency_ms=round((time.perf_counter() - plan_start) * 1000, 2),
                note=rationale,
            )
        )

        async def _exec_call(call: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            if call["tool"] == "vespa_recency_email_search":
                res = await vespa_client.search_emails(
                    query=call["query"],
                    sender=call["sender"],
                    mailbox=call["mailbox"],
                    folder=call["folder"],
                    has_attachments=call["has_attachments"],
                    limit=req.top_k,
                    ranking="recency_bm25",
                    snippet_chars=1200,
                    deduplicate=True,
                    security_group_ids=sg_slugs,
                )
                contexts = [
                    {
                        "source_type": "email",
                        "source_system": h["source_system"] or "enron_csv",
                        "document_id": h["id"],
                        "title": h["subject"] or "(no subject)",
                        "content_snippet": h["body_preview"],
                        "score": h["relevance"],
                        "sender": h["sender"] or None,
                        "recipients": h["recipients"],
                        "sent_at": h["sent_at"],
                        "attachment_names": h["attachment_names"],
                        "metadata": {
                            "message_id": h.get("message_id"),
                            "source_file": h["source_file"],
                            "mailbox": h["mailbox"],
                            "folder": h["folder"],
                            "has_attachments": h["has_attachments"],
                            "duplicate_folders": h.get("duplicate_folders", []),
                        },
                    }
                    for h in res["hits"]
                ]
                return call, {"latency_ms": res["latency_ms"], "contexts": contexts}

            res = await vespa_client.retrieve_for_rag(
                query=call["query"],
                mode=call["mode"],
                sources=call["sources"],
                top_k=req.top_k,
                sender=call["sender"],
                mailbox=call["mailbox"],
                folder=call["folder"],
                has_attachments=call["has_attachments"],
                doc_source=call["doc_source"],
                max_snippet_chars=1200,
                security_group_ids=sg_slugs,
            )
            return call, res

        call_outputs = await asyncio.gather(*(_exec_call(c) for c in planned_calls))

        merged_by_key: dict[str, dict[str, Any]] = {}
        for call, res in call_outputs:
            ctxs = res.get("contexts", [])
            trace.append(
                AgentTraceStep(
                    step=step_num,
                    action="retrieve",
                    tool=call["tool"],
                    query=call["query"],
                    filters={
                        k: v
                        for k, v in call.items()
                        if k in ("mode", "sources", "sender", "mailbox", "folder", "has_attachments", "doc_source")
                        and v is not None
                    },
                    hits_returned=len(ctxs),
                    latency_ms=res.get("latency_ms", 0.0),
                )
            )
            step_num += 1

            for item in ctxs:
                msg_id = (item.get("metadata") or {}).get("message_id")
                key = (
                    f"email:mid:{msg_id}"
                    if item["source_type"] == "email" and msg_id
                    else f"{item['source_type']}:{item['document_id']}"
                )
                existing = merged_by_key.get(key)
                if existing is None or item["score"] > existing["score"]:
                    merged_by_key[key] = item

        # Never silently drop an explicit/inferred sender filter (abstain honestly instead of hallucinating).
        has_sender_filter = any(c.get("sender") for c in planned_calls)
        if (
            not merged_by_key
            and not has_sender_filter
            and any(c.get("has_attachments") or c.get("doc_source") for c in planned_calls)
        ):
            relaxed = await vespa_client.retrieve_for_rag(
                query=req.question,
                mode=req.mode,
                sources=list(req.sources) if req.sources else ["email", "doc"],
                top_k=req.top_k,
                max_snippet_chars=1200,
                security_group_ids=sg_slugs,
            )
            trace.append(
                AgentTraceStep(
                    step=step_num,
                    action="fallback_retrieve",
                    tool="vespa_hybrid_retrieve",
                    query=req.question,
                    filters={"mode": req.mode, "relaxed": True},
                    hits_returned=len(relaxed["contexts"]),
                    latency_ms=relaxed["latency_ms"],
                    note="Relaxed soft inferred filters after 0 hits.",
                )
            )
            step_num += 1
            for item in relaxed["contexts"]:
                merged_by_key[f"{item['source_type']}:{item['document_id']}"] = item

        ranked = sorted(merged_by_key.values(), key=lambda x: x["score"], reverse=True)[: req.top_k]
        for idx, item in enumerate(ranked, start=1):
            item_copy = dict(item)
            item_copy["citation_id"] = f"C{idx}"
            citations.append(RagContextItem(**item_copy))

    synth_start = time.perf_counter()
    answer, provider_used, model_used = await _synthesize_answer(
        req.question,
        citations,
        req.history,
        is_followup=is_followup,
    )
    trace.append(
        AgentTraceStep(
            step=step_num,
            action="synthesize",
            tool=provider_used,
            query=req.question,
            filters={"model": model_used, "citation_count": len(citations)},
            hits_returned=len(citations),
            latency_ms=round((time.perf_counter() - synth_start) * 1000, 2),
        )
    )

    total_latency_ms = round((time.perf_counter() - started) * 1000, 2)
    logger.info(
        "Agentic RAG completed: followup=%s provider=%s model=%s citations=%d steps=%d total_ms=%.1f",
        is_followup,
        provider_used,
        model_used,
        len(citations),
        len(trace),
        total_latency_ms,
    )
    return RagChatResponse(
        question=req.question,
        answer=answer,
        provider_used=provider_used,
        model_used=model_used,
        citations=citations,
        agent_trace=trace,
        total_latency_ms=total_latency_ms,
    )


def _format_sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def stream_agentic_rag(
    req: RagChatRequest,
    db: AsyncSession | None = None,
    security: SecurityContext | None = None,
) -> AsyncIterator[str]:
    """Stream real-time agent thinking status, trace steps, citations, and LLM tokens as SSE."""
    queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()

    def _push(event_type: str, data: dict[str, Any]) -> None:
        queue.put_nowait((event_type, data))

    async def _worker() -> None:
        settings = get_settings()
        try:
            _push(
                "status",
                {
                    "stage": "starting",
                    "label": f"Initializing agent ({req.mode.upper()} mode)...",
                },
            )
            result: RagChatResponse | None = None

            if settings.rag_agent_mode.lower() == "langgraph":
                try:
                    from app.agent.graph import run_langgraph_agent

                    result = await run_langgraph_agent(
                        req, db=db, security=security, on_event=_push
                    )
                except Exception as exc:
                    logger.warning(
                        "LangGraph streaming agent failed (%s); falling back to classic RAG pipeline.",
                        exc,
                    )

            if result is None:
                _push(
                    "status",
                    {
                        "stage": "retrieving",
                        "label": f"Running Vespa {req.mode.upper()} retrieval...",
                    },
                )
                result = await run_agentic_rag(req, db=db, security=security)
                for step in result.agent_trace:
                    _push("trace", step.model_dump())
                if result.citations:
                    _push("citations", {"citations": [c.model_dump() for c in result.citations]})
                _push("status", {"stage": "writing", "label": "Writing grounded answer..."})
                # Stream fallback answer in smooth chunks so UX remains progressive
                words = result.answer.split(" ")
                for i in range(0, len(words), 4):
                    chunk = " ".join(words[i : i + 4]) + (" " if i + 4 < len(words) else "")
                    _push("token", {"delta": chunk})
                    await asyncio.sleep(0.015)

            _push("done", result.model_dump())
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("SSE Agentic RAG stream failed")
            _push("error", {"message": str(exc) or "Agentic RAG stream failed."})
        finally:
            queue.put_nowait(None)

    worker_task = asyncio.create_task(_worker())
    try:
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=15.0)
            except asyncio.TimeoutError:
                yield ": keepalive\n\n"
                continue
            if item is None:
                break
            event_type, data = item
            yield _format_sse(event_type, data)
    finally:
        if not worker_task.done():
            worker_task.cancel()
            try:
                await worker_task
            except (asyncio.CancelledError, Exception):
                pass
