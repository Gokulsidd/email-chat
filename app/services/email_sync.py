from datetime import datetime, timezone
import logging
import time

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import Email
from app.services.security_acls import compute_email_acls_batch
from app.services.vespa import vespa_client

logger = logging.getLogger(__name__)


async def sync_emails_to_vespa(
    db: AsyncSession,
    limit: int = 1000,
    concurrency: int = 8,
    force_all: bool = False,
) -> dict:
    """Incrementally sync up to `limit` Postgres emails (and attachments) into Vespa."""
    started = time.perf_counter()

    query = (
        select(Email)
        .options(selectinload(Email.attachments))
        .order_by(Email.created_at.asc())
        .limit(limit)
    )
    if not force_all:
        query = query.where(Email.vespa_synced.is_(False))

    emails = list((await db.execute(query)).scalars().all())
    acls_map = await compute_email_acls_batch(db, [e.id for e in emails])
    synced_ids, errors = await vespa_client.upsert_emails_batch(
        emails,
        concurrency=concurrency,
        acls_by_email_id=acls_map,
    )

    if synced_ids:
        now = datetime.now(timezone.utc)
        await db.execute(
            update(Email)
            .where(Email.id.in_(synced_ids))
            .values(vespa_synced=True, vespa_synced_at=now)
        )
        await db.commit()

    remaining_unsynced = (
        await db.execute(
            select(func.count())
            .select_from(Email)
            .where(Email.vespa_synced.is_(False))
        )
    ).scalar_one()

    duration_ms = round((time.perf_counter() - started) * 1000, 2)
    logger.info(
        "Vespa email sync done: synced=%d failed=%d remaining=%d concurrency=%d duration_ms=%.1f",
        len(synced_ids),
        len(errors),
        remaining_unsynced,
        concurrency,
        duration_ms,
    )
    return {
        "requested_limit": limit,
        "synced_count": len(synced_ids),
        "failed_count": len(errors),
        "remaining_unsynced": remaining_unsynced,
        "duration_ms": duration_ms,
        "errors": errors[:25],
    }
