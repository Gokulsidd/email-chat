"""Enterprise connector registry & ingestion helpers (OneDrive, Outlook, Laserfiche, Exchange)."""

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from pathlib import Path
from typing import Literal
import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import (
    Collection,
    Document,
    DocumentCollection,
    Email,
    EmailAttachment,
    EmailCollection,
)
from app.schemas.connector import (
    ConnectorIngestRequest,
    ConnectorIngestResponse,
    ConnectorSource,
    ConnectorStatusItem,
    ConnectorUploadResponse,
)
from app.services.enron import parse_enron_row
from app.services.extractors import chunk_text, extract_text_from_bytes
from app.services.security_acls import compute_document_acls_batch, compute_email_acls_batch
from app.services.vespa import VespaServiceError, vespa_client


async def _resolve_target_collection_ids(
    db: AsyncSession,
    tokens: list[str] | None,
) -> list[uuid.UUID]:
    if not tokens:
        return []
    uuids: list[uuid.UUID] = []
    slugs: list[str] = []
    for raw in tokens:
        tok = (raw or "").strip()
        if not tok:
            continue
        try:
            uuids.append(uuid.UUID(tok))
        except ValueError:
            slugs.append(tok.lower())
    found: set[uuid.UUID] = set()
    if uuids:
        rows = (await db.execute(select(Collection.id).where(Collection.id.in_(uuids)))).scalars().all()
        found.update(rows)
    if slugs:
        rows = (await db.execute(select(Collection.id).where(Collection.slug.in_(slugs)))).scalars().all()
        found.update(rows)
    return list(found)


@dataclass(frozen=True)
class ConnectorSpec:
    source_system: str
    display_name: str
    record_type: Literal["email", "document"]
    required_env_vars: tuple[str, ...]
    description: str


CONNECTOR_SPECS: tuple[ConnectorSpec, ...] = (
    ConnectorSpec(
        source_system="enron_csv",
        display_name="Enron Email Dataset (Local CSV)",
        record_type="email",
        required_env_vars=("ENRON_CSV_PATH",),
        description="Incremental local Enron corpus loader staged in enron_data Docker volume.",
    ),
    ConnectorSpec(
        source_system="outlook",
        display_name="Microsoft Outlook (Graph Mail)",
        record_type="email",
        required_env_vars=("MS_GRAPH_TENANT_ID", "MS_GRAPH_CLIENT_ID", "MS_GRAPH_CLIENT_SECRET"),
        description="Microsoft Graph API email & attachment connector (supports JSON push & .eml uploads).",
    ),
    ConnectorSpec(
        source_system="exchange",
        display_name="Microsoft Exchange Server / Online",
        record_type="email",
        required_env_vars=("MS_GRAPH_TENANT_ID", "MS_GRAPH_CLIENT_ID", "MS_GRAPH_CLIENT_SECRET"),
        description="Enterprise Exchange mailbox & archive connector (supports JSON push & .eml uploads).",
    ),
    ConnectorSpec(
        source_system="onedrive",
        display_name="Microsoft OneDrive / SharePoint",
        record_type="document",
        required_env_vars=("MS_GRAPH_TENANT_ID", "MS_GRAPH_CLIENT_ID", "MS_GRAPH_CLIENT_SECRET"),
        description="Microsoft Graph drive document connector (PDF, DOCX, XLSX, TXT extraction + chunking).",
    ),
    ConnectorSpec(
        source_system="laserfiche",
        display_name="Laserfiche ECM Repository",
        record_type="document",
        required_env_vars=("LASERFICHE_BASE_URL", "LASERFICHE_API_KEY"),
        description="Laserfiche enterprise content management connector (PDF/DOCX/XLSX extraction + metadata).",
    ),
)


def _is_connector_configured(spec: ConnectorSpec) -> bool:
    settings = get_settings()
    if spec.source_system == "enron_csv":
        return Path(settings.enron_csv_path).exists()
    if spec.source_system in {"outlook", "exchange", "onedrive"}:
        return bool(
            settings.ms_graph_tenant_id
            and settings.ms_graph_client_id
            and settings.ms_graph_client_secret
        )
    if spec.source_system == "laserfiche":
        return bool(settings.laserfiche_base_url and settings.laserfiche_api_key)
    return False


async def list_connector_statuses(db: AsyncSession) -> list[ConnectorStatusItem]:
    items: list[ConnectorStatusItem] = []
    for spec in CONNECTOR_SPECS:
        if spec.record_type == "email":
            total = (
                await db.execute(
                    select(func.count())
                    .select_from(Email)
                    .where(Email.source_system == spec.source_system)
                )
            ).scalar_one()
            synced = (
                await db.execute(
                    select(func.count())
                    .select_from(Email)
                    .where(
                        Email.source_system == spec.source_system,
                        Email.vespa_synced.is_(True),
                    )
                )
            ).scalar_one()
        else:
            total = (
                await db.execute(
                    select(func.count())
                    .select_from(Document)
                    .where(Document.source == spec.source_system)
                )
            ).scalar_one()
            synced = (
                await db.execute(
                    select(func.count())
                    .select_from(Document)
                    .where(
                        Document.source == spec.source_system,
                        Document.vespa_synced.is_(True),
                    )
                )
            ).scalar_one()

        items.append(
            ConnectorStatusItem(
                source_system=spec.source_system,
                display_name=spec.display_name,
                record_type=spec.record_type,
                configured=_is_connector_configured(spec),
                required_env_vars=list(spec.required_env_vars),
                postgres_count=total,
                vespa_synced_count=synced,
                description=spec.description,
            )
        )
    return items


async def ingest_connector_payload(
    db: AsyncSession,
    source_system: ConnectorSource,
    payload: ConnectorIngestRequest,
) -> ConnectorIngestResponse:
    created_ids: list[uuid.UUID] = []
    errors: list[str] = []
    ingested_docs = 0
    ingested_emails = 0
    ingested_attachments = 0
    skipped_duplicates = 0
    vespa_synced = 0
    vespa_failed = 0

    target_col_ids = await _resolve_target_collection_ids(db, payload.collection_ids)
    custom_meta = payload.custom_metadata or {}

    docs_to_sync: list[Document] = []
    for doc_in in payload.documents:
        chunks = (
            chunk_text(
                doc_in.content,
                chunk_size=payload.chunk_size,
                overlap=payload.chunk_overlap,
            )
            if payload.chunk_long_documents
            else [doc_in.content]
        )
        total_chunks = len(chunks)
        for idx, chunk_body in enumerate(chunks):
            title = (
                f"{doc_in.title} (Part {idx + 1}/{total_chunks})"
                if total_chunks > 1
                else doc_in.title
            )[:255]
            meta = dict(doc_in.doc_metadata or {})
            meta.update(
                {
                    "connector": source_system,
                    "external_id": doc_in.external_id,
                    "chunk_index": idx,
                    "total_chunks": total_chunks,
                }
            )
            doc_obj = Document(
                title=title,
                content=chunk_body,
                source=source_system,
                doc_metadata=meta,
                vespa_synced=False,
            )
            db.add(doc_obj)
            docs_to_sync.append(doc_obj)
            ingested_docs += 1

    if docs_to_sync:
        await db.commit()
        for doc_obj in docs_to_sync:
            await db.refresh(doc_obj)
            created_ids.append(doc_obj.id)

        if target_col_ids:
            await db.execute(
                pg_insert(DocumentCollection)
                .values(
                    [
                        {
                            "document_id": d.id,
                            "collection_id": cid,
                            "custom_metadata": custom_meta,
                        }
                        for d in docs_to_sync
                        for cid in target_col_ids
                    ]
                )
                .on_conflict_do_nothing()
            )
            await db.commit()

        if payload.sync_to_vespa:
            doc_acls = await compute_document_acls_batch(db, [d.id for d in docs_to_sync])
            for doc_obj in docs_to_sync:
                try:
                    cols, sgs = doc_acls.get(doc_obj.id, ([], []))
                    await vespa_client.upsert_document(
                        doc_obj,
                        security_group_ids=sgs,
                        collection_ids=cols,
                    )
                    doc_obj.vespa_synced = True
                    vespa_synced += 1
                except VespaServiceError as exc:
                    vespa_failed += 1
                    errors.append(f"doc:{doc_obj.id}: {exc}")
            await db.commit()

    emails_to_sync: list[Email] = []
    for email_in in payload.emails:
        source_file = f"{source_system}/{email_in.external_id}"[:512]
        email_id = uuid.uuid4()
        stmt = (
            pg_insert(Email)
            .values(
                {
                    "id": email_id,
                    "source_system": source_system,
                    "source_file": source_file,
                    "message_id": email_in.message_id,
                    "mailbox": email_in.mailbox[:128],
                    "folder": email_in.folder[:255],
                    "sender": email_in.sender[:512],
                    "recipients_to": email_in.recipients_to,
                    "recipients_cc": email_in.recipients_cc,
                    "recipients_bcc": email_in.recipients_bcc,
                    "subject": email_in.subject,
                    "body": email_in.body,
                    "sent_at": email_in.sent_at,
                    "has_attachments": len(email_in.attachments) > 0,
                    "attachment_count": len(email_in.attachments),
                    "headers_metadata": email_in.headers_metadata,
                    "vespa_synced": False,
                }
            )
            .on_conflict_do_nothing(index_elements=["source_file"])
            .returning(Email.id)
        )
        inserted_id = (await db.execute(stmt)).scalar_one_or_none()
        if inserted_id is None:
            skipped_duplicates += 1
            continue

        for att in email_in.attachments:
            db.add(
                EmailAttachment(
                    email_id=inserted_id,
                    filename=att.filename[:512],
                    content_type=att.content_type[:255],
                    attachment_kind="connector_payload",
                    size_bytes=att.size_bytes,
                    extracted_text=att.extracted_text,
                    metadata_json=att.metadata_json,
                )
            )
            ingested_attachments += 1

        if target_col_ids:
            await db.execute(
                pg_insert(EmailCollection)
                .values(
                    [
                        {
                            "email_id": inserted_id,
                            "collection_id": cid,
                            "custom_metadata": custom_meta,
                        }
                        for cid in target_col_ids
                    ]
                )
                .on_conflict_do_nothing()
            )

        await db.commit()
        email_obj = await db.get(Email, inserted_id)
        if email_obj is not None:
            emails_to_sync.append(email_obj)
            created_ids.append(email_obj.id)
            ingested_emails += 1

    if emails_to_sync and payload.sync_to_vespa:
        email_acls = await compute_email_acls_batch(db, [e.id for e in emails_to_sync])
        synced_ids, batch_errors = await vespa_client.upsert_emails_batch(
            emails_to_sync,
            concurrency=8,
            acls_by_email_id=email_acls,
        )
        now = datetime.now(timezone.utc)
        for email_obj in emails_to_sync:
            if email_obj.id in synced_ids:
                email_obj.vespa_synced = True
                email_obj.vespa_synced_at = now
        await db.commit()
        vespa_synced += len(synced_ids)
        vespa_failed += len(batch_errors)
        errors.extend(batch_errors)

    return ConnectorIngestResponse(
        source_system=source_system,
        ingested_documents=ingested_docs,
        ingested_emails=ingested_emails,
        ingested_attachments=ingested_attachments,
        skipped_duplicates=skipped_duplicates,
        vespa_synced=vespa_synced,
        vespa_failed=vespa_failed,
        created_ids=created_ids,
        errors=errors,
    )


async def ingest_uploaded_file(
    db: AsyncSession,
    source_system: ConnectorSource,
    filename: str,
    data: bytes,
    content_type: str | None = None,
    title: str | None = None,
    chunk_size: int = 1200,
    chunk_overlap: int = 200,
    sync_to_vespa: bool = True,
    collection_ids: list[str] | None = None,
    custom_metadata: dict | None = None,
) -> ConnectorUploadResponse:
    sha = hashlib.sha256(data).hexdigest()
    ext = Path(filename or "").suffix.lower()
    target_col_ids = await _resolve_target_collection_ids(db, collection_ids)
    extra_meta = custom_metadata or {}

    # Handle .eml files as rich RFC-2822 emails + binary MIME attachments.
    if ext == ".eml" or (content_type or "").lower() == "message/rfc822":
        raw_message = data.decode("utf-8", errors="replace")
        source_file = f"{source_system}/uploads/{sha[:12]}_{filename}"[:512]
        parsed = parse_enron_row(source_file, raw_message)
        email_obj = Email(
            source_system=source_system,
            source_file=source_file,
            message_id=parsed.message_id,
            mailbox=parsed.mailbox or source_system,
            folder=parsed.folder or "uploads",
            sender=parsed.sender,
            recipients_to=parsed.recipients_to,
            recipients_cc=parsed.recipients_cc,
            recipients_bcc=parsed.recipients_bcc,
            subject=parsed.subject or (title or filename),
            body=parsed.body,
            sent_at=parsed.sent_at,
            has_attachments=len(parsed.attachments) > 0,
            attachment_count=len(parsed.attachments),
            headers_metadata={**parsed.headers_metadata, "uploaded_sha256": sha},
            vespa_synced=False,
        )
        db.add(email_obj)
        await db.flush()
        for att in parsed.attachments:
            db.add(
                EmailAttachment(
                    email_id=email_obj.id,
                    filename=att.filename,
                    content_type=att.content_type,
                    attachment_kind=att.attachment_kind,
                    size_bytes=att.size_bytes,
                    sha256=att.sha256,
                    extracted_text=att.extracted_text,
                    metadata_json=att.metadata_json,
                )
            )
        if target_col_ids:
            await db.execute(
                pg_insert(EmailCollection)
                .values(
                    [
                        {
                            "email_id": email_obj.id,
                            "collection_id": cid,
                            "custom_metadata": extra_meta,
                        }
                        for cid in target_col_ids
                    ]
                )
                .on_conflict_do_nothing()
            )
        await db.commit()
        await db.refresh(email_obj)

        synced = 0
        if sync_to_vespa:
            email_acls = await compute_email_acls_batch(db, [email_obj.id])
            cols, sgs = email_acls.get(email_obj.id, ([], []))
            await vespa_client.upsert_email(
                email_obj,
                security_group_ids=sgs,
                collection_ids=cols,
            )
            email_obj.vespa_synced = True
            email_obj.vespa_synced_at = datetime.now(timezone.utc)
            await db.commit()
            synced = 1

        return ConnectorUploadResponse(
            source_system=source_system,
            filename=filename,
            content_type="message/rfc822",
            size_bytes=len(data),
            sha256=sha,
            record_type="email",
            chunks_created=1,
            extracted_char_count=len(parsed.body)
            + sum(len(a.extracted_text or "") for a in parsed.attachments),
            extraction_metadata={
                "extractor": "rfc822_eml",
                "attachments_extracted": len(parsed.attachments),
            },
            created_ids=[email_obj.id],
            vespa_synced=synced,
        )

    # Handle PDF, DOCX, XLSX, TXT, CSV, JSON, MD documents.
    extracted_text, resolved_mime, extract_meta = extract_text_from_bytes(
        filename=filename,
        data=data,
        content_type=content_type,
    )
    if not extracted_text:
        raise ValueError(
            f"No extractable text found in '{filename}' (detected {resolved_mime}; details={extract_meta})."
        )

    chunks = chunk_text(extracted_text, chunk_size=chunk_size, overlap=chunk_overlap)
    total_chunks = len(chunks)
    base_title = (title or Path(filename).stem or filename).strip()

    created_docs: list[Document] = []
    for idx, piece in enumerate(chunks):
        chunk_title = (
            f"{base_title} (Chunk {idx + 1}/{total_chunks})"
            if total_chunks > 1
            else base_title
        )[:255]
        doc_obj = Document(
            title=chunk_title,
            content=piece,
            source=source_system,
            doc_metadata={
                "connector": source_system,
                "filename": filename,
                "content_type": resolved_mime,
                "size_bytes": len(data),
                "sha256": sha,
                "chunk_index": idx,
                "total_chunks": total_chunks,
                **extract_meta,
            },
            vespa_synced=False,
        )
        db.add(doc_obj)
        created_docs.append(doc_obj)

    await db.commit()
    for doc_obj in created_docs:
        await db.refresh(doc_obj)

    if target_col_ids:
        await db.execute(
            pg_insert(DocumentCollection)
            .values(
                [
                    {
                        "document_id": d.id,
                        "collection_id": cid,
                        "custom_metadata": extra_meta,
                    }
                    for d in created_docs
                    for cid in target_col_ids
                ]
            )
            .on_conflict_do_nothing()
        )
        await db.commit()

    synced = 0
    if sync_to_vespa:
        doc_acls = await compute_document_acls_batch(db, [d.id for d in created_docs])
        for doc_obj in created_docs:
            cols, sgs = doc_acls.get(doc_obj.id, ([], []))
            await vespa_client.upsert_document(
                doc_obj,
                security_group_ids=sgs,
                collection_ids=cols,
            )
            doc_obj.vespa_synced = True
            synced += 1
        await db.commit()

    return ConnectorUploadResponse(
        source_system=source_system,
        filename=filename,
        content_type=resolved_mime,
        size_bytes=len(data),
        sha256=sha,
        record_type="document",
        chunks_created=total_chunks,
        extracted_char_count=len(extracted_text),
        extraction_metadata=extract_meta,
        created_ids=[d.id for d in created_docs],
        vespa_synced=synced,
    )
