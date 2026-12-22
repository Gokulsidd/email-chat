"""Pydantic v2 contracts for the switchable AI Task Management OS."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

TaskStatus = Literal["unassigned", "open", "in_progress", "waiting_confirmation", "completed"]
TaskPriority = Literal["low", "medium", "high", "critical"]
SlaStatus = Literal["on_track", "at_risk", "breached", "completed"]
ProposalType = Literal[
    "update",
    "handoff",
    "bulk_triage",
    "create_subtasks",
    "link_document",
    "reply",
    "escalate",
]
ProposalStatus = Literal["pending", "approved", "rejected"]


class TaskCapabilitiesResponse(BaseModel):
    enabled: bool
    total_tasks: int = 0
    departments: list[str] = Field(default_factory=list)
    teams: list[str] = Field(default_factory=list)
    statuses: list[str] = Field(default_factory=list)
    priorities: list[str] = Field(default_factory=list)
    roster: list[dict[str, str]] = Field(default_factory=list)


class TaskEmailMessage(BaseModel):
    id: str
    sender_name: str
    sender_email: str
    to: list[str] = Field(default_factory=list)
    cc: list[str] = Field(default_factory=list)
    sent_at: str
    body: str
    direction: Literal["inbound", "outbound"] = "inbound"


class TaskEmailAttachment(BaseModel):
    filename: str
    content_type: str
    size_bytes: int = 0
    summary: str = ""


class TaskEmailDetail(BaseModel):
    id: str
    thread_key: str
    external_message_id: str
    client_org: str
    sender_name: str
    sender_email: str
    recipients_to: list[str] = Field(default_factory=list)
    recipients_cc: list[str] = Field(default_factory=list)
    subject: str
    body: str
    thread_messages: list[TaskEmailMessage] = Field(default_factory=list)
    attachments: list[TaskEmailAttachment] = Field(default_factory=list)
    received_at: datetime


class TaskActivityItem(BaseModel):
    id: str
    action_type: str
    actor_username: str
    actor_name: str
    from_state: dict[str, Any] = Field(default_factory=dict)
    to_state: dict[str, Any] = Field(default_factory=dict)
    note: str = ""
    dwell_minutes: int | None = None
    ai_assisted: bool = False
    created_at: datetime


class TaskLinkedDocItem(BaseModel):
    id: str
    document_id: str
    document_title: str
    document_source: str
    link_reason: str = ""
    linked_by: str
    created_at: datetime


class TaskSummaryItem(BaseModel):
    id: str
    task_key: str
    parent_task_id: str | None = None
    title: str
    description: str = ""
    ai_handoff_summary: str | None = None
    department: str
    team: str
    owner_username: str
    owner_name: str
    owner_email: str
    assignee_username: str | None = None
    assignee_name: str | None = None
    status: TaskStatus
    priority: TaskPriority
    sla_status: SlaStatus
    is_overdue: bool = False
    overdue_days: int = 0
    aging_bucket: str | None = None
    dwell_hours: float = 0.0
    tags: list[str] = Field(default_factory=list)
    client_org: str = ""
    sender_name: str = ""
    sender_email: str = ""
    email_subject: str = ""
    email_preview: str = ""
    attachment_count: int = 0
    subtask_count: int = 0
    subtask_completed_count: int = 0
    linked_doc_count: int = 0
    activity_count: int = 0
    due_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    semantic_score: float | None = None


class TaskDetailResponse(TaskSummaryItem):
    task_email: TaskEmailDetail | None = None
    subtasks: list[TaskSummaryItem] = Field(default_factory=list)
    activities: list[TaskActivityItem] = Field(default_factory=list)
    linked_documents: list[TaskLinkedDocItem] = Field(default_factory=list)


class TaskListResponse(BaseModel):
    total: int
    items: list[TaskSummaryItem]


class TaskUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    department: str | None = None
    team: str | None = None
    assignee_username: str | None = None
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    due_at: datetime | None = None
    comment: str | None = None
    ai_handoff_summary: str | None = None
    ai_assisted: bool = False


class SubtaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=300)
    description: str = ""
    team: str = "Support Team"
    department: str | None = None
    assignee_username: str | None = None
    priority: TaskPriority = "medium"
    due_at: datetime | None = None


class LinkDocumentRequest(BaseModel):
    document_id: str
    document_title: str | None = None
    document_source: str | None = None
    link_reason: str = ""


class TaskReplyRequest(BaseModel):
    to: list[str] = Field(default_factory=list)
    cc: list[str] = Field(default_factory=list)
    subject: str | None = None
    body: str = Field(..., min_length=2, max_length=12000)
    linked_doc_titles: list[str] = Field(default_factory=list)
    next_status: TaskStatus | None = None
    ai_assisted: bool = False


class AnalyticsKpis(BaseModel):
    total_tasks: int
    my_open_tasks: int
    all_open_tasks: int
    unassigned_tasks: int
    waiting_confirmation_tasks: int
    completed_tasks: int
    overdue_tasks: int
    sla_breached_tasks: int


class NamedCount(BaseModel):
    name: str
    value: int
    percentage: float = 0.0
    key: str | None = None


class OpenClosedPoint(BaseModel):
    date: str
    open: int
    completed: int


class DepartmentBreakdownPoint(BaseModel):
    department: str
    unassigned: int = 0
    open: int = 0
    in_progress: int = 0
    waiting_confirmation: int = 0
    completed: int = 0
    total: int = 0


class TaskAnalyticsResponse(BaseModel):
    active_user: str
    active_user_name: str
    date_window_days: int | None = None
    kpis: AnalyticsKpis
    by_status: list[NamedCount]
    by_team: list[NamedCount]
    overdue_by_age: list[NamedCount]
    open_vs_closed: list[OpenClosedPoint]
    by_department: list[DepartmentBreakdownPoint]
    by_priority: list[NamedCount]
    ai_insights: list[str] = Field(default_factory=list)


class ProposalResponse(BaseModel):
    id: str
    proposal_type: ProposalType
    status: ProposalStatus
    requested_by: str
    summary: str
    payload: dict[str, Any]
    executed_result: dict[str, Any] | None = None
    created_at: datetime
    resolved_at: datetime | None = None


class ProposalConfirmRequest(BaseModel):
    overrides: dict[str, Any] = Field(default_factory=dict)


class ProposalConfirmResponse(BaseModel):
    proposal: ProposalResponse
    affected_tasks: list[TaskSummaryItem] = Field(default_factory=list)
    message: str
