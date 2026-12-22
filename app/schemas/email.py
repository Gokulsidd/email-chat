from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class EmailAttachmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    filename: str
    content_type: str
    attachment_kind: str
    size_bytes: int | None = None
    sha256: str | None = None
    extracted_text: str | None = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)


class EmailSummaryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    source_system: str
    source_file: str
    message_id: str | None = None
    mailbox: str
    folder: str
    sender: str
    recipients_to: list[str]
    subject: str
    sent_at: datetime | None = None
    has_attachments: bool
    attachment_count: int
    vespa_synced: bool
    vespa_synced_at: datetime | None = None


class EmailDetailRead(EmailSummaryRead):
    recipients_cc: list[str]
    recipients_bcc: list[str]
    body: str
    headers_metadata: dict[str, Any]
    attachments: list[EmailAttachmentRead] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class EmailListResponse(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[EmailSummaryRead]


class IngestionCheckpointRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    pipeline_name: str
    source_path: str
    last_row_index: int
    total_ingested: int
    total_attachments: int
    total_skipped: int
    status: str
    last_error: str | None = None
    updated_at: datetime | None = None


class EnronIngestResponse(BaseModel):
    pipeline_name: str
    source_path: str
    start_row: int
    end_row: int
    rows_read: int
    ingested_count: int
    skipped_count: int
    attachments_extracted: int
    eof_reached: bool
    duration_ms: float
    checkpoint: IngestionCheckpointRead
    vespa_sync: dict[str, Any] | None = None


class TopSenderStat(BaseModel):
    sender: str
    count: int


class EmailStatsResponse(BaseModel):
    total_emails: int
    vespa_synced: int
    vespa_unsynced: int
    emails_with_attachments: int
    total_attachments: int
    earliest_sent_at: datetime | None = None
    latest_sent_at: datetime | None = None
    top_senders: list[TopSenderStat] = Field(default_factory=list)
    checkpoint: IngestionCheckpointRead | None = None


class VespaEmailSyncResponse(BaseModel):
    requested_limit: int
    synced_count: int
    failed_count: int
    remaining_unsynced: int
    duration_ms: float
    errors: list[str] = Field(default_factory=list)


class VespaEmailSearchHit(BaseModel):
    id: str
    message_id: str | None = None
    relevance: float
    source_system: str
    source_file: str
    mailbox: str
    folder: str
    sender: str
    recipients: list[str] = Field(default_factory=list)
    subject: str
    body_preview: str
    has_attachments: bool
    attachment_names: list[str] = Field(default_factory=list)
    security_group_ids: list[str] = Field(default_factory=list)
    collection_ids: list[str] = Field(default_factory=list)
    duplicate_folders: list[str] = Field(default_factory=list)
    sent_at: int | None = None


class VespaEmailSearchResponse(BaseModel):
    query: str
    ranking: str
    vector_source: str = "none"
    embedding_latency_ms: float | None = None
    deduplicated: bool = True
    total_hits: int
    latency_ms: float
    hits: list[VespaEmailSearchHit]
