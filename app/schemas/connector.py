from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

ConnectorSource = Literal["onedrive", "outlook", "exchange", "laserfiche"]


class ConnectorStatusItem(BaseModel):
    source_system: str
    display_name: str
    record_type: Literal["email", "document"]
    configured: bool
    required_env_vars: list[str]
    postgres_count: int
    vespa_synced_count: int
    supports_file_upload: bool = True
    supports_json_ingest: bool = True
    description: str


class ConnectorListResponse(BaseModel):
    connectors: list[ConnectorStatusItem]


class ConnectorDocumentInput(BaseModel):
    external_id: str | None = None
    title: str = Field(..., min_length=1, max_length=255)
    content: str = Field(..., min_length=1)
    doc_metadata: dict[str, Any] = Field(default_factory=dict)


class ConnectorAttachmentInput(BaseModel):
    filename: str = Field(..., min_length=1, max_length=512)
    content_type: str = "application/octet-stream"
    extracted_text: str | None = None
    size_bytes: int | None = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)


class ConnectorEmailInput(BaseModel):
    external_id: str = Field(..., min_length=1, max_length=512)
    message_id: str | None = None
    mailbox: str = ""
    folder: str = "inbox"
    sender: str = ""
    recipients_to: list[str] = Field(default_factory=list)
    recipients_cc: list[str] = Field(default_factory=list)
    recipients_bcc: list[str] = Field(default_factory=list)
    subject: str = ""
    body: str = ""
    sent_at: datetime | None = None
    headers_metadata: dict[str, Any] = Field(default_factory=dict)
    attachments: list[ConnectorAttachmentInput] = Field(default_factory=list)


class ConnectorIngestRequest(BaseModel):
    documents: list[ConnectorDocumentInput] = Field(default_factory=list)
    emails: list[ConnectorEmailInput] = Field(default_factory=list)
    collection_ids: list[str] = Field(
        default_factory=list,
        description="Optional Collection UUIDs or slugs to assign ingested documents/emails to.",
    )
    custom_metadata: dict[str, Any] = Field(
        default_factory=dict,
        description="Optional dynamic collection-level metadata attached to ingested records.",
    )
    chunk_long_documents: bool = False
    chunk_size: int = Field(default=1200, ge=200, le=8000)
    chunk_overlap: int = Field(default=200, ge=0, le=2000)
    sync_to_vespa: bool = True


class ConnectorIngestResponse(BaseModel):
    source_system: str
    ingested_documents: int = 0
    ingested_emails: int = 0
    ingested_attachments: int = 0
    skipped_duplicates: int = 0
    vespa_synced: int = 0
    vespa_failed: int = 0
    created_ids: list[UUID] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


class ConnectorUploadResponse(BaseModel):
    source_system: str
    filename: str
    content_type: str
    size_bytes: int
    sha256: str
    record_type: Literal["email", "document"]
    chunks_created: int
    extracted_char_count: int
    extraction_metadata: dict[str, Any] = Field(default_factory=dict)
    created_ids: list[UUID] = Field(default_factory=list)
    vespa_synced: int = 0
