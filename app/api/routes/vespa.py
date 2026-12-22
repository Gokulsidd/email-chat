from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import SecurityContext, get_security_context, narrow_security_context
from app.db.models import Document
from app.db.session import get_db
from app.schemas.document import VespaIndexInfoResponse, VespaSearchResponse, VespaSyncResponse
from app.schemas.email import VespaEmailSearchResponse, VespaEmailSyncResponse
from app.services.email_sync import sync_emails_to_vespa
from app.services.embeddings import embedding_service
from app.services.security_acls import compute_document_acls_batch
from app.services.vespa import VespaServiceError, vespa_client

router = APIRouter(prefix="/api/v1/vespa", tags=["vespa"])


@router.get("/info", response_model=VespaIndexInfoResponse)
async def get_vespa_index_info() -> VespaIndexInfoResponse:
    """Return live Vespa indexed document counts and active vector quantization / paging specs."""
    settings = get_settings()
    try:
        client = await vespa_client._get_client()
        url = f"{settings.vespa_url.rstrip('/')}/search/"
        email_resp = await client.get(
            url, params={"yql": f"select id from {settings.vespa_email_type} where true", "hits": 0}
        )
        doc_resp = await client.get(
            url, params={"yql": f"select id from {settings.vespa_document_type} where true", "hits": 0}
        )
        email_count = (
            email_resp.json().get("root", {}).get("fields", {}).get("totalCount", 0)
            if email_resp.status_code == 200
            else 0
        )
        doc_count = (
            doc_resp.json().get("root", {}).get("fields", {}).get("totalCount", 0)
            if doc_resp.status_code == 200
            else 0
        )
        status_str = "up" if (email_resp.status_code == 200 and doc_resp.status_code == 200) else "degraded"
    except Exception:
        email_count = 0
        doc_count = 0
        status_str = "unreachable"

    return VespaIndexInfoResponse(
        status=status_str,
        vespa_email_count=int(email_count),
        vespa_doc_count=int(doc_count),
        embedding_model=settings.query_embedder_model,
        vector_dimensions=settings.vespa_vector_dimensions,
        vector_cell_type="bfloat16",
        distance_metric="prenormalized-angular",
        vector_paged=False,
        paged_attributes=["source_file", "message_id", "mailbox", "folder", "recipients"],
        rank_profiles=["hybrid", "semantic", "bm25", "recency_bm25"],
    )


@router.post("/sync", response_model=VespaSyncResponse)
async def sync_unsynced_documents(
    force_all: bool = Query(
        default=False,
        description="If true, re-sync all documents from PostgreSQL regardless of vespa_synced.",
    ),
    db: AsyncSession = Depends(get_db),
) -> VespaSyncResponse:
    query = select(Document).order_by(Document.created_at.asc())
    if not force_all:
        query = query.where(Document.vespa_synced.is_(False))

    documents = (await db.execute(query)).scalars().all()
    doc_acls = await compute_document_acls_batch(db, [d.id for d in documents])
    synced_ids: list[UUID] = []
    errors: list[str] = []

    for doc in documents:
        try:
            cols, sgs = doc_acls.get(doc.id, ([], []))
            await vespa_client.upsert_document(
                doc,
                security_group_ids=sgs,
                collection_ids=cols,
            )
            doc.vespa_synced = True
            synced_ids.append(doc.id)
        except VespaServiceError as exc:
            errors.append(f"{doc.id}: {exc}")

    if synced_ids:
        await db.commit()

    return VespaSyncResponse(
        synced_count=len(synced_ids),
        failed_count=len(errors),
        synced_ids=synced_ids,
        errors=errors,
    )


@router.post("/sync/{document_id}", response_model=VespaSyncResponse)
async def sync_single_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> VespaSyncResponse:
    doc = await db.get(Document, document_id)
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found in PostgreSQL",
        )

    doc_acls = await compute_document_acls_batch(db, [doc.id])
    cols, sgs = doc_acls.get(doc.id, ([], []))
    try:
        await vespa_client.upsert_document(
            doc,
            security_group_ids=sgs,
            collection_ids=cols,
        )
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    doc.vespa_synced = True
    await db.commit()
    return VespaSyncResponse(
        synced_count=1,
        failed_count=0,
        synced_ids=[doc.id],
    )


@router.get("/search", response_model=VespaSearchResponse)
async def search_vespa(
    q: str = Query(..., min_length=1, description="Search query text"),
    source: str | None = Query(default=None, description="Optional exact source filter"),
    security_group_ids: str | None = Query(
        default=None,
        description="Optional comma-separated SG slugs/UUIDs (must be subset of user's authorized SGs).",
    ),
    limit: int = Query(default=10, ge=1, le=100),
    ranking: Literal["hybrid", "semantic", "bm25", "default"] = Query(default="hybrid"),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> VespaSearchResponse:
    req_sgs = (
        [s.strip() for s in security_group_ids.split(",") if s.strip()]
        if security_group_ids is not None
        else None
    )
    scoped = await narrow_security_context(db, security, req_sgs)
    try:
        query_vector: list[float] | None = None
        emb_ms: float | None = None
        if ranking in ("hybrid", "semantic") and q.strip():
            emb = await embedding_service.embed_query(q)
            if emb is not None:
                query_vector = emb.vector
                emb_ms = emb.latency_ms
        result = await vespa_client.search_documents(
            query=q,
            source=source,
            limit=limit,
            ranking=ranking,
            query_vector=query_vector,
            security_group_ids=list(scoped.effective_sg_slugs),
        )
        result["embedding_latency_ms"] = emb_ms
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return VespaSearchResponse(**result)


@router.post("/emails/sync", response_model=VespaEmailSyncResponse)
async def sync_postgres_emails_to_vespa(
    limit: int = Query(
        default=1000,
        ge=1,
        le=20000,
        description="Max unsynced PostgreSQL emails to sync into Vespa in this batch.",
    ),
    concurrency: int = Query(default=8, ge=1, le=64),
    force_all: bool = Query(default=False),
    db: AsyncSession = Depends(get_db),
) -> VespaEmailSyncResponse:
    result = await sync_emails_to_vespa(
        db=db,
        limit=limit,
        concurrency=concurrency,
        force_all=force_all,
    )
    return VespaEmailSyncResponse(**result)


@router.get("/emails/search", response_model=VespaEmailSearchResponse)
async def search_vespa_emails(
    q: str = Query(default="", description="Search query across subject, body, and attachments (optional when filters are set)"),
    sender: str | None = Query(default=None),
    recipient: str | None = Query(default=None, description="Recipient name or email substring filter"),
    mailbox: str | None = Query(default=None),
    folder: str | None = Query(default=None),
    has_attachments: bool | None = Query(default=None),
    date_from: str | None = Query(default=None, description="Start date filter (YYYY-MM-DD or YYYY-MM)"),
    date_to: str | None = Query(default=None, description="End date filter (YYYY-MM-DD or YYYY-MM)"),
    security_group_ids: str | None = Query(
        default=None,
        description="Optional comma-separated SG slugs/UUIDs (must be subset of user's authorized SGs).",
    ),
    limit: int = Query(default=10, ge=1, le=100),
    ranking: Literal["hybrid", "semantic", "bm25", "recency_bm25", "default"] = Query(default="hybrid"),
    deduplicate: bool = Query(
        default=True,
        description="Collapse duplicate email copies across folders (by message_id/signature).",
    ),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> VespaEmailSearchResponse:
    req_sgs = (
        [s.strip() for s in security_group_ids.split(",") if s.strip()]
        if security_group_ids is not None
        else None
    )
    scoped = await narrow_security_context(db, security, req_sgs)
    if not q.strip() and not any(
        [sender, recipient, mailbox, folder, has_attachments is not None, date_from, date_to]
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide either a search query `q` or at least one filter (sender, recipient, mailbox, folder, has_attachments, date_from, date_to).",
        )
    try:
        query_vector: list[float] | None = None
        emb_ms: float | None = None
        if ranking in ("hybrid", "semantic") and q.strip():
            emb = await embedding_service.embed_query(q)
            if emb is not None:
                query_vector = emb.vector
                emb_ms = emb.latency_ms
        result = await vespa_client.search_emails(
            query=q,
            sender=sender,
            recipient=recipient,
            mailbox=mailbox,
            folder=folder,
            has_attachments=has_attachments,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            ranking=ranking,
            deduplicate=deduplicate,
            query_vector=query_vector,
            security_group_ids=list(scoped.effective_sg_slugs),
        )
        result["embedding_latency_ms"] = emb_ms
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return VespaEmailSearchResponse(**result)
