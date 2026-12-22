import csv
from dataclasses import dataclass, field
from datetime import datetime, timezone
import email
from email import policy
from email.message import Message
from email.utils import getaddresses, parsedate_to_datetime
import hashlib
import itertools
import logging
import mimetypes
from pathlib import Path
import re
import time
import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import Collection, Email, EmailAttachment, EmailCollection, IngestionCheckpoint
from app.services.extractors import extract_text_from_bytes
from app.services.security_acls import deterministic_poc_email_collections

logger = logging.getLogger(__name__)

# Support large email bodies in Enron CSV (up to 10 MB per field).
csv.field_size_limit(10 * 1024 * 1024)

INLINE_FILE_REF_RE = re.compile(r"<<\s*File:\s*([^>]+?)>>", re.IGNORECASE)
BULLET_FILE_REF_RE = re.compile(
    r"^\s*-\s+([^\r\n/\\<>]{1,180}\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|rtf|zip|msg|jpg|jpeg|png|gif|tif|tiff))\s*$",
    re.IGNORECASE | re.MULTILINE,
)

TEXT_MIME_TYPES = {
    "application/json",
    "application/xml",
    "application/csv",
    "text/csv",
}
MAX_EXTRACTED_TEXT_CHARS = 200_000


@dataclass
class ParsedAttachment:
    filename: str
    content_type: str
    attachment_kind: str
    size_bytes: int | None = None
    sha256: str | None = None
    extracted_text: str | None = None
    metadata_json: dict = field(default_factory=dict)


@dataclass
class ParsedEmail:
    source_file: str
    message_id: str | None
    mailbox: str
    folder: str
    sender: str
    recipients_to: list[str]
    recipients_cc: list[str]
    recipients_bcc: list[str]
    subject: str
    body: str
    sent_at: datetime | None
    headers_metadata: dict
    attachments: list[ParsedAttachment] = field(default_factory=list)


def _clean_text(value: str | None, max_len: int | None = None) -> str:
    if not value:
        return ""
    cleaned = value.replace("\x00", "").strip()
    if max_len is not None and len(cleaned) > max_len:
        return cleaned[:max_len]
    return cleaned


def _parse_addresses(msg: Message, header_name: str) -> list[str]:
    raw_values = msg.get_all(header_name, [])
    if not raw_values:
        return []
    seen: set[str] = set()
    addresses: list[str] = []
    for _, addr in getaddresses(raw_values):
        cleaned = _clean_text(addr, max_len=255).lower()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            addresses.append(cleaned)
    return addresses


def _parse_date(raw_date: str | None) -> datetime | None:
    if not raw_date:
        return None
    try:
        dt = parsedate_to_datetime(raw_date)
    except (TypeError, ValueError, IndexError):
        return None
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    # Guard against corrupt timestamps in archival emails (e.g. year 0001 / 2044).
    if dt.year < 1970 or dt.year > 2100:
        return None
    return dt.astimezone(timezone.utc)


def _guess_mime_type(filename: str) -> str:
    guessed, _ = mimetypes.guess_type(filename)
    return guessed or "application/octet-stream"


def _extract_body_and_attachments(msg: Message) -> tuple[str, list[ParsedAttachment]]:
    body_parts: list[str] = []
    attachments: list[ParsedAttachment] = []
    seen_filenames: set[str] = set()

    if msg.is_multipart():
        for part in msg.walk():
            if part.is_multipart():
                continue
            disposition = (part.get_content_disposition() or "").lower()
            filename = part.get_filename()
            content_type = (part.get_content_type() or "application/octet-stream").lower()

            if filename or disposition == "attachment":
                norm_name = _clean_text(
                    re.sub(r"\s+", " ", filename or "unnamed_attachment"),
                    max_len=500,
                )
                payload_bytes = part.get_payload(decode=True) or b""
                sha = hashlib.sha256(payload_bytes).hexdigest() if payload_bytes else None
                extracted_text: str | None = None
                extract_meta: dict = {"content_disposition": disposition or "attachment"}
                if payload_bytes:
                    text_out, resolved_mime, ext_info = extract_text_from_bytes(
                        filename=norm_name,
                        data=payload_bytes,
                        content_type=content_type,
                    )
                    content_type = resolved_mime
                    extract_meta.update(ext_info)
                    if text_out:
                        extracted_text = text_out
                attachments.append(
                    ParsedAttachment(
                        filename=norm_name,
                        content_type=content_type,
                        attachment_kind="mime_payload",
                        size_bytes=len(payload_bytes),
                        sha256=sha,
                        extracted_text=extracted_text,
                        metadata_json=extract_meta,
                    )
                )
                seen_filenames.add(norm_name.lower())
            elif content_type == "text/plain":
                payload = part.get_payload(decode=True)
                if isinstance(payload, bytes):
                    body_parts.append(payload.decode("utf-8", errors="replace"))
                elif isinstance(payload, str):
                    body_parts.append(payload)
    else:
        payload = msg.get_payload(decode=True)
        if isinstance(payload, bytes):
            body_parts.append(payload.decode("utf-8", errors="replace"))
        else:
            raw_payload = msg.get_payload()
            if isinstance(raw_payload, str):
                body_parts.append(raw_payload)

    body = _clean_text("\n".join(body_parts))

    # Extract stripped Enron/Exchange inline attachment references (e.g. << File: foo.doc >>).
    for match in INLINE_FILE_REF_RE.finditer(body):
        raw_name = match.group(1)
        norm_name = _clean_text(re.sub(r"\s+", " ", raw_name), max_len=500)
        if norm_name and norm_name.lower() not in seen_filenames:
            seen_filenames.add(norm_name.lower())
            attachments.append(
                ParsedAttachment(
                    filename=norm_name,
                    content_type=_guess_mime_type(norm_name),
                    attachment_kind="inline_reference",
                    metadata_json={"source_marker": "enron_inline_file_tag"},
                )
            )

    for match in BULLET_FILE_REF_RE.finditer(body):
        raw_name = match.group(1)
        norm_name = _clean_text(re.sub(r"\s+", " ", raw_name), max_len=500)
        if norm_name and norm_name.lower() not in seen_filenames:
            seen_filenames.add(norm_name.lower())
            attachments.append(
                ParsedAttachment(
                    filename=norm_name,
                    content_type=_guess_mime_type(norm_name),
                    attachment_kind="inline_reference",
                    metadata_json={"source_marker": "enron_notes_attachment_line"},
                )
            )

    return body, attachments


def parse_enron_row(source_file: str, raw_message: str) -> ParsedEmail:
    clean_file = _clean_text(source_file, max_len=512)
    parts = [p for p in clean_file.split("/") if p]
    mailbox = parts[0][:128] if parts else ""
    folder = "/".join(parts[1:-1])[:255] if len(parts) > 2 else (parts[1][:255] if len(parts) == 2 else "")

    msg = email.message_from_string(raw_message, policy=policy.compat32)
    message_id = _clean_text(msg.get("Message-ID"), max_len=512) or None
    sender_list = _parse_addresses(msg, "From")
    sender = sender_list[0] if sender_list else _clean_text(msg.get("From"), max_len=512)
    recipients_to = _parse_addresses(msg, "To")
    recipients_cc = _parse_addresses(msg, "Cc")
    recipients_bcc = _parse_addresses(msg, "Bcc")
    subject = re.sub(r"\s+", " ", _clean_text(msg.get("Subject"))).strip()
    sent_at = _parse_date(msg.get("Date"))
    body, attachments = _extract_body_and_attachments(msg)

    headers_metadata = {
        "raw_date": _clean_text(msg.get("Date"), max_len=128),
        "x_from": _clean_text(msg.get("X-From"), max_len=255),
        "x_to": _clean_text(msg.get("X-To"), max_len=500),
        "x_folder": _clean_text(msg.get("X-Folder"), max_len=255),
        "x_origin": _clean_text(msg.get("X-Origin"), max_len=128),
        "x_filename": _clean_text(msg.get("X-FileName"), max_len=255),
        "content_type": _clean_text(msg.get("Content-Type"), max_len=128),
    }

    return ParsedEmail(
        source_file=clean_file,
        message_id=message_id,
        mailbox=mailbox,
        folder=folder,
        sender=sender,
        recipients_to=recipients_to,
        recipients_cc=recipients_cc,
        recipients_bcc=recipients_bcc,
        subject=subject,
        body=body,
        sent_at=sent_at,
        headers_metadata=headers_metadata,
        attachments=attachments,
    )


async def _get_or_create_checkpoint(
    db: AsyncSession,
    pipeline_name: str,
    source_path: str,
    reset: bool = False,
) -> IngestionCheckpoint:
    checkpoint = await db.get(IngestionCheckpoint, pipeline_name)
    if checkpoint is None:
        checkpoint = IngestionCheckpoint(
            pipeline_name=pipeline_name,
            source_path=source_path,
            last_row_index=0,
            total_ingested=0,
            total_attachments=0,
            total_skipped=0,
            status="idle",
        )
        db.add(checkpoint)
        await db.commit()
        await db.refresh(checkpoint)
    elif reset:
        checkpoint.source_path = source_path
        checkpoint.last_row_index = 0
        checkpoint.total_ingested = 0
        checkpoint.total_attachments = 0
        checkpoint.total_skipped = 0
        checkpoint.status = "idle"
        checkpoint.last_error = None
        await db.commit()
        await db.refresh(checkpoint)
    return checkpoint


async def _flush_chunk(
    db: AsyncSession,
    parsed_chunk: list[ParsedEmail],
    *,
    collection_map: dict[str, uuid.UUID] | None = None,
    explicit_collection_ids: list[uuid.UUID] | None = None,
    auto_assign_collections: bool = True,
) -> tuple[int, int, int]:
    """Bulk-insert a chunk of emails + attachments + collection mappings idempotently. Returns (ingested, skipped, attachments)."""
    if not parsed_chunk:
        return 0, 0, 0

    email_rows: list[dict] = []
    attachments_by_file: dict[str, list[ParsedAttachment]] = {}
    parsed_by_file: dict[str, ParsedEmail] = {}

    for item in parsed_chunk:
        email_id = uuid.uuid4()
        parsed_by_file[item.source_file] = item
        email_rows.append(
            {
                "id": email_id,
                "source_system": "enron_csv",
                "source_file": item.source_file,
                "message_id": item.message_id,
                "mailbox": item.mailbox,
                "folder": item.folder,
                "sender": item.sender,
                "recipients_to": item.recipients_to,
                "recipients_cc": item.recipients_cc,
                "recipients_bcc": item.recipients_bcc,
                "subject": item.subject,
                "body": item.body,
                "sent_at": item.sent_at,
                "has_attachments": len(item.attachments) > 0,
                "attachment_count": len(item.attachments),
                "headers_metadata": item.headers_metadata,
                "vespa_synced": False,
            }
        )
        if item.attachments:
            attachments_by_file[item.source_file] = item.attachments

    stmt = (
        pg_insert(Email)
        .values(email_rows)
        .on_conflict_do_nothing(index_elements=["source_file"])
        .returning(Email.id, Email.source_file)
    )
    inserted_rows = (await db.execute(stmt)).all()
    inserted_map = {row.source_file: row.id for row in inserted_rows}

    attachment_rows: list[dict] = []
    collection_rows: list[dict] = []
    for source_file, email_id in inserted_map.items():
        for att in attachments_by_file.get(source_file, []):
            attachment_rows.append(
                {
                    "id": uuid.uuid4(),
                    "email_id": email_id,
                    "filename": att.filename,
                    "content_type": att.content_type,
                    "attachment_kind": att.attachment_kind,
                    "size_bytes": att.size_bytes,
                    "sha256": att.sha256,
                    "extracted_text": att.extracted_text,
                    "metadata_json": att.metadata_json,
                }
            )

        if explicit_collection_ids:
            for cid in explicit_collection_ids:
                collection_rows.append(
                    {"email_id": email_id, "collection_id": cid, "custom_metadata": {}}
                )
        elif auto_assign_collections and collection_map:
            parsed_item = parsed_by_file.get(source_file)
            if parsed_item is not None:
                for slug in deterministic_poc_email_collections(
                    parsed_item.mailbox, "enron_csv", parsed_item.folder
                ):
                    cid = collection_map.get(slug)
                    if cid:
                        collection_rows.append(
                            {"email_id": email_id, "collection_id": cid, "custom_metadata": {}}
                        )

    if attachment_rows:
        await db.execute(pg_insert(EmailAttachment).values(attachment_rows))
    if collection_rows:
        await db.execute(
            pg_insert(EmailCollection).values(collection_rows).on_conflict_do_nothing()
        )

    ingested = len(inserted_map)
    skipped = len(parsed_chunk) - ingested
    return ingested, skipped, len(attachment_rows)


async def ingest_enron_incremental(
    db: AsyncSession,
    csv_path: str | None = None,
    limit: int = 1500,
    chunk_size: int = 250,
    reset: bool = False,
    pipeline_name: str = "enron_csv",
    collection_slugs: list[str] | None = None,
    auto_assign_collections: bool = True,
) -> dict:
    """Incrementally stream up to `limit` rows from Enron emails.csv into PostgreSQL."""
    settings = get_settings()
    resolved_path = Path(csv_path or settings.enron_csv_path)
    if not resolved_path.exists():
        raise FileNotFoundError(f"Enron CSV not found at: {resolved_path}")

    started = time.perf_counter()

    # Resolve available collections once before streaming CSV rows
    col_rows = (await db.execute(select(Collection.slug, Collection.id))).all()
    collection_map: dict[str, uuid.UUID] = {r.slug: r.id for r in col_rows}
    explicit_collection_ids: list[uuid.UUID] | None = None
    if collection_slugs:
        explicit_collection_ids = []
        for raw_tok in collection_slugs:
            tok = raw_tok.strip()
            if not tok:
                continue
            if tok.lower() in collection_map:
                explicit_collection_ids.append(collection_map[tok.lower()])
            else:
                try:
                    uid = uuid.UUID(tok)
                    if uid in collection_map.values():
                        explicit_collection_ids.append(uid)
                except ValueError:
                    pass

    checkpoint = await _get_or_create_checkpoint(
        db=db,
        pipeline_name=pipeline_name,
        source_path=str(resolved_path),
        reset=reset,
    )
    checkpoint.status = "running"
    checkpoint.last_error = None
    await db.commit()

    start_row = checkpoint.last_row_index
    rows_read = 0
    ingested_total = 0
    skipped_total = 0
    attachments_total = 0
    eof_reached = False
    buffer: list[ParsedEmail] = []

    try:
        with resolved_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            reader = csv.DictReader(fh)
            sliced = itertools.islice(reader, start_row, start_row + limit)

            for raw_row in sliced:
                rows_read += 1
                source_file = raw_row.get("file") or f"row-{start_row + rows_read}"
                raw_message = raw_row.get("message") or ""
                buffer.append(parse_enron_row(source_file, raw_message))

                if len(buffer) >= chunk_size:
                    ing, skp, att = await _flush_chunk(
                        db,
                        buffer,
                        collection_map=collection_map,
                        explicit_collection_ids=explicit_collection_ids,
                        auto_assign_collections=auto_assign_collections,
                    )
                    ingested_total += ing
                    skipped_total += skp
                    attachments_total += att
                    checkpoint.last_row_index = start_row + rows_read
                    checkpoint.total_ingested += ing
                    checkpoint.total_skipped += skp
                    checkpoint.total_attachments += att
                    await db.commit()
                    buffer.clear()

            if buffer:
                ing, skp, att = await _flush_chunk(
                    db,
                    buffer,
                    collection_map=collection_map,
                    explicit_collection_ids=explicit_collection_ids,
                    auto_assign_collections=auto_assign_collections,
                )
                ingested_total += ing
                skipped_total += skp
                attachments_total += att
                checkpoint.last_row_index = start_row + rows_read
                checkpoint.total_ingested += ing
                checkpoint.total_skipped += skp
                checkpoint.total_attachments += att
                await db.commit()
                buffer.clear()

            if rows_read < limit:
                eof_reached = True

        checkpoint.status = "completed" if eof_reached else "idle"
        await db.commit()
        await db.refresh(checkpoint)
    except Exception as exc:
        await db.rollback()
        cp = (
            await db.execute(
                select(IngestionCheckpoint).where(
                    IngestionCheckpoint.pipeline_name == pipeline_name
                )
            )
        ).scalar_one_or_none()
        if cp is not None:
            cp.status = "failed"
            cp.last_error = str(exc)[:1000]
            await db.commit()
        raise

    duration_ms = round((time.perf_counter() - started) * 1000, 2)
    logger.info(
        "Enron incremental batch done: rows=%d..%d ingested=%d skipped=%d attachments=%d duration_ms=%.1f",
        start_row,
        start_row + rows_read,
        ingested_total,
        skipped_total,
        attachments_total,
        duration_ms,
    )
    return {
        "pipeline_name": pipeline_name,
        "source_path": str(resolved_path),
        "start_row": start_row,
        "end_row": start_row + rows_read,
        "rows_read": rows_read,
        "ingested_count": ingested_total,
        "skipped_count": skipped_total,
        "attachments_extracted": attachments_total,
        "eof_reached": eof_reached,
        "duration_ms": duration_ms,
        "checkpoint": checkpoint,
    }
