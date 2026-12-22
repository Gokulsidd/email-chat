from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class DocumentCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    content: str = Field(..., min_length=1)
    source: str = Field(default="manual", min_length=1, max_length=100)
    doc_metadata: dict[str, Any] = Field(default_factory=dict)


class DocumentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    content: str | None = Field(default=None, min_length=1)
    source: str | None = Field(default=None, min_length=1, max_length=100)
    doc_metadata: dict[str, Any] | None = None


class DocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    content: str
    source: str
    doc_metadata: dict[str, Any]
    vespa_synced: bool
    created_at: datetime
    updated_at: datetime


class DocumentListResponse(BaseModel):
    total: int
    limit: int
    offset: int
    items: list[DocumentRead]


class HealthResponse(BaseModel):
    status: str
    app_name: str
    environment: str
    vespa_url_configured: str


class DbHealthResponse(BaseModel):
    status: str
    database: str
    postgres_version: str
    latency_ms: float


class VespaHealthResponse(BaseModel):
    status: str
    config_server_status: str
    query_container_status: str
    vespa_url: str
    vespa_config_url: str
    latency_ms: float


class VespaSyncResponse(BaseModel):
    synced_count: int
    failed_count: int
    synced_ids: list[UUID]
    errors: list[str] = Field(default_factory=list)


class VespaSearchHit(BaseModel):
    id: str
    relevance: float
    title: str
    content: str
    source: str
    doc_metadata: dict[str, Any]
    security_group_ids: list[str] = Field(default_factory=list)
    collection_ids: list[str] = Field(default_factory=list)
    created_at: int | None = None
    updated_at: int | None = None


class VespaSearchResponse(BaseModel):
    query: str
    ranking: str
    vector_source: str = "none"
    embedding_latency_ms: float | None = None
    total_hits: int
    latency_ms: float
    hits: list[VespaSearchHit]


class VespaIndexInfoResponse(BaseModel):
    status: str
    vespa_email_count: int
    vespa_doc_count: int
    embedding_model: str
    vector_dimensions: int
    vector_cell_type: str
    distance_metric: str
    vector_paged: bool
    paged_attributes: list[str]
    rank_profiles: list[str]
