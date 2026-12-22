"""Isolated additive SQLAlchemy models for the switchable AI Task Management OS.

Zero alterations to existing RAG tables (`emails`, `documents`, `security_groups`,
`collections`, `mock_users`) so `main` and live demos remain 100% untouched.
"""

from __future__ import annotations

from datetime import datetime
import uuid

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class TaskEmail(Base):
    """Isolated realistic enterprise email thread powering AI Task Management workflows."""

    __tablename__ = "task_emails"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    thread_key: Mapped[str] = mapped_column(
        String(128),
        nullable=False,
        unique=True,
        index=True,
    )
    external_message_id: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
        unique=True,
        index=True,
    )
    client_org: Mapped[str] = mapped_column(
        String(160),
        nullable=False,
        default="XecTec Internal",
        index=True,
    )
    sender_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    sender_email: Mapped[str] = mapped_column(String(255), nullable=False, default="", index=True)
    recipients_to: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    recipients_cc: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    subject: Mapped[str] = mapped_column(Text, nullable=False, default="")
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    thread_messages: Mapped[list[dict]] = mapped_column(JSONB, nullable=False, default=list)
    attachments: Mapped[list[dict]] = mapped_column(JSONB, nullable=False, default=list)
    department: Mapped[str] = mapped_column(String(64), nullable=False, default="Accounting", index=True)
    security_group_slugs: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    tasks: Mapped[list["Task"]] = relationship(
        back_populates="task_email",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class Task(Base):
    """Enterprise task record linked to an incoming email thread (with optional sub-task hierarchy)."""

    __tablename__ = "tasks"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    task_key: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        unique=True,
        index=True,
    )
    task_email_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("task_emails.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    parent_task_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tasks.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ai_handoff_summary: Mapped[str | None] = mapped_column(Text, nullable=True)

    department: Mapped[str] = mapped_column(String(64), nullable=False, default="Accounting", index=True)
    team: Mapped[str] = mapped_column(String(64), nullable=False, default="Support Team", index=True)

    owner_username: Mapped[str] = mapped_column(String(64), nullable=False, default="gokul", index=True)
    owner_name: Mapped[str] = mapped_column(String(128), nullable=False, default="Gokul Nair")
    owner_email: Mapped[str] = mapped_column(String(255), nullable=False, default="gokul.nair@xectec.io")

    assignee_username: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    assignee_name: Mapped[str | None] = mapped_column(String(128), nullable=True)

    # Canonical enum values: unassigned | open | in_progress | waiting_confirmation | completed
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="unassigned", index=True)
    # Canonical priority values: low | medium | high | critical
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default="medium", index=True)

    security_group_slugs: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    tags: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)

    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    stage_entered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    task_email: Mapped["TaskEmail | None"] = relationship(
        back_populates="tasks",
        lazy="selectin",
    )
    subtasks: Mapped[list["Task"]] = relationship(
        "Task",
        cascade="all, delete-orphan",
        lazy="selectin",
        foreign_keys=[parent_task_id],
    )
    activities: Mapped[list["TaskActivity"]] = relationship(
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="TaskActivity.created_at.desc()",
        lazy="selectin",
    )
    linked_documents: Mapped[list["TaskLinkedDocument"]] = relationship(
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="TaskLinkedDocument.created_at.desc()",
        lazy="selectin",
    )


class TaskActivity(Base):
    """Immutable structured audit trail for task handoffs, edits, replies, and escalations."""

    __tablename__ = "task_activity"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tasks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    action_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    actor_username: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_name: Mapped[str] = mapped_column(String(128), nullable=False)
    from_state: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    to_state: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    dwell_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ai_assisted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )

    task: Mapped["Task"] = relationship(back_populates="activities")


class TaskLinkedDocument(Base):
    """Links enterprise documents (OneDrive / Laserfiche / Document Pack) to a Task."""

    __tablename__ = "task_linked_documents"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tasks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    document_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    document_title: Mapped[str] = mapped_column(String(255), nullable=False)
    document_source: Mapped[str] = mapped_column(String(64), nullable=False, default="laserfiche")
    link_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    linked_by: Mapped[str] = mapped_column(String(128), nullable=False, default="System")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    task: Mapped["Task"] = relationship(back_populates="linked_documents")


class TaskActionProposal(Base):
    """Persisted Human-in-the-Loop AI action proposal awaiting explicit user approval."""

    __tablename__ = "task_action_proposals"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # update | handoff | bulk_triage | create_subtasks | link_document | reply | escalate
    proposal_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    # pending | approved | rejected
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending", index=True)
    requested_by: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    executed_result: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        index=True,
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
