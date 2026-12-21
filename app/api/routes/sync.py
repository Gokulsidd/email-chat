"""Dedicated Sync Status & Control API for UI-managed PostgreSQL <-> Vespa synchronization."""

from typing import Any, Literal
import json

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import get_settings
from app.db.models import Document, Email
from app.db.session import get_db
from app.services.email_sync import sync_emails_to_vespa
from app.services.enron import ingest_enron_incremental
from app.services.sync_manager import sync_manager
from app.services.vespa import _collapse_spaces, _sanitize_vespa_text, vespa_client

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


@router.get("/sample-record")
async def get_sample_storage_record(
    kind: Literal["email_attachment", "email_enron", "document"] = Query(
        default="email_attachment",
        description="Which real stored record type to compare side-by-side.",
    ),
    offset: int = Query(default=0, ge=0, le=50),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return 1 real record showing exact PostgreSQL row JSON vs exact Vespa feed payload & storage annotations."""
    settings = get_settings()

    if kind == "document":
        doc = (
            await db.execute(
                select(Document).order_by(Document.created_at.desc()).offset(offset).limit(1)
            )
        ).scalar_one_or_none()
        if doc is None and offset > 0:
            doc = (
                await db.execute(select(Document).order_by(Document.created_at.desc()).limit(1))
            ).scalar_one_or_none()
        if doc is None:
            raise HTTPException(status_code=404, detail="No documents found in PostgreSQL yet.")

        title = _sanitize_vespa_text(doc.title)
        content = _sanitize_vespa_text(doc.content)
        embed_text = f"{title}\n{content[:3500]}".strip() or "empty document"
        vespa_url = f"/document/v1/{settings.vespa_namespace}/{settings.vespa_document_type}/docid/{doc.id}"

        postgres_json = {
            "_table": "public.documents",
            "id": str(doc.id),
            "title": doc.title,
            "source": doc.source,
            "content": doc.content[:700] + ("… [truncated for preview]" if len(doc.content) > 700 else ""),
            "content_char_length": len(doc.content),
            "doc_metadata": doc.doc_metadata or {},
            "vespa_synced": doc.vespa_synced,
            "created_at": doc.created_at.isoformat() if doc.created_at else None,
            "updated_at": doc.updated_at.isoformat() if doc.updated_at else None,
        }
        vespa_payload = {
            "_endpoint": f"POST {vespa_url}",
            "fields": {
                "id": str(doc.id),
                "title": title,
                "content": content[:700] + ("… [truncated for preview]" if len(content) > 700 else ""),
                "source": _sanitize_vespa_text(doc.source),
                "metadata_json": json.dumps(doc.doc_metadata or {}),
                "created_at": int(doc.created_at.timestamp()) if doc.created_at else 0,
                "updated_at": int(doc.updated_at.timestamp()) if doc.updated_at else 0,
                "embed_text": embed_text[:450] + ("…" if len(embed_text) > 450 else ""),
            },
            "_derived_inside_vespa_on_ingest": {
                "embedding": f"tensor<bfloat16>(x[{settings.vespa_vector_dimensions}]) via {settings.query_embedder_model} (RAM HNSW)",
                "bm25_disk_fields": ["title (weight 3x)", "content (weight 2x)"],
                "paged_cold_attributes": ["source", "external_id"],
            },
        }
        return {
            "kind": kind,
            "record_id": str(doc.id),
            "label": doc.title,
            "vespa_synced": doc.vespa_synced,
            "postgres_json": postgres_json,
            "vespa_json": vespa_payload,
            "field_mappings": [
                {"pg": "public.documents.doc_metadata (JSONB)", "vespa": "metadata_json (JSON string)", "tier": "Summary"},
                {"pg": "created_at / updated_at (TIMESTAMPTZ)", "vespa": "created_at / updated_at (int epoch)", "tier": "Hot Attribute"},
                {"pg": "title + content", "vespa": "embed_text → 768d bfloat16 vector", "tier": "In-RAM HNSW"},
                {"pg": "title + content", "vespa": "BM25 inverted index postings", "tier": "Disk Index"},
            ],
        }

    # Email sample (either enterprise/attachment email or Enron email)
    stmt = select(Email).options(selectinload(Email.attachments))
    if kind == "email_attachment":
        stmt = stmt.where(Email.has_attachments.is_(True)).order_by(
            (Email.source_system != "enron_csv").desc(),
            Email.sent_at.desc().nullslast(),
        )
    else:
        stmt = stmt.where(Email.source_system == "enron_csv").order_by(
            Email.vespa_synced.desc(),
            Email.sent_at.desc().nullslast(),
        )

    email_obj = (await db.execute(stmt.offset(offset).limit(1))).scalar_one_or_none()
    if email_obj is None and offset > 0:
        email_obj = (await db.execute(stmt.limit(1))).scalar_one_or_none()
    if email_obj is None:
        raise HTTPException(status_code=404, detail="No matching email found in PostgreSQL.")

    recipients: list[str] = []
    seen_recips: set[str] = set()
    for addr in (
        (email_obj.recipients_to or [])
        + (email_obj.recipients_cc or [])
        + (email_obj.recipients_bcc or [])
    ):
        clean_addr = _sanitize_vespa_text(addr, max_len=255)
        if clean_addr and clean_addr not in seen_recips:
            seen_recips.add(clean_addr)
            recipients.append(clean_addr)

    attachment_names = [
        _sanitize_vespa_text(att.filename, max_len=500)
        for att in (email_obj.attachments or [])
        if att.filename
    ]
    attachment_text = "\n".join(
        _sanitize_vespa_text(att.extracted_text, max_len=2000)
        for att in (email_obj.attachments or [])
        if att.extracted_text
    )
    clean_subject = _collapse_spaces(email_obj.subject, max_len=2000)
    clean_body = _sanitize_vespa_text(email_obj.body, max_len=4000)
    clean_sender = _sanitize_vespa_text(email_obj.sender)

    embed_sections = []
    if clean_subject:
        embed_sections.append(f"Subject: {clean_subject}")
    if clean_sender:
        embed_sections.append(f"From: {clean_sender}")
    if attachment_names:
        embed_sections.append("Attachments: " + ", ".join(attachment_names[:10]))
    if clean_body:
        embed_sections.append(clean_body[:3000])
    if attachment_text:
        embed_sections.append(attachment_text[:1000])
    embed_text = "\n".join(embed_sections).strip() or "empty email"

    vespa_url = f"/document/v1/{settings.vespa_namespace}/{settings.vespa_email_type}/docid/{email_obj.id}"
    body_preview = (email_obj.body or "")[:600] + (
        "… [truncated for preview]" if len(email_obj.body or "") > 600 else ""
    )

    postgres_json = {
        "_tables": ["public.emails (1 row)", f"public.email_attachments ({len(email_obj.attachments)} child row(s))"],
        "id": str(email_obj.id),
        "source_system": email_obj.source_system,
        "source_file": email_obj.source_file,
        "message_id": email_obj.message_id,
        "mailbox": email_obj.mailbox,
        "folder": email_obj.folder,
        "sender": email_obj.sender,
        "recipients_to": email_obj.recipients_to or [],
        "recipients_cc": email_obj.recipients_cc or [],
        "recipients_bcc": email_obj.recipients_bcc or [],
        "subject": email_obj.subject,
        "body": body_preview,
        "body_char_length": len(email_obj.body or ""),
        "sent_at": email_obj.sent_at.isoformat() if email_obj.sent_at else None,
        "has_attachments": email_obj.has_attachments,
        "attachment_count": email_obj.attachment_count,
        "headers_metadata": email_obj.headers_metadata or {},
        "vespa_synced": email_obj.vespa_synced,
        "vespa_synced_at": email_obj.vespa_synced_at.isoformat() if email_obj.vespa_synced_at else None,
        "attachments": [
            {
                "id": str(att.id),
                "filename": att.filename,
                "content_type": att.content_type,
                "attachment_kind": att.attachment_kind,
                "size_bytes": att.size_bytes,
                "extracted_text": (att.extracted_text or "")[:240]
                + ("…" if len(att.extracted_text or "") > 240 else ""),
            }
            for att in (email_obj.attachments or [])
        ],
    }

    vespa_payload = {
        "_endpoint": f"POST {vespa_url}",
        "fields": {
            "id": str(email_obj.id),
            "source_system": _sanitize_vespa_text(email_obj.source_system),
            "source_file": _sanitize_vespa_text(email_obj.source_file),
            "message_id": _sanitize_vespa_text(email_obj.message_id),
            "mailbox": _sanitize_vespa_text(email_obj.mailbox),
            "folder": _sanitize_vespa_text(email_obj.folder),
            "sender": clean_sender,
            "recipients": recipients,
            "subject": clean_subject,
            "body": clean_body[:600] + ("… [truncated for preview]" if len(clean_body) > 600 else ""),
            "has_attachments": bool(email_obj.has_attachments),
            "attachment_names": attachment_names,
            "attachment_text": attachment_text[:300] + ("…" if len(attachment_text) > 300 else ""),
            "sent_at": int(email_obj.sent_at.timestamp()) if email_obj.sent_at else 0,
            "embed_text": embed_text[:450] + ("…" if len(embed_text) > 450 else ""),
        },
        "_derived_inside_vespa_on_ingest": {
            "embedding": f"tensor<bfloat16>(x[{settings.vespa_vector_dimensions}]) via {settings.query_embedder_model} (RAM HNSW)",
            "bm25_disk_fields": ["subject (3x)", "body (2x)", "attachment_names (2x)", "attachment_text (1.5x)"],
            "hot_filter_attributes": ["sender", "sent_at", "has_attachments", "source_system"],
            "paged_cold_attributes": ["source_file", "message_id", "mailbox", "folder", "recipients"],
        },
    }

    # Check if record currently exists live in Vespa
    vespa_live_present = False
    try:
        client = await vespa_client._get_client()
        check = await client.get(vespa_client._doc_endpoint(settings.vespa_email_type, email_obj.id), timeout=2.0)
        vespa_live_present = check.status_code == 200
    except Exception:
        pass

    return {
        "kind": kind,
        "record_id": str(email_obj.id),
        "label": clean_subject or "(no subject)",
        "vespa_synced": email_obj.vespa_synced,
        "vespa_live_verified": vespa_live_present,
        "postgres_json": postgres_json,
        "vespa_json": vespa_payload,
        "field_mappings": [
            {"pg": "recipients_to + cc + bcc (3 arrays)", "vespa": "recipients (1 merged array)", "tier": "Paged Cold"},
            {"pg": "email_attachments[] (child table)", "vespa": "attachment_names[] + attachment_text", "tier": "Disk BM25"},
            {"pg": "sent_at (TIMESTAMPTZ)", "vespa": "sent_at (int64 Unix epoch)", "tier": "Hot Filter"},
            {"pg": "subject + sender + body + attachments", "vespa": "embed_text → 768d bfloat16 vector", "tier": "In-RAM HNSW"},
            {"pg": "headers_metadata (JSONB)", "vespa": "Not indexed (kept only in Postgres)", "tier": "Postgres Only"},
        ],
    }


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
