from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import SecurityContext, get_security_context
from app.db.models import Email, EmailAttachment, EmailCollection, IngestionCheckpoint
from app.db.session import get_db
from app.schemas.email import (
    EmailDetailRead,
    EmailListResponse,
    EmailStatsResponse,
    EmailSummaryRead,
    EnronIngestResponse,
    IngestionCheckpointRead,
    TopSenderStat,
)
from app.services.email_sync import sync_emails_to_vespa
from app.services.enron import ingest_enron_incremental

router = APIRouter(prefix="/api/v1/emails", tags=["emails"])


@router.post("/ingest/enron", response_model=EnronIngestResponse)
async def ingest_enron_batch(
    limit: int = Query(
        default=1500,
        ge=1,
        le=50000,
        description="Number of CSV rows to read starting from the saved checkpoint.",
    ),
    chunk_size: int = Query(
        default=250,
        ge=50,
        le=2000,
        description="Postgres transaction batch size.",
    ),
    reset: bool = Query(
        default=False,
        description="Reset checkpoint to row 0 before ingesting (idempotent ON CONFLICT DO NOTHING).",
    ),
    sync_to_vespa: bool = Query(
        default=False,
        description="Also sync unsynced Postgres emails into Vespa immediately after ingestion.",
    ),
    collection_slugs: str | None = Query(
        default=None,
        description="Optional comma-separated Collection slugs/UUIDs to assign ingested rows to.",
    ),
    auto_assign_collections: bool = Query(
        default=True,
        description="POC deterministic mailbox -> collection auto-routing when collection_slugs is omitted.",
    ),
    db: AsyncSession = Depends(get_db),
) -> EnronIngestResponse:
    try:
        parsed_cols = (
            [c.strip() for c in collection_slugs.split(",") if c.strip()]
            if collection_slugs
            else None
        )
        result = await ingest_enron_incremental(
            db=db,
            limit=limit,
            chunk_size=chunk_size,
            reset=reset,
            collection_slugs=parsed_cols,
            auto_assign_collections=auto_assign_collections,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    vespa_sync_result = None
    if sync_to_vespa:
        vespa_sync_result = await sync_emails_to_vespa(
            db=db,
            limit=max(limit, result["ingested_count"]),
        )

    return EnronIngestResponse(
        pipeline_name=result["pipeline_name"],
        source_path=result["source_path"],
        start_row=result["start_row"],
        end_row=result["end_row"],
        rows_read=result["rows_read"],
        ingested_count=result["ingested_count"],
        skipped_count=result["skipped_count"],
        attachments_extracted=result["attachments_extracted"],
        eof_reached=result["eof_reached"],
        duration_ms=result["duration_ms"],
        checkpoint=IngestionCheckpointRead.model_validate(result["checkpoint"]),
        vespa_sync=vespa_sync_result,
    )


@router.get("/checkpoint", response_model=IngestionCheckpointRead)
async def get_enron_checkpoint(
    pipeline_name: str = Query(default="enron_csv"),
    db: AsyncSession = Depends(get_db),
) -> IngestionCheckpoint:
    checkpoint = await db.get(IngestionCheckpoint, pipeline_name)
    if checkpoint is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No checkpoint found for pipeline '{pipeline_name}'",
        )
    return checkpoint


@router.get("/stats", response_model=EmailStatsResponse)
async def get_email_stats(
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> EmailStatsResponse:
    allowed_col_ids = list(security.effective_collection_ids)
    if not allowed_col_ids:
        checkpoint = await db.get(IngestionCheckpoint, "enron_csv")
        return EmailStatsResponse(
            total_emails=0,
            vespa_synced=0,
            vespa_unsynced=0,
            emails_with_attachments=0,
            total_attachments=0,
            earliest_sent_at=None,
            latest_sent_at=None,
            top_senders=[],
            checkpoint=(
                IngestionCheckpointRead.model_validate(checkpoint) if checkpoint else None
            ),
        )

    allowed_email_subq = (
        select(EmailCollection.email_id)
        .where(EmailCollection.collection_id.in_(allowed_col_ids))
        .distinct()
        .subquery()
    )

    total_emails = (
        await db.execute(
            select(func.count())
            .select_from(Email)
            .where(Email.id.in_(select(allowed_email_subq.c.email_id)))
        )
    ).scalar_one()
    vespa_synced = (
        await db.execute(
            select(func.count())
            .select_from(Email)
            .where(
                Email.id.in_(select(allowed_email_subq.c.email_id)),
                Email.vespa_synced.is_(True),
            )
        )
    ).scalar_one()
    emails_with_attachments = (
        await db.execute(
            select(func.count())
            .select_from(Email)
            .where(
                Email.id.in_(select(allowed_email_subq.c.email_id)),
                Email.has_attachments.is_(True),
            )
        )
    ).scalar_one()
    total_attachments = (
        await db.execute(
            select(func.count())
            .select_from(EmailAttachment)
            .where(EmailAttachment.email_id.in_(select(allowed_email_subq.c.email_id)))
        )
    ).scalar_one()
    earliest_sent, latest_sent = (
        await db.execute(
            select(func.min(Email.sent_at), func.max(Email.sent_at)).where(
                Email.id.in_(select(allowed_email_subq.c.email_id))
            )
        )
    ).one()

    top_sender_rows = (
        await db.execute(
            select(Email.sender, func.count().label("cnt"))
            .where(
                Email.id.in_(select(allowed_email_subq.c.email_id)),
                Email.sender != "",
            )
            .group_by(Email.sender)
            .order_by(func.count().desc())
            .limit(10)
        )
    ).all()

    checkpoint = await db.get(IngestionCheckpoint, "enron_csv")

    return EmailStatsResponse(
        total_emails=total_emails,
        vespa_synced=vespa_synced,
        vespa_unsynced=total_emails - vespa_synced,
        emails_with_attachments=emails_with_attachments,
        total_attachments=total_attachments,
        earliest_sent_at=earliest_sent,
        latest_sent_at=latest_sent,
        top_senders=[
            TopSenderStat(sender=row.sender, count=row.cnt) for row in top_sender_rows
        ],
        checkpoint=(
            IngestionCheckpointRead.model_validate(checkpoint) if checkpoint else None
        ),
    )


@router.get("", response_model=EmailListResponse)
async def list_emails(
    sender: str | None = Query(default=None),
    mailbox: str | None = Query(default=None),
    folder: str | None = Query(default=None),
    has_attachments: bool | None = Query(default=None),
    vespa_synced: bool | None = Query(default=None),
    q: str | None = Query(default=None, description="PostgreSQL ILIKE search on subject/body"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> EmailListResponse:
    allowed_col_ids = list(security.effective_collection_ids)
    if not allowed_col_ids:
        return EmailListResponse(total=0, limit=limit, offset=offset, items=[])

    allowed_email_subq = (
        select(EmailCollection.email_id)
        .where(EmailCollection.collection_id.in_(allowed_col_ids))
        .distinct()
        .subquery()
    )
    base_query = select(Email).where(Email.id.in_(select(allowed_email_subq.c.email_id)))
    count_query = (
        select(func.count())
        .select_from(Email)
        .where(Email.id.in_(select(allowed_email_subq.c.email_id)))
    )

    filters = []
    if sender:
        filters.append(Email.sender.ilike(f"%{sender}%"))
    if mailbox:
        filters.append(Email.mailbox == mailbox)
    if folder:
        filters.append(Email.folder == folder)
    if has_attachments is not None:
        filters.append(Email.has_attachments.is_(has_attachments))
    if vespa_synced is not None:
        filters.append(Email.vespa_synced.is_(vespa_synced))
    if q:
        pattern = f"%{q}%"
        filters.append(or_(Email.subject.ilike(pattern), Email.body.ilike(pattern)))

    for cond in filters:
        base_query = base_query.where(cond)
        count_query = count_query.where(cond)

    total = (await db.execute(count_query)).scalar_one()
    rows = (
        await db.execute(
            base_query.order_by(Email.sent_at.desc().nullslast(), Email.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars().all()

    return EmailListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[EmailSummaryRead.model_validate(row) for row in rows],
    )


@router.get("/{email_id}", response_model=EmailDetailRead)
async def get_email_detail(
    email_id: UUID,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> Email:
    allowed_col_ids = list(security.effective_collection_ids)
    if not allowed_col_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: no accessible collections.",
        )
    row = (
        await db.execute(
            select(Email)
            .join(EmailCollection, EmailCollection.email_id == Email.id)
            .options(selectinload(Email.attachments))
            .where(
                Email.id == email_id,
                EmailCollection.collection_id.in_(allowed_col_ids),
            )
            .distinct()
        )
    ).scalar_one_or_none()
    if row is None:
        exists = await db.scalar(select(Email.id).where(Email.id == email_id))
        if exists is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: email is outside your active Security Groups.",
            )
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Email not found",
        )
    return row
