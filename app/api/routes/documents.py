import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document
from app.db.session import get_db
from app.schemas.document import (
    DocumentCreate,
    DocumentListResponse,
    DocumentRead,
    DocumentUpdate,
)
from app.services.vespa import VespaServiceError, vespa_client

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/documents", tags=["documents"])


@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
async def create_document(
    payload: DocumentCreate,
    db: AsyncSession = Depends(get_db),
) -> Document:
    document = Document(
        title=payload.title,
        content=payload.content,
        source=payload.source,
        doc_metadata=payload.doc_metadata,
        vespa_synced=False,
    )
    db.add(document)
    await db.commit()
    await db.refresh(document)
    return document


@router.get("", response_model=DocumentListResponse)
async def list_documents(
    source: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
) -> DocumentListResponse:
    base_query = select(Document)
    count_query = select(func.count()).select_from(Document)

    if source is not None:
        base_query = base_query.where(Document.source == source)
        count_query = count_query.where(Document.source == source)

    total = (await db.execute(count_query)).scalar_one()
    rows = (
        await db.execute(
            base_query.order_by(Document.created_at.desc()).limit(limit).offset(offset)
        )
    ).scalars().all()

    return DocumentListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[DocumentRead.model_validate(row) for row in rows],
    )


@router.get("/{document_id}", response_model=DocumentRead)
async def get_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> Document:
    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )
    return document


@router.patch("/{document_id}", response_model=DocumentRead)
async def update_document(
    document_id: UUID,
    payload: DocumentUpdate,
    db: AsyncSession = Depends(get_db),
) -> Document:
    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )

    updates = payload.model_dump(exclude_unset=True)
    if updates:
        for field, value in updates.items():
            setattr(document, field, value)
        # Mark out-of-sync whenever content/fields change (ready for Phase 2 Vespa sync).
        document.vespa_synced = False
        await db.commit()
        await db.refresh(document)

    return document


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> Response:
    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )
    if document.vespa_synced:
        try:
            await vespa_client.delete_document(document_id)
        except VespaServiceError as exc:
            logger.warning(
                "Deleted document %s from Postgres, but Vespa delete failed: %s",
                document_id,
                exc,
            )
    await db.delete(document)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
