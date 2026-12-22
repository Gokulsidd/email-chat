from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import SecurityContext, get_security_context, narrow_security_context
from app.db.session import get_db
from app.schemas.rag import (
    RagChatRequest,
    RagChatResponse,
    RagRetrieveRequest,
    RagRetrieveResponse,
)
from app.services.agentic_rag import run_agentic_rag, stream_agentic_rag
from app.services.embeddings import embedding_service
from app.services.eval_suite import run_golden_evaluation
from app.services.vespa import VespaServiceError, vespa_client

router = APIRouter(prefix="/api/v1/rag", tags=["rag"])


@router.post("/eval")
async def run_rag_evaluation(
    use_reranker: bool = Query(default=True, description="Enable Cross-Encoder reranking during eval"),
) -> dict[str, Any]:
    """Run the 12-case Golden Search Evaluation comparing BM25, Semantic HNSW, and Hybrid RRF."""
    return await run_golden_evaluation(modes=["bm25", "semantic", "hybrid"], use_reranker=use_reranker)


@router.post("/retrieve", response_model=RagRetrieveResponse)
async def retrieve_rag_context(
    payload: RagRetrieveRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> RagRetrieveResponse:
    """Unified deduplicated citation-ready hybrid/semantic/BM25 retrieval across emails & documents (SG-scoped)."""
    scoped = await narrow_security_context(db, security, payload.security_group_ids)
    try:
        query_vector: list[float] | None = None
        if payload.mode in ("hybrid", "semantic") and payload.query.strip():
            emb = await embedding_service.embed_query(payload.query)
            if emb is not None:
                query_vector = emb.vector
        result = await vespa_client.retrieve_for_rag(
            query=payload.query,
            mode=payload.mode,
            sources=list(dict.fromkeys(payload.sources)),
            top_k=payload.top_k,
            sender=payload.sender,
            recipient=payload.recipient,
            mailbox=payload.mailbox,
            folder=payload.folder,
            has_attachments=payload.has_attachments,
            date_from=payload.date_from,
            date_to=payload.date_to,
            doc_source=payload.doc_source,
            max_snippet_chars=payload.max_snippet_chars,
            query_vector=query_vector,
            security_group_ids=list(scoped.effective_sg_slugs),
        )
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return RagRetrieveResponse(**result)


@router.post("/chat", response_model=RagChatResponse)
async def agentic_rag_chat(
    payload: RagChatRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> RagChatResponse:
    """Agentic RAG endpoint: multi-turn follow-up hydration, Vespa tool calls, and grounded synthesis (SG-scoped)."""
    scoped = await narrow_security_context(db, security, payload.security_group_ids)
    try:
        return await run_agentic_rag(payload, db=db, security=scoped)
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


@router.post("/chat/stream")
async def agentic_rag_chat_stream(
    payload: RagChatRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Server-Sent Events (SSE) stream of live agent thinking steps, citations, and answer tokens (SG-scoped)."""
    # Validate SG subset BEFORE opening the SSE stream so 401/403/422 fail cleanly as HTTP errors
    scoped = await narrow_security_context(db, security, payload.security_group_ids)
    return StreamingResponse(
        stream_agentic_rag(payload, db=db, security=scoped),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
