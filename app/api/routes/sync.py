"""Dedicated Sync Status & Control API for UI-managed PostgreSQL <-> Vespa synchronization."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.services.email_sync import sync_emails_to_vespa
from app.services.enron import ingest_enron_incremental
from app.services.sync_manager import sync_manager

router = APIRouter(prefix="/api/v1/sync", tags=["sync"])


class SyncStartRequest(BaseModel):
    batch_size: int = Field(default=500, ge=50, le=2000)
    concurrency: int = Field(default=4, ge=1, le=32)
    force_full_reindex: bool = Field(default=False)
    include_documents: bool = Field(default=True)


class EnronBatchRequest(BaseModel):
    limit: int = Field(default=1000, ge=100, le=20000)
    chunk_size: int = Field(default=250, ge=50, le=1000)
    auto_sync: bool = Field(default=True)


@router.get("/status")
async def get_sync_status(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    """Return live PostgreSQL <-> Vespa parity counts, active job telemetry, ETA, and logs."""
    return await sync_manager.get_status(db)


@router.post("/start")
async def start_background_sync(payload: SyncStartRequest) -> dict[str, Any]:
    """Start a managed chunked background sync job from PostgreSQL into Vespa."""
    return await sync_manager.start(
        batch_size=payload.batch_size,
        concurrency=payload.concurrency,
        force_full_reindex=payload.force_full_reindex,
        include_documents=payload.include_documents,
    )


@router.post("/stop")
async def stop_background_sync() -> dict[str, Any]:
    """Gracefully pause the active background sync job after the current batch commits."""
    return await sync_manager.stop()


@router.post("/batch")
async def run_single_sync_batch(
    limit: int = Query(default=500, ge=10, le=2000),
    concurrency: int = Query(default=8, ge=1, le=32),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Run one synchronous test batch of unsynced emails and return exact latency & throughput."""
    if sync_manager.state.running:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A background sync job is already running. Stop it first before running a manual batch.",
        )
    res = await sync_emails_to_vespa(db=db, limit=limit, concurrency=concurrency, force_all=False)
    secs = max(0.001, float(res["duration_ms"]) / 1000.0)
    res["rate_per_sec"] = round(int(res["synced_count"]) / secs, 2)
    return res


@router.post("/ingest-enron")
async def ingest_next_enron_batch(
    payload: EnronBatchRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Ingest the next incremental batch of Enron emails into Postgres and optionally start Vespa sync."""
    try:
        ingest_result = await ingest_enron_incremental(
            db=db,
            limit=payload.limit,
            chunk_size=payload.chunk_size,
            reset=False,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    sync_trigger = None
    if payload.auto_sync and not sync_manager.state.running:
        sync_trigger = await sync_manager.start(batch_size=500, concurrency=8)

    return {
        "ingested_count": ingest_result["ingested_count"],
        "skipped_count": ingest_result["skipped_count"],
        "attachments_extracted": ingest_result["attachments_extracted"],
        "start_row": ingest_result["start_row"],
        "end_row": ingest_result["end_row"],
        "duration_ms": ingest_result["duration_ms"],
        "sync_started": sync_trigger,
    }
