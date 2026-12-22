"""REST API routes for the switchable AI Task Management OS (mounted only when ENABLE_TASK_MANAGEMENT=true)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import SecurityContext, get_security_context
from app.db.session import get_db
from app.db.task_models import Task
from app.schemas.task import (
    LinkDocumentRequest,
    ProposalConfirmRequest,
    ProposalConfirmResponse,
    ProposalResponse,
    SubtaskCreateRequest,
    TaskAnalyticsResponse,
    TaskCapabilitiesResponse,
    TaskDetailResponse,
    TaskListResponse,
    TaskReplyRequest,
    TaskUpdateRequest,
)
from app.services import task_service

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


def _require_enabled() -> None:
    if not get_settings().enable_task_management:
        raise HTTPException(status_code=404, detail="Task Management OS module is disabled.")


@router.get("/capabilities", response_model=TaskCapabilitiesResponse)
async def get_task_capabilities(
    db: AsyncSession = Depends(get_db),
) -> TaskCapabilitiesResponse:
    """Lightweight feature-flag discovery endpoint so UI can safely show/hide Task OS switch."""
    enabled = bool(get_settings().enable_task_management)
    if not enabled:
        return TaskCapabilitiesResponse(enabled=False)
    total = int((await db.execute(select(func.count(Task.id)).where(Task.parent_task_id.is_(None)))).scalar_one() or 0)
    return TaskCapabilitiesResponse(
        enabled=True,
        total_tasks=total,
        departments=list(task_service.TASK_DEPARTMENTS),
        teams=list(task_service.TASK_TEAMS),
        statuses=list(task_service.TASK_STATUSES),
        priorities=list(task_service.TASK_PRIORITIES),
        roster=list(task_service.ENTERPRISE_ROSTER),
    )


@router.get("/analytics", response_model=TaskAnalyticsResponse)
async def get_tasks_analytics(
    date_window_days: int | None = Query(default=30, ge=1, le=365),
    department: str | None = Query(default=None),
    team: str | None = Query(default=None),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskAnalyticsResponse:
    _require_enabled()
    return await task_service.get_task_analytics(
        db,
        security,
        date_window_days=date_window_days,
        department=department,
        team=team,
    )


@router.get("/documents/linkable")
async def search_linkable_docs(
    q: str = Query(default=""),
    limit: int = Query(default=12, ge=1, le=30),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    _require_enabled()
    items = await task_service.search_linkable_documents(db, security, query=q, limit=limit)
    return {"items": items}


@router.get("", response_model=TaskListResponse)
async def list_tasks_endpoint(
    status: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    department: str | None = Query(default=None),
    team: str | None = Query(default=None),
    assignee: str | None = Query(default=None),
    mine_only: bool = Query(default=False),
    overdue_only: bool = Query(default=False),
    aging_bucket: str | None = Query(default=None),
    search: str | None = Query(default=None),
    date_window_days: int | None = Query(default=None, ge=1, le=365),
    limit: int = Query(default=50, ge=1, le=100),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskListResponse:
    _require_enabled()
    return await task_service.list_tasks(
        db,
        security,
        status_filter=status,
        priority=priority,
        department=department,
        team=team,
        assignee=assignee,
        mine_only=mine_only,
        overdue_only=overdue_only,
        aging_bucket=aging_bucket,
        search=search,
        date_window_days=date_window_days,
        limit=limit,
    )


@router.get("/{task_ref}", response_model=TaskDetailResponse)
async def get_task_detail_endpoint(
    task_ref: str,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskDetailResponse:
    _require_enabled()
    return await task_service.get_task_detail(db, task_ref, security)


@router.patch("/{task_ref}", response_model=TaskDetailResponse)
async def update_task_endpoint(
    task_ref: str,
    payload: TaskUpdateRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskDetailResponse:
    _require_enabled()
    return await task_service.update_task(db, task_ref, payload, security)


@router.post("/{task_ref}/subtasks", response_model=TaskDetailResponse)
async def create_subtask_endpoint(
    task_ref: str,
    payload: SubtaskCreateRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskDetailResponse:
    _require_enabled()
    return await task_service.create_subtask(db, task_ref, payload, security)


@router.post("/{task_ref}/link-document", response_model=TaskDetailResponse)
async def link_document_endpoint(
    task_ref: str,
    payload: LinkDocumentRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskDetailResponse:
    _require_enabled()
    return await task_service.link_document_to_task(db, task_ref, payload, security)


@router.post("/{task_ref}/reply", response_model=TaskDetailResponse)
async def send_task_reply_endpoint(
    task_ref: str,
    payload: TaskReplyRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> TaskDetailResponse:
    _require_enabled()
    return await task_service.send_task_reply(db, task_ref, payload, security)


@router.post("/proposals/{proposal_id}/confirm", response_model=ProposalConfirmResponse)
async def confirm_proposal_endpoint(
    proposal_id: str,
    payload: ProposalConfirmRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> ProposalConfirmResponse:
    _require_enabled()
    return await task_service.confirm_proposal(db, proposal_id, security, overrides=payload.overrides)


@router.post("/proposals/{proposal_id}/reject", response_model=ProposalResponse)
async def reject_proposal_endpoint(
    proposal_id: str,
    _: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> ProposalResponse:
    _require_enabled()
    return await task_service.reject_proposal(db, proposal_id)
