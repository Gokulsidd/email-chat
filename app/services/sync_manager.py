"""Managed background PostgreSQL -> Vespa sync controller with live progress, ETA, and UI controls."""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import time
from typing import Any
from uuid import uuid4

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Document, Email, EmailAttachment, IngestionCheckpoint
from app.db.session import AsyncSessionLocal
from app.services.email_sync import sync_emails_to_vespa
from app.services.security_acls import compute_document_acls_batch, compute_email_acls_batch
from app.services.vespa import VespaServiceError, vespa_client

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class SyncJobState:
    running: bool = False
    stop_requested: bool = False
    job_id: str | None = None
    mode: str = "idle"  # idle | incremental | full_reindex
    started_at: str | None = None
    finished_at: str | None = None
    batch_size: int = 500
    concurrency: int = 8
    batches_completed: int = 0
    docs_synced: int = 0
    emails_synced: int = 0
    failed_count: int = 0
    rate_per_sec: float = 0.0
    last_batch_ms: float | None = None
    last_error: str | None = None
    recent_logs: deque[str] = field(default_factory=lambda: deque(maxlen=60))
    _start_mono: float = 0.0


class SyncManager:
    """Singleton async manager orchestrating safe chunked PostgreSQL -> Vespa sync jobs."""

    def __init__(self) -> None:
        self.state = SyncJobState()
        self._task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()

    def _log(self, message: str) -> None:
        ts = datetime.now(timezone.utc).strftime("%H:%M:%S")
        entry = f"[{ts} UTC] {message}"
        self.state.recent_logs.append(entry)
        logger.info("[sync-manager] %s", message)

    async def start(
        self,
        *,
        batch_size: int = 500,
        concurrency: int = 8,
        force_full_reindex: bool = False,
        include_documents: bool = True,
    ) -> dict[str, Any]:
        async with self._lock:
            if self.state.running and self._task and not self._task.done():
                return {
                    "started": False,
                    "message": f"Sync job {self.state.job_id} is already running.",
                    "job_id": self.state.job_id,
                }

            job_id = uuid4().hex[:10]
            self.state = SyncJobState(
                running=True,
                stop_requested=False,
                job_id=job_id,
                mode="full_reindex" if force_full_reindex else "incremental",
                started_at=_utc_now_iso(),
                batch_size=max(50, min(batch_size, 2000)),
                concurrency=max(1, min(concurrency, 32)),
                _start_mono=time.perf_counter(),
            )
            self._log(
                f"Started job {job_id} (mode={self.state.mode}, batch_size={self.state.batch_size}, concurrency={self.state.concurrency})"
            )
            self._task = asyncio.create_task(
                self._run_loop(
                    force_full_reindex=force_full_reindex,
                    include_documents=include_documents,
                )
            )
            return {
                "started": True,
                "message": f"Started {self.state.mode} sync job {job_id}.",
                "job_id": job_id,
            }

    async def stop(self) -> dict[str, Any]:
        async with self._lock:
            if not self.state.running:
                return {"stopping": False, "message": "No active sync job is running."}
            self.state.stop_requested = True
            self._log("Graceful stop requested — will halt after current batch commits.")
            return {
                "stopping": True,
                "message": f"Stop requested for job {self.state.job_id}; finishing active batch safely.",
                "job_id": self.state.job_id,
            }

    async def _sync_documents(self, db: AsyncSession, force_all: bool) -> int:
        query = select(Document).order_by(Document.created_at.asc())
        if not force_all:
            query = query.where(Document.vespa_synced.is_(False))
        docs = (await db.execute(query)).scalars().all()
        doc_acls = await compute_document_acls_batch(db, [d.id for d in docs])
        synced = 0
        for doc in docs:
            try:
                cols, sgs = doc_acls.get(doc.id, ([], []))
                await vespa_client.upsert_document(
                    doc,
                    security_group_ids=sgs,
                    collection_ids=cols,
                )
                doc.vespa_synced = True
                synced += 1
            except VespaServiceError as exc:
                self.state.failed_count += 1
                self.state.last_error = str(exc)
                self._log(f"Doc {doc.id} sync error: {exc}")
        if synced:
            await db.commit()
            self.state.docs_synced += synced
            self._log(f"Synced {synced} enterprise document(s) to Vespa.")
        return synced

    async def _run_loop(
        self,
        *,
        force_full_reindex: bool,
        include_documents: bool,
    ) -> None:
        try:
            async with AsyncSessionLocal() as db:
                if force_full_reindex:
                    await db.execute(update(Email).values(vespa_synced=False, vespa_synced_at=None))
                    if include_documents:
                        await db.execute(update(Document).values(vespa_synced=False))
                    await db.commit()
                    self._log("Reset vespa_synced flags in PostgreSQL for full re-index.")

                if include_documents:
                    await self._sync_documents(db, force_all=force_full_reindex)

                # Priority sync: non-Enron enterprise emails (Outlook/Exchange) first so demo/live mail is instant.
                priority_rows = (
                    await db.execute(
                        select(Email.id).where(
                            Email.vespa_synced.is_(False),
                            Email.source_system != "enron_csv",
                        )
                    )
                ).scalars().all()
                if priority_rows:
                    await self._sync_priority_ids(db, list(priority_rows))

            # Main chunked batch loop
            while not self.state.stop_requested:
                async with AsyncSessionLocal() as db:
                    res = await sync_emails_to_vespa(
                        db=db,
                        limit=self.state.batch_size,
                        concurrency=self.state.concurrency,
                        force_all=False,
                    )
                synced_now = int(res["synced_count"])
                failed_now = int(res["failed_count"])
                remaining = int(res["remaining_unsynced"])
                batch_ms = float(res["duration_ms"])

                self.state.batches_completed += 1
                self.state.emails_synced += synced_now
                self.state.failed_count += failed_now
                self.state.last_batch_ms = round(batch_ms, 1)
                elapsed_s = max(0.001, time.perf_counter() - self.state._start_mono)
                self.state.rate_per_sec = round(self.state.emails_synced / elapsed_s, 2)

                if res.get("errors"):
                    self.state.last_error = str(res["errors"][0])

                if synced_now == 0 and remaining == 0:
                    self._log("All PostgreSQL emails are 100% synced in Vespa.")
                    break

                self._log(
                    f"Batch #{self.state.batches_completed}: +{synced_now} synced, {failed_now} failed "
                    f"({round(batch_ms / 1000, 1)}s, avg {self.state.rate_per_sec}/s, remaining={remaining:,})"
                )
                if remaining == 0 or (synced_now == 0 and failed_now > 0):
                    if synced_now == 0 and failed_now > 0:
                        self._log("Stopped batch loop because 0 rows succeeded in last batch.")
                    break

            if self.state.stop_requested:
                self._log(
                    f"Job {self.state.job_id} paused cleanly after {self.state.emails_synced:,} emails."
                )
            else:
                self._log(
                    f"Job {self.state.job_id} completed: {self.state.emails_synced:,} emails + {self.state.docs_synced} docs synced."
                )
        except Exception as exc:
            self.state.last_error = str(exc)
            self._log(f"Job {self.state.job_id} crashed: {exc}")
            logger.exception("SyncManager background loop failed")
        finally:
            self.state.running = False
            self.state.finished_at = _utc_now_iso()

    async def _sync_priority_ids(self, db: AsyncSession, ids: list[Any]) -> None:
        from sqlalchemy.orm import selectinload

        started = time.perf_counter()
        rows = (
            await db.execute(
                select(Email)
                .options(selectinload(Email.attachments))
                .where(Email.id.in_(ids))
            )
        ).scalars().all()
        if not rows:
            return
        acls_map = await compute_email_acls_batch(db, [e.id for e in rows])
        synced_ids, errors = await vespa_client.upsert_emails_batch(
            list(rows),
            concurrency=min(8, self.state.concurrency),
            acls_by_email_id=acls_map,
        )
        if synced_ids:
            await db.execute(
                update(Email)
                .where(Email.id.in_(synced_ids))
                .values(vespa_synced=True, vespa_synced_at=datetime.now(timezone.utc))
            )
            await db.commit()
            self.state.emails_synced += len(synced_ids)
        if errors:
            self.state.failed_count += len(errors)
            self.state.last_error = errors[0]
        ms = round((time.perf_counter() - started) * 1000, 1)
        self._log(
            f"Priority enterprise sync: +{len(synced_ids)} Outlook/Exchange email(s) synced in {ms} ms."
        )

    async def get_status(self, db: AsyncSession) -> dict[str, Any]:
        settings = get_settings()

        pg_emails = int((await db.scalar(select(func.count(Email.id)))) or 0)
        pg_synced = int(
            (await db.scalar(select(func.count(Email.id)).where(Email.vespa_synced.is_(True))))
            or 0
        )
        pg_unsynced = max(0, pg_emails - pg_synced)
        pg_attachments = int((await db.scalar(select(func.count(EmailAttachment.id)))) or 0)

        pg_docs = int((await db.scalar(select(func.count(Document.id)))) or 0)
        pg_docs_synced = int(
            (await db.scalar(select(func.count(Document.id)).where(Document.vespa_synced.is_(True))))
            or 0
        )

        checkpoint = (
            await db.execute(
                select(IngestionCheckpoint).where(IngestionCheckpoint.pipeline_name == "enron_csv")
            )
        ).scalar_one_or_none()

        # Live Vespa index counts
        vespa_email_count = 0
        vespa_doc_count = 0
        vespa_status = "unreachable"
        try:
            client = await vespa_client._get_client()
            url = f"{settings.vespa_url.rstrip('/')}/search/"
            er = await client.get(
                url,
                params={"yql": f"select id from {settings.vespa_email_type} where true", "hits": 0},
            )
            dr = await client.get(
                url,
                params={"yql": f"select id from {settings.vespa_document_type} where true", "hits": 0},
            )
            if er.status_code == 200 and dr.status_code == 200:
                vespa_status = "up"
                vespa_email_count = int(er.json().get("root", {}).get("fields", {}).get("totalCount", 0))
                vespa_doc_count = int(dr.json().get("root", {}).get("fields", {}).get("totalCount", 0))
            else:
                vespa_status = "degraded"
        except Exception:
            vespa_status = "unreachable"

        sync_pct = round((pg_synced / pg_emails) * 100, 2) if pg_emails > 0 else 100.0
        eta_seconds: int | None = None
        if self.state.running and self.state.rate_per_sec > 0.1 and pg_unsynced > 0:
            eta_seconds = int(pg_unsynced / self.state.rate_per_sec)

        resolved_provider, resolved_model, _, _ = settings.resolve_llm_target()

        return {
            "vespa_status": vespa_status,
            "postgres": {
                "total_emails": pg_emails,
                "synced_emails": pg_synced,
                "unsynced_emails": pg_unsynced,
                "total_attachments": pg_attachments,
                "total_documents": pg_docs,
                "synced_documents": pg_docs_synced,
                "unsynced_documents": max(0, pg_docs - pg_docs_synced),
                "enron_checkpoint_row": checkpoint.last_row_index if checkpoint else 0,
            },
            "vespa": {
                "live_email_count": vespa_email_count,
                "live_doc_count": vespa_doc_count,
                "embedding_model": settings.query_embedder_model,
                "vector_dimensions": settings.vespa_vector_dimensions,
                "vector_cell_type": "bfloat16",
                "paged_attributes": ["source_file", "message_id", "mailbox", "folder", "recipients"],
            },
            "models": {
                "llm_provider": resolved_provider,
                "llm_model": resolved_model,
                "embedding_model": settings.query_embedder_model,
                "reranker_model": settings.reranker_model,
            },
            "sync_percentage": sync_pct,
            "job": {
                "running": self.state.running,
                "stop_requested": self.state.stop_requested,
                "job_id": self.state.job_id,
                "mode": self.state.mode,
                "started_at": self.state.started_at,
                "finished_at": self.state.finished_at,
                "batch_size": self.state.batch_size,
                "concurrency": self.state.concurrency,
                "batches_completed": self.state.batches_completed,
                "docs_synced": self.state.docs_synced,
                "emails_synced": self.state.emails_synced,
                "failed_count": self.state.failed_count,
                "rate_per_sec": self.state.rate_per_sec,
                "eta_seconds": eta_seconds,
                "last_batch_ms": self.state.last_batch_ms,
                "last_error": self.state.last_error,
                "recent_logs": list(self.state.recent_logs),
            },
        }


sync_manager = SyncManager()
