"""Pydantic DTOs for Security Groups, Collections, Mock Users (POC), and ACL Sync."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CollectionBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    description: str = ""
    email_count: int = 0
    doc_count: int = 0


class CollectionCreate(BaseModel):
    slug: str = Field(..., min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]{1,63}$")
    name: str = Field(..., min_length=1, max_length=128)
    description: str = ""
    metadata_schema: dict[str, Any] = Field(default_factory=dict)
    security_group_ids: list[str] = Field(
        default_factory=list,
        description="Optional SG UUIDs or slugs to link immediately.",
    )


class CollectionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    description: str
    metadata_schema: dict[str, Any] = Field(default_factory=dict)
    security_group_slugs: list[str] = Field(default_factory=list)
    email_count: int = 0
    doc_count: int = 0
    created_at: datetime
    updated_at: datetime


class SecurityGroupCreate(BaseModel):
    slug: str = Field(..., min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]{1,63}$")
    name: str = Field(..., min_length=1, max_length=128)
    external_id: str | None = Field(default=None, max_length=255)
    description: str = ""
    collection_ids: list[str] = Field(
        default_factory=list,
        description="Optional Collection UUIDs or slugs to link immediately.",
    )


class SecurityGroupRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    external_id: str | None = None
    description: str = ""
    collections: list[CollectionBrief] = Field(default_factory=list)
    email_count: int = 0
    doc_count: int = 0
    created_at: datetime
    updated_at: datetime


class SecurityGroupCollectionsUpdate(BaseModel):
    collection_ids: list[str] = Field(
        default_factory=list,
        description="Complete replacement list of Collection UUIDs or slugs assigned to this SG.",
    )
    sync_vespa_acls: bool = Field(
        default=True,
        description="Push fast Vespa Partial Updates (no re-embedding) for added/removed collections.",
    )


class CollectionAssignRequest(BaseModel):
    email_ids: list[UUID] = Field(default_factory=list)
    document_ids: list[UUID] = Field(default_factory=list)
    custom_metadata: dict[str, Any] = Field(default_factory=dict)
    sync_vespa_acls: bool = Field(
        default=True,
        description="Push fast Vespa Partial Updates for already-synced records.",
    )


class CollectionAssignResponse(BaseModel):
    collection_id: UUID
    collection_slug: str
    emails_assigned: int
    documents_assigned: int
    vespa_partial_update: dict[str, Any] | None = None


class MockUserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    display_name: str
    email: str
    role_label: str
    is_admin: bool
    security_group_slugs: list[str] = Field(default_factory=list)
    security_group_names: list[str] = Field(default_factory=list)


class SecurityMeResponse(BaseModel):
    auth_mode: str
    user_id: UUID
    username: str
    display_name: str
    email: str
    role_label: str
    is_admin: bool
    authorized_security_groups: list[SecurityGroupRead]
    total_accessible_emails: int
    total_accessible_documents: int
