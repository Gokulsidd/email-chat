"""Business logic, ACL enforcement, SLA engine, analytics, hybrid search & HITL workflows for AI Task OS."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import logging
import math
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import func, inspect as sa_inspect, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import SecurityContext
from app.db.models import Document, DocumentCollection
from app.db.task_models import (
    Task,
    TaskActionProposal,
    TaskActivity,
    TaskEmail,
    TaskLinkedDocument,
)
from app.schemas.task import (
    AnalyticsKpis,
    DepartmentBreakdownPoint,
    LinkDocumentRequest,
    NamedCount,
    OpenClosedPoint,
    ProposalConfirmResponse,
    ProposalResponse,
    SubtaskCreateRequest,
    TaskActivityItem,
    TaskAnalyticsResponse,
    TaskDetailResponse,
    TaskEmailAttachment,
    TaskEmailDetail,
    TaskEmailMessage,
    TaskLinkedDocItem,
    TaskListResponse,
    TaskReplyRequest,
    TaskSummaryItem,
    TaskUpdateRequest,
)
from app.services.embeddings import embedding_service

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Canonical Enterprise Taxonomy (eliminates legacy typo drift)
# ---------------------------------------------------------------------------

TASK_STATUSES: tuple[str, ...] = (
    "unassigned",
    "open",
    "in_progress",
    "waiting_confirmation",
    "completed",
)

STATUS_LABELS: dict[str, str] = {
    "unassigned": "Unassigned",
    "open": "Open",
    "in_progress": "In Progress",
    "waiting_confirmation": "Waiting For Confirmation",
    "completed": "Completed",
}

TASK_PRIORITIES: tuple[str, ...] = ("critical", "high", "medium", "low")

PRIORITY_LABELS: dict[str, str] = {
    "critical": "Critical",
    "high": "High",
    "medium": "Medium",
    "low": "Low",
}

TASK_DEPARTMENTS: tuple[str, ...] = (
    "Accounting",
    "Payment Teams",
    "IssuesPC",
    "Issues_CR",
)

TASK_TEAMS: tuple[str, ...] = (
    "UI Dev Team",
    "API Developers",
    "QA Testing Team",
    "DevOps",
    "Support Team",
    "Finance Team",
    "Accounts Team",
)

DEPARTMENT_SECURITY_GROUPS: dict[str, list[str]] = {
    "Accounting": ["sg-finance", "sg-legal", "sg-executive"],
    "Payment Teams": ["sg-finance", "sg-operations", "sg-executive"],
    "IssuesPC": ["sg-engineering", "sg-operations", "sg-executive"],
    "Issues_CR": ["sg-engineering", "sg-operations", "sg-executive"],
}

SLA_HOURS_BY_PRIORITY: dict[str, int] = {
    "critical": 4,
    "high": 24,
    "medium": 72,
    "low": 120,
}

# Enterprise operational roster (includes the 4 MockUser personas + real team operators)
ENTERPRISE_ROSTER: tuple[dict[str, str], ...] = (
    {
        "username": "gokul",
        "name": "Gokul Nair",
        "email": "gokul.nair@xectec.io",
        "team": "UI Dev Team",
        "department": "Issues_CR",
        "role": "Platform Admin & Lead",
    },
    {
        "username": "priya",
        "name": "Priya Menon",
        "email": "priya.menon@xectec.io",
        "team": "Finance Team",
        "department": "Accounting",
        "role": "Finance & Legal Lead",
    },
    {
        "username": "arjun",
        "name": "Arjun Rao",
        "email": "arjun.rao@xectec.io",
        "team": "API Developers",
        "department": "IssuesPC",
        "role": "Staff Engineer",
    },
    {
        "username": "meera",
        "name": "Meera Krishnan",
        "email": "meera.krishnan@xectec.io",
        "team": "Support Team",
        "department": "Payment Teams",
        "role": "VP Operations",
    },
    {
        "username": "kavitha",
        "name": "Kavitha Rathnavel",
        "email": "kavitha@xectec.in",
        "team": "Accounts Team",
        "department": "Accounting",
        "role": "Senior Accounts Manager",
    },
    {
        "username": "parthipan",
        "name": "Parthipan Subramani",
        "email": "parthipan@xectec.in",
        "team": "QA Testing Team",
        "department": "IssuesPC",
        "role": "QA Lead",
    },
    {
        "username": "muthu",
        "name": "Muthu Krishnan",
        "email": "muthu@xectec.in",
        "team": "UI Dev Team",
        "department": "Issues_CR",
        "role": "Senior UI Engineer",
    },
    {
        "username": "karthik",
        "name": "Karthik Subramanian",
        "email": "karthik@xectec.in",
        "team": "DevOps",
        "department": "IssuesPC",
        "role": "DevOps & SRE Lead",
    },
    {
        "username": "ananya",
        "name": "Ananya Iyer",
        "email": "ananya@xectec.in",
        "team": "Finance Team",
        "department": "Payment Teams",
        "role": "Treasury & Wire Specialist",
    },
)

ROSTER_BY_USERNAME: dict[str, dict[str, str]] = {r["username"]: r for r in ENTERPRISE_ROSTER}


def resolve_person(token: str | None) -> dict[str, str] | None:
    """Resolve a username, display name, first name, or email against the operational roster."""
    if not token:
        return None
    clean = token.strip().lower().lstrip("@")
    if not clean:
        return None
    if clean in ROSTER_BY_USERNAME:
        return ROSTER_BY_USERNAME[clean]
    for person in ENTERPRISE_ROSTER:
        if (
            person["email"].lower() == clean
            or person["name"].lower() == clean
            or person["name"].lower().startswith(clean)
            or clean in person["name"].lower()
        ):
            return person
    return None


def _is_task_authorized(task: Task, security: SecurityContext) -> bool:
    if not security.effective_sg_slugs:
        return False
    allowed = set(security.effective_sg_slugs)
    task_sgs = set(task.security_group_slugs or [])
    if not task_sgs:
        task_sgs = set(DEPARTMENT_SECURITY_GROUPS.get(task.department, ["sg-executive"]))
    return bool(allowed & task_sgs)


def _compute_sla(task: Task, now: datetime) -> tuple[str, bool, int, str | None, float]:
    """Return (sla_status, is_overdue, overdue_days, aging_bucket, dwell_hours)."""
    stage_dt = task.stage_entered_at or task.created_at or now
    if stage_dt.tzinfo is None:
        stage_dt = stage_dt.replace(tzinfo=timezone.utc)
    dwell_hours = round(max(0.0, (now - stage_dt).total_seconds() / 3600.0), 1)

    if task.status == "completed":
        return "completed", False, 0, None, dwell_hours

    due = task.due_at
    if due is None:
        sla_h = SLA_HOURS_BY_PRIORITY.get(task.priority, 72)
        created = task.created_at or now
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        due = created + timedelta(hours=sla_h)
    elif due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)

    delta_seconds = (now - due).total_seconds()
    if delta_seconds > 0:
        overdue_days = max(1, int(math.ceil(delta_seconds / 86400.0)))
        if overdue_days <= 3:
            bucket = "1-3 Days"
        elif overdue_days <= 10:
            bucket = "4-10 Days"
        elif overdue_days <= 35:
            bucket = "2-5 Weeks"
        else:
            bucket = "5+ Weeks"
        return "breached", True, overdue_days, bucket, dwell_hours

    # Check if >75% of SLA window has elapsed (at_risk)
    created = task.created_at or now
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    total_window = max(3600.0, (due - created).total_seconds())
    elapsed = max(0.0, (now - created).total_seconds())
    if elapsed / total_window >= 0.75:
        return "at_risk", False, 0, None, dwell_hours

    return "on_track", False, 0, None, dwell_hours


def _safe_rel_list(obj: Any, attr: str) -> list[Any]:
    """Read an ORM collection relationship without ever triggering an async lazy-load."""
    if attr in sa_inspect(obj).unloaded:
        return []
    return list(getattr(obj, attr) or [])


def _safe_rel_obj(obj: Any, attr: str) -> Any:
    """Read an ORM scalar relationship without ever triggering an async lazy-load."""
    if attr in sa_inspect(obj).unloaded:
        return None
    return getattr(obj, attr)


def _to_summary(task: Task, now: datetime, semantic_score: float | None = None) -> TaskSummaryItem:
    sla_status, is_overdue, overdue_days, aging_bucket, dwell_hours = _compute_sla(task, now)
    em = _safe_rel_obj(task, "task_email")
    subtasks = _safe_rel_list(task, "subtasks")
    linked_docs = _safe_rel_list(task, "linked_documents")
    activities = _safe_rel_list(task, "activities")
    sub_done = sum(1 for st in subtasks if st.status == "completed")
    preview = ((em.body if em else task.description) or "").strip().replace("\r\n", "\n")
    preview = " ".join(preview.split())[:180]
    return TaskSummaryItem(
        id=str(task.id),
        task_key=task.task_key,
        parent_task_id=str(task.parent_task_id) if task.parent_task_id else None,
        title=task.title,
        description=task.description or "",
        ai_handoff_summary=task.ai_handoff_summary,
        department=task.department,
        team=task.team,
        owner_username=task.owner_username,
        owner_name=task.owner_name,
        owner_email=task.owner_email,
        assignee_username=task.assignee_username,
        assignee_name=task.assignee_name,
        status=task.status,  # type: ignore[arg-type]
        priority=task.priority,  # type: ignore[arg-type]
        sla_status=sla_status,  # type: ignore[arg-type]
        is_overdue=is_overdue,
        overdue_days=overdue_days,
        aging_bucket=aging_bucket,
        dwell_hours=dwell_hours,
        tags=list(task.tags or []),
        client_org=em.client_org if em else "Internal",
        sender_name=em.sender_name if em else task.owner_name,
        sender_email=em.sender_email if em else task.owner_email,
        email_subject=em.subject if em else task.title,
        email_preview=preview,
        attachment_count=len(em.attachments or []) if em else 0,
        subtask_count=len(subtasks),
        subtask_completed_count=sub_done,
        linked_doc_count=len(linked_docs),
        activity_count=len(activities),
        due_at=task.due_at,
        created_at=task.created_at,
        updated_at=task.updated_at,
        semantic_score=round(semantic_score, 4) if semantic_score is not None else None,
    )


def _to_detail(task: Task, now: datetime) -> TaskDetailResponse:
    base = _to_summary(task, now)
    em_detail: TaskEmailDetail | None = None
    em = _safe_rel_obj(task, "task_email")
    if em is not None:
        em_detail = TaskEmailDetail(
            id=str(em.id),
            thread_key=em.thread_key,
            external_message_id=em.external_message_id,
            client_org=em.client_org,
            sender_name=em.sender_name,
            sender_email=em.sender_email,
            recipients_to=list(em.recipients_to or []),
            recipients_cc=list(em.recipients_cc or []),
            subject=em.subject,
            body=em.body,
            thread_messages=[
                TaskEmailMessage(**m) for m in (em.thread_messages or []) if isinstance(m, dict)
            ],
            attachments=[
                TaskEmailAttachment(**a) for a in (em.attachments or []) if isinstance(a, dict)
            ],
            received_at=em.received_at,
        )

    subtasks = [_to_summary(st, now) for st in sorted(_safe_rel_list(task, "subtasks"), key=lambda x: x.created_at)]
    activities = [
        TaskActivityItem(
            id=str(act.id),
            action_type=act.action_type,
            actor_username=act.actor_username,
            actor_name=act.actor_name,
            from_state=dict(act.from_state or {}),
            to_state=dict(act.to_state or {}),
            note=act.note or "",
            dwell_minutes=act.dwell_minutes,
            ai_assisted=act.ai_assisted,
            created_at=act.created_at,
        )
        for act in sorted(_safe_rel_list(task, "activities"), key=lambda x: x.created_at, reverse=True)
    ]
    linked_docs = [
        TaskLinkedDocItem(
            id=str(ld.id),
            document_id=ld.document_id,
            document_title=ld.document_title,
            document_source=ld.document_source,
            link_reason=ld.link_reason or "",
            linked_by=ld.linked_by,
            created_at=ld.created_at,
        )
        for ld in sorted(_safe_rel_list(task, "linked_documents"), key=lambda x: x.created_at, reverse=True)
    ]

    return TaskDetailResponse(
        **base.model_dump(),
        task_email=em_detail,
        subtasks=subtasks,
        activities=activities,
        linked_documents=linked_docs,
    )


async def _load_authorized_root_tasks(
    db: AsyncSession,
    security: SecurityContext,
    *,
    include_subtasks: bool = False,
) -> list[Task]:
    stmt = (
        select(Task)
        .options(
            selectinload(Task.task_email),
            selectinload(Task.subtasks),
            selectinload(Task.activities),
            selectinload(Task.linked_documents),
        )
        .order_by(Task.created_at.desc())
    )
    if not include_subtasks:
        stmt = stmt.where(Task.parent_task_id.is_(None))
    rows = list((await db.execute(stmt)).scalars().all())
    return [t for t in rows if _is_task_authorized(t, security)]


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


# Lightweight in-process cache of task text embeddings (only ~48-200 demo tasks, instant cosine search!)
_TASK_EMBED_CACHE: dict[str, tuple[str, list[float]]] = {}


async def _semantic_rank_tasks(query: str, tasks: list[Task]) -> dict[str, float]:
    """Hybrid keyword + FastEmbed semantic cosine score over authorized tasks (zero Vespa impact)."""
    q_clean = query.strip().lower()
    if not q_clean or not tasks:
        return {}

    q_tokens = [tok for tok in q_clean.split() if len(tok) >= 2]
    lex_scores: dict[str, float] = {}
    for t in tasks:
        em = t.task_email
        haystack = " ".join(
            [
                t.task_key,
                t.title,
                t.description or "",
                t.department,
                t.team,
                t.assignee_name or "",
                t.assignee_username or "",
                t.owner_name,
                " ".join(t.tags or []),
                em.client_org if em else "",
                em.sender_name if em else "",
                em.subject if em else "",
                (em.body or "")[:1200] if em else "",
            ]
        ).lower()
        score = 0.0
        if q_clean in haystack:
            score += 0.65
        if q_tokens:
            matched = sum(1 for tok in q_tokens if tok in haystack)
            score += 0.35 * (matched / len(q_tokens))
        lex_scores[str(t.id)] = score

    # Blend with FastEmbed cosine if model is warmed up (non-blocking fast path)
    vec_scores: dict[str, float] = {}
    try:
        q_emb = await embedding_service.embed_query(query)
        if q_emb is not None and q_emb.vector:
            for t in tasks:
                em = t.task_email
                text = f"{t.task_key} {t.title} {t.department} {t.team} {em.client_org if em else ''} {(em.body or '')[:500] if em else t.description[:400]}"
                tid = str(t.id)
                cached = _TASK_EMBED_CACHE.get(tid)
                if cached and cached[0] == text:
                    t_vec = cached[1]
                else:
                    t_emb = await embedding_service.embed_query(text)
                    t_vec = t_emb.vector if t_emb else []
                    if t_vec:
                        _TASK_EMBED_CACHE[tid] = (text, t_vec)
                if t_vec:
                    vec_scores[tid] = max(0.0, _cosine(q_emb.vector, t_vec))
    except Exception as exc:
        logger.debug("Task semantic scoring fallback to lexical: %s", exc)

    combined: dict[str, float] = {}
    for t in tasks:
        tid = str(t.id)
        ls = lex_scores.get(tid, 0.0)
        vs = vec_scores.get(tid, 0.0)
        combined[tid] = round(0.55 * ls + 0.45 * vs, 4) if vec_scores else round(ls, 4)
    return combined


async def list_tasks(
    db: AsyncSession,
    security: SecurityContext,
    *,
    status_filter: str | None = None,
    priority: str | None = None,
    department: str | None = None,
    team: str | None = None,
    assignee: str | None = None,
    mine_only: bool = False,
    overdue_only: bool = False,
    aging_bucket: str | None = None,
    search: str | None = None,
    date_window_days: int | None = None,
    limit: int = 50,
) -> TaskListResponse:
    now = datetime.now(timezone.utc)
    tasks = await _load_authorized_root_tasks(db, security)

    if date_window_days and date_window_days > 0:
        cutoff = now - timedelta(days=date_window_days)
        tasks = [
            t
            for t in tasks
            if (t.created_at.replace(tzinfo=timezone.utc) if t.created_at.tzinfo is None else t.created_at)
            >= cutoff
        ]

    if status_filter:
        sf = status_filter.strip().lower().replace(" ", "_")
        if sf == "all_open":
            tasks = [t for t in tasks if t.status in ("open", "in_progress")]
        elif sf == "active":
            tasks = [t for t in tasks if t.status != "completed"]
        else:
            tasks = [t for t in tasks if t.status == sf]

    if priority:
        pf = priority.strip().lower()
        tasks = [t for t in tasks if t.priority == pf]

    if department:
        df = department.strip().lower()
        tasks = [t for t in tasks if t.department.lower() == df or df in t.department.lower()]

    if team:
        tf = team.strip().lower()
        tasks = [t for t in tasks if t.team.lower() == tf or tf in t.team.lower()]

    if mine_only:
        me = security.username.lower()
        tasks = [
            t
            for t in tasks
            if (t.assignee_username or "").lower() == me and t.status != "completed"
        ]
    elif assignee:
        person = resolve_person(assignee)
        target = (person["username"] if person else assignee.strip().lower().lstrip("@"))
        tasks = [
            t
            for t in tasks
            if (t.assignee_username or "").lower() == target
            or target in (t.assignee_name or "").lower()
        ]

    if overdue_only or aging_bucket:
        filtered: list[Task] = []
        for t in tasks:
            _, is_over, _, bucket, _ = _compute_sla(t, now)
            if overdue_only and not is_over:
                continue
            if aging_bucket and (bucket or "").lower() != aging_bucket.strip().lower():
                continue
            filtered.append(t)
        tasks = filtered

    score_map: dict[str, float] = {}
    if search and search.strip():
        score_map = await _semantic_rank_tasks(search.strip(), tasks)
        # Keep meaningful matches (threshold works cleanly for both lexical-only and hybrid)
        threshold = 0.24 if any(v > 0.4 for v in score_map.values()) else 0.12
        tasks = [t for t in tasks if score_map.get(str(t.id), 0.0) >= threshold]
        tasks.sort(key=lambda t: score_map.get(str(t.id), 0.0), reverse=True)
    else:
        prio_order = {"critical": 0, "high": 1, "medium": 2, "low": 3}
        tasks.sort(
            key=lambda t: (
                1 if t.status == "completed" else 0,
                prio_order.get(t.priority, 4),
                t.due_at or t.created_at,
            )
        )

    total = len(tasks)
    items = [_to_summary(t, now, score_map.get(str(t.id))) for t in tasks[: max(1, min(limit, 100))]]
    return TaskListResponse(total=total, items=items)


async def get_task_analytics(
    db: AsyncSession,
    security: SecurityContext,
    *,
    date_window_days: int | None = 30,
    department: str | None = None,
    team: str | None = None,
) -> TaskAnalyticsResponse:
    now = datetime.now(timezone.utc)
    tasks = await _load_authorized_root_tasks(db, security)

    if date_window_days and date_window_days > 0:
        cutoff = now - timedelta(days=date_window_days)
        tasks = [
            t
            for t in tasks
            if (t.created_at.replace(tzinfo=timezone.utc) if t.created_at.tzinfo is None else t.created_at)
            >= cutoff
        ]
    if department:
        df = department.strip().lower()
        tasks = [t for t in tasks if t.department.lower() == df]
    if team:
        tf = team.strip().lower()
        tasks = [t for t in tasks if t.team.lower() == tf]

    total = len(tasks)
    me = security.username.lower()

    my_open = 0
    all_open = 0
    unassigned = 0
    waiting_conf = 0
    completed = 0
    overdue = 0
    sla_breached = 0

    status_counts: Counter[str] = Counter()
    team_counts: Counter[str] = Counter()
    age_counts: Counter[str] = Counter()
    prio_counts: Counter[str] = Counter()
    dept_map: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "unassigned": 0,
            "open": 0,
            "in_progress": 0,
            "waiting_confirmation": 0,
            "completed": 0,
            "total": 0,
        }
    )

    for t in tasks:
        status_counts[t.status] += 1
        prio_counts[t.priority] += 1
        dept_map[t.department][t.status] = dept_map[t.department].get(t.status, 0) + 1
        dept_map[t.department]["total"] += 1

        if t.status != "completed":
            team_counts[t.team] += 1

        if t.status == "unassigned":
            unassigned += 1
        elif t.status in ("open", "in_progress"):
            all_open += 1
        elif t.status == "waiting_confirmation":
            waiting_conf += 1
        elif t.status == "completed":
            completed += 1

        if (t.assignee_username or "").lower() == me and t.status != "completed":
            my_open += 1

        sla_st, is_over, _, bucket, _ = _compute_sla(t, now)
        if is_over:
            overdue += 1
            if bucket:
                age_counts[bucket] += 1
        if sla_st == "breached":
            sla_breached += 1

    def _pct(val: int) -> float:
        return round((val / total) * 100.0, 1) if total else 0.0

    by_status = [
        NamedCount(name=STATUS_LABELS[st], key=st, value=status_counts.get(st, 0), percentage=_pct(status_counts.get(st, 0)))
        for st in TASK_STATUSES
        if status_counts.get(st, 0) > 0
    ]

    by_team = [
        NamedCount(name=tm, key=tm, value=cnt, percentage=_pct(cnt))
        for tm, cnt in team_counts.most_common()
    ]

    age_order = ["1-3 Days", "4-10 Days", "2-5 Weeks", "5+ Weeks"]
    overdue_by_age = [
        NamedCount(name=b, key=b, value=age_counts.get(b, 0), percentage=round((age_counts.get(b, 0) / overdue) * 100.0, 1) if overdue else 0.0)
        for b in age_order
        if age_counts.get(b, 0) > 0
    ]

    # 14-day Open vs Completed velocity trend
    trend_days = 14
    open_vs_closed: list[OpenClosedPoint] = []
    for offset in range(trend_days - 1, -1, -1):
        day_dt = (now - timedelta(days=offset)).date()
        opened_cnt = 0
        closed_cnt = 0
        for t in tasks:
            c_dt = t.created_at.date()
            if c_dt == day_dt:
                opened_cnt += 1
            if t.completed_at and t.completed_at.date() == day_dt:
                closed_cnt += 1
        open_vs_closed.append(
            OpenClosedPoint(date=day_dt.strftime("%b %d"), open=opened_cnt, completed=closed_cnt)
        )

    by_department = [
        DepartmentBreakdownPoint(department=d, **dept_map[d])
        for d in TASK_DEPARTMENTS
        if dept_map[d]["total"] > 0
    ]
    for d in sorted(dept_map.keys()):
        if d not in TASK_DEPARTMENTS:
            by_department.append(DepartmentBreakdownPoint(department=d, **dept_map[d]))

    by_priority = [
        NamedCount(name=PRIORITY_LABELS[p], key=p, value=prio_counts.get(p, 0), percentage=_pct(prio_counts.get(p, 0)))
        for p in TASK_PRIORITIES
        if prio_counts.get(p, 0) > 0
    ]

    # Executive AI consultant insights
    insights: list[str] = []
    if unassigned >= 5:
        top_unassigned_dept = Counter(t.department for t in tasks if t.status == "unassigned").most_common(1)
        dept_hint = f" (heaviest in {top_unassigned_dept[0][0]}: {top_unassigned_dept[0][1]})" if top_unassigned_dept else ""
        insights.append(
            f"{unassigned} tasks ({_pct(unassigned)}%) are unassigned{dept_hint} — run /triage for instant workload-balanced routing."
        )
    if sla_breached > 0:
        crit_breached = sum(
            1 for t in tasks if t.priority in ("critical", "high") and _compute_sla(t, now)[0] == "breached"
        )
        insights.append(
            f"{sla_breached} tasks have breached SLA ({crit_breached} Critical/High priority) requiring immediate escalation."
        )
    if by_team:
        busiest = by_team[0]
        insights.append(
            f"{busiest.name} carries the highest active load ({busiest.value} active tasks); consider rebalancing handoffs."
        )
    if waiting_conf >= 3:
        insights.append(
            f"{waiting_conf} tasks are stalled in Waiting For Confirmation — automated client/stakeholder nudges can close them."
        )

    return TaskAnalyticsResponse(
        active_user=security.username,
        active_user_name=security.display_name,
        date_window_days=date_window_days,
        kpis=AnalyticsKpis(
            total_tasks=total,
            my_open_tasks=my_open,
            all_open_tasks=all_open,
            unassigned_tasks=unassigned,
            waiting_confirmation_tasks=waiting_conf,
            completed_tasks=completed,
            overdue_tasks=overdue,
            sla_breached_tasks=sla_breached,
        ),
        by_status=by_status,
        by_team=by_team,
        overdue_by_age=overdue_by_age,
        open_vs_closed=open_vs_closed,
        by_department=by_department,
        by_priority=by_priority,
        ai_insights=insights[:3],
    )


async def resolve_task_by_id_or_key(
    db: AsyncSession,
    task_ref: str,
    security: SecurityContext,
) -> Task:
    clean = (task_ref or "").strip()
    stmt = (
        select(Task)
        .options(
            selectinload(Task.task_email),
            selectinload(Task.subtasks),
            selectinload(Task.activities),
            selectinload(Task.linked_documents),
        )
        .execution_options(populate_existing=True)
    )
    task: Task | None = None
    try:
        uid = UUID(clean)
        task = (await db.execute(stmt.where(Task.id == uid))).scalar_one_or_none()
    except ValueError:
        task = (await db.execute(stmt.where(func.upper(Task.task_key) == clean.upper()))).scalar_one_or_none()

    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Task '{task_ref}' not found.",
        )
    if not _is_task_authorized(task, security):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied to task '{task.task_key}' under active Security Groups.",
        )
    return task


async def get_task_detail(
    db: AsyncSession,
    task_ref: str,
    security: SecurityContext,
) -> TaskDetailResponse:
    task = await resolve_task_by_id_or_key(db, task_ref, security)
    return _to_detail(task, datetime.now(timezone.utc))


async def update_task(
    db: AsyncSession,
    task_ref: str,
    req: TaskUpdateRequest,
    security: SecurityContext,
) -> TaskDetailResponse:
    task = await resolve_task_by_id_or_key(db, task_ref, security)
    now = datetime.now(timezone.utc)

    from_state: dict[str, Any] = {}
    to_state: dict[str, Any] = {}
    action_type = "edited"

    if req.title is not None and req.title.strip() != task.title:
        from_state["title"] = task.title
        task.title = req.title.strip()
        to_state["title"] = task.title

    if req.description is not None and req.description != task.description:
        from_state["description"] = (task.description or "")[:120]
        task.description = req.description
        to_state["description"] = req.description[:120]

    if req.department is not None and req.department != task.department:
        from_state["department"] = task.department
        task.department = req.department
        task.security_group_slugs = list(
            DEPARTMENT_SECURITY_GROUPS.get(req.department, task.security_group_slugs or ["sg-executive"])
        )
        to_state["department"] = task.department

    if req.team is not None and req.team != task.team:
        from_state["team"] = task.team
        task.team = req.team
        to_state["team"] = task.team
        action_type = "handoff"

    if req.assignee_username is not None:
        person = resolve_person(req.assignee_username)
        new_un = person["username"] if person else req.assignee_username.strip().lower()
        new_name = person["name"] if person else req.assignee_username.strip()
        if new_un != (task.assignee_username or ""):
            from_state["assignee"] = task.assignee_name or "Unassigned"
            task.assignee_username = new_un
            task.assignee_name = new_name
            to_state["assignee"] = new_name
            action_type = "handoff" if from_state["assignee"] != "Unassigned" else "assigned"
            if task.status == "unassigned" and req.status is None:
                from_state["status"] = "unassigned"
                task.status = "open"
                to_state["status"] = "open"

    stage_changed = False
    if req.status is not None and req.status != task.status:
        from_state["status"] = task.status
        task.status = req.status
        to_state["status"] = req.status
        stage_changed = True
        if action_type == "edited":
            action_type = "status_changed"
        if req.status == "completed":
            task.completed_at = now
        else:
            task.completed_at = None

    if req.priority is not None and req.priority != task.priority:
        from_state["priority"] = task.priority
        task.priority = req.priority
        to_state["priority"] = req.priority

    if req.due_at is not None and req.due_at != task.due_at:
        from_state["due_at"] = task.due_at.isoformat() if task.due_at else None
        task.due_at = req.due_at
        to_state["due_at"] = req.due_at.isoformat()

    if req.ai_handoff_summary is not None:
        task.ai_handoff_summary = req.ai_handoff_summary

    dwell_minutes: int | None = None
    if stage_changed or action_type in ("handoff", "assigned"):
        prev_stage = task.stage_entered_at or task.created_at or now
        if prev_stage.tzinfo is None:
            prev_stage = prev_stage.replace(tzinfo=timezone.utc)
        dwell_minutes = max(1, int((now - prev_stage).total_seconds() / 60))
        task.stage_entered_at = now

    if from_state or to_state or (req.comment and req.comment.strip()):
        act = TaskActivity(
            task_id=task.id,
            action_type=action_type if (from_state or to_state) else "comment",
            actor_username=security.username,
            actor_name=security.display_name,
            from_state=from_state,
            to_state=to_state,
            note=(req.comment or "").strip(),
            dwell_minutes=dwell_minutes,
            ai_assisted=req.ai_assisted,
            created_at=now,
        )
        db.add(act)

    task.updated_at = now
    await db.commit()
    return await get_task_detail(db, str(task.id), security)


async def _next_task_key(db: AsyncSession) -> str:
    cnt = (await db.execute(select(func.count(Task.id)))).scalar_one() or 0
    candidate_num = 1001 + int(cnt)
    while True:
        key = f"TSK-{candidate_num}"
        exists = (await db.execute(select(Task.id).where(Task.task_key == key))).scalar_one_or_none()
        if exists is None:
            return key
        candidate_num += 1


async def create_subtask(
    db: AsyncSession,
    parent_ref: str,
    req: SubtaskCreateRequest,
    security: SecurityContext,
    *,
    ai_assisted: bool = False,
) -> TaskDetailResponse:
    parent = await resolve_task_by_id_or_key(db, parent_ref, security)
    now = datetime.now(timezone.utc)
    key = await _next_task_key(db)
    person = resolve_person(req.assignee_username) if req.assignee_username else None

    sub = Task(
        task_key=key,
        task_email_id=parent.task_email_id,
        parent_task_id=parent.id,
        title=req.title.strip(),
        description=req.description.strip(),
        department=req.department or parent.department,
        team=req.team or parent.team,
        owner_username=security.username,
        owner_name=security.display_name,
        owner_email=security.email,
        assignee_username=person["username"] if person else None,
        assignee_name=person["name"] if person else None,
        status="open" if person else "unassigned",
        priority=req.priority,
        security_group_slugs=list(parent.security_group_slugs or []),
        tags=["subtask", parent.task_key],
        due_at=req.due_at or parent.due_at or (now + timedelta(hours=SLA_HOURS_BY_PRIORITY.get(req.priority, 72))),
        stage_entered_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(sub)
    db.add(
        TaskActivity(
            task_id=parent.id,
            action_type="subtask_created",
            actor_username=security.username,
            actor_name=security.display_name,
            from_state={},
            to_state={
                "subtask_key": key,
                "title": sub.title,
                "team": sub.team,
                "assignee": sub.assignee_name or "Unassigned",
            },
            note=f"Created sub-task {key} for {sub.team}",
            ai_assisted=ai_assisted,
            created_at=now,
        )
    )
    await db.commit()
    return await get_task_detail(db, str(parent.id), security)


async def search_linkable_documents(
    db: AsyncSession,
    security: SecurityContext,
    query: str = "",
    limit: int = 12,
) -> list[dict[str, str]]:
    """Read-only lookup of authorized enterprise Documents (OneDrive / Laserfiche / uploads) for Document Pack linking."""
    if not security.effective_collection_ids:
        return []
    stmt = (
        select(Document)
        .join(DocumentCollection, DocumentCollection.document_id == Document.id)
        .where(DocumentCollection.collection_id.in_(list(security.effective_collection_ids)))
        .distinct()
        .order_by(Document.created_at.desc())
    )
    docs = list((await db.execute(stmt)).scalars().all())
    q = query.strip().lower()
    if q:
        docs = [
            d
            for d in docs
            if q in (d.title or "").lower()
            or q in (d.source or "").lower()
            or q in (d.content or "")[:800].lower()
        ]
    return [
        {
            "document_id": str(d.id),
            "title": d.title,
            "source": d.source or "manual",
            "excerpt": " ".join((d.content or "").split())[:160],
        }
        for d in docs[:limit]
    ]


async def link_document_to_task(
    db: AsyncSession,
    task_ref: str,
    req: LinkDocumentRequest,
    security: SecurityContext,
    *,
    ai_assisted: bool = False,
) -> TaskDetailResponse:
    task = await resolve_task_by_id_or_key(db, task_ref, security)
    now = datetime.now(timezone.utc)

    doc_title = req.document_title
    doc_source = req.document_source or "laserfiche"
    try:
        doc_uuid = UUID(req.document_id)
        doc = await db.get(Document, doc_uuid)
        if doc is not None:
            doc_title = doc_title or doc.title
            doc_source = doc.source or doc_source
    except ValueError:
        pass

    doc_title = doc_title or f"Document {req.document_id}"

    # Prevent duplicate link
    existing = next((ld for ld in (task.linked_documents or []) if ld.document_id == req.document_id), None)
    if existing is None:
        db.add(
            TaskLinkedDocument(
                task_id=task.id,
                document_id=req.document_id,
                document_title=doc_title,
                document_source=doc_source,
                link_reason=req.link_reason or "Attached from Enterprise Document Pack",
                linked_by=security.display_name,
                created_at=now,
            )
        )
        db.add(
            TaskActivity(
                task_id=task.id,
                action_type="doc_linked",
                actor_username=security.username,
                actor_name=security.display_name,
                from_state={},
                to_state={"document_title": doc_title, "document_source": doc_source},
                note=req.link_reason or f"Linked {doc_title} ({doc_source})",
                ai_assisted=ai_assisted,
                created_at=now,
            )
        )
        await db.commit()

    return await get_task_detail(db, str(task.id), security)


async def send_task_reply(
    db: AsyncSession,
    task_ref: str,
    req: TaskReplyRequest,
    security: SecurityContext,
) -> TaskDetailResponse:
    task = await resolve_task_by_id_or_key(db, task_ref, security)
    now = datetime.now(timezone.utc)

    recipients_to = req.to or ([task.task_email.sender_email] if task.task_email else [task.owner_email])
    subject = req.subject or (f"RE: {task.task_email.subject}" if task.task_email else f"RE: {task.title}")

    if task.task_email is not None:
        thread = list(task.task_email.thread_messages or [])
        body_with_docs = req.body.strip()
        if req.linked_doc_titles:
            body_with_docs += "\n\nAttached Reference Documents:\n" + "\n".join(
                f"- {t}" for t in req.linked_doc_titles
            )
        thread.append(
            {
                "id": f"msg-{uuid4().hex[:10]}",
                "sender_name": security.display_name,
                "sender_email": security.email,
                "to": recipients_to,
                "cc": req.cc,
                "sent_at": now.isoformat(),
                "body": body_with_docs,
                "direction": "outbound",
            }
        )
        task.task_email.thread_messages = thread

    from_state: dict[str, Any] = {}
    to_state: dict[str, Any] = {"to": recipients_to, "subject": subject}
    if req.linked_doc_titles:
        to_state["attached_docs"] = req.linked_doc_titles
    if req.next_status and req.next_status != task.status:
        from_state["status"] = task.status
        task.status = req.next_status
        to_state["status"] = req.next_status
        task.stage_entered_at = now
        if req.next_status == "completed":
            task.completed_at = now

    db.add(
        TaskActivity(
            task_id=task.id,
            action_type="reply_sent",
            actor_username=security.username,
            actor_name=security.display_name,
            from_state=from_state,
            to_state=to_state,
            note=req.body.strip()[:280],
            ai_assisted=req.ai_assisted,
            created_at=now,
        )
    )
    task.updated_at = now
    await db.commit()
    return await get_task_detail(db, str(task.id), security)


# ---------------------------------------------------------------------------
# Human-in-the-Loop Proposals & AI Bulk Triage Engine
# ---------------------------------------------------------------------------

def _to_proposal_response(prop: TaskActionProposal) -> ProposalResponse:
    return ProposalResponse(
        id=str(prop.id),
        proposal_type=prop.proposal_type,  # type: ignore[arg-type]
        status=prop.status,  # type: ignore[arg-type]
        requested_by=prop.requested_by,
        summary=prop.summary,
        payload=dict(prop.payload or {}),
        executed_result=dict(prop.executed_result) if prop.executed_result else None,
        created_at=prop.created_at,
        resolved_at=prop.resolved_at,
    )


async def create_proposal(
    db: AsyncSession,
    *,
    proposal_type: str,
    requested_by: str,
    summary: str,
    payload: dict[str, Any],
) -> ProposalResponse:
    prop = TaskActionProposal(
        proposal_type=proposal_type,
        status="pending",
        requested_by=requested_by,
        summary=summary,
        payload=payload,
    )
    db.add(prop)
    await db.commit()
    await db.refresh(prop)
    return _to_proposal_response(prop)


async def compute_bulk_triage_recommendations(
    db: AsyncSession,
    security: SecurityContext,
    *,
    department: str | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Classify unassigned tasks and pick the least-loaded team specialist with clear business rationale."""
    all_tasks = await _load_authorized_root_tasks(db, security)

    # Calculate active load per username
    load_by_user: Counter[str] = Counter()
    for t in all_tasks:
        if t.status != "completed" and t.assignee_username:
            load_by_user[t.assignee_username.lower()] += 1

    unassigned = [t for t in all_tasks if t.status == "unassigned"]
    if department:
        df = department.strip().lower()
        unassigned = [t for t in unassigned if t.department.lower() == df]

    # Sort urgent cues first
    def _urgency_score(t: Task) -> int:
        text = f"{t.title} {(t.task_email.body if t.task_email else t.description)}".lower()
        score = {"critical": 40, "high": 30, "medium": 20, "low": 10}.get(t.priority, 15)
        if any(k in text for k in ("urgent", "cutoff", "502", "outage", "failed", "blocked", "breach")):
            score += 25
        return score

    unassigned.sort(key=_urgency_score, reverse=True)

    recommendations: list[dict[str, Any]] = []
    simulated_load = Counter(load_by_user)

    for t in unassigned[: max(1, min(limit, 15))]:
        em = t.task_email
        text = f"{t.title} {em.subject if em else ''} {(em.body if em else t.description)}".lower()

        # Infer priority & team intelligently
        rec_priority = t.priority
        if any(k in text for k in ("cutoff", "502", "outage", "production down", "wire held", "critical", "sev1")):
            rec_priority = "critical"
        elif any(k in text for k in ("urgent", "asap", "discrepancy", "failed", "timeout", "compliance", "audit")):
            rec_priority = "high" if rec_priority in ("low", "medium") else rec_priority

        rec_team = t.team
        if any(k in text for k in ("502", "sso", "cluster", "ssl", "kubernetes", "pipeline", "timeout", "redis")):
            rec_team = "DevOps"
        elif any(k in text for k in ("api", "webhook", "endpoint", "json", "payload", "rate limit", "sync")):
            rec_team = "API Developers"
        elif any(k in text for k in ("ui", "button", "dashboard", "pdf layout", "template", "export button", "portal screen")):
            rec_team = "UI Dev Team"
        elif any(k in text for k in ("qa", "regression", "test", "verify", "uat")):
            rec_team = "QA Testing Team"
        elif any(k in text for k in ("wire", "swift", "ach", "treasury", "fx", "settlement")):
            rec_team = "Finance Team"
        elif any(k in text for k in ("invoice", "ledger", "journal", "reconciliation", "w-9", "w-8", "tax", "billing")):
            rec_team = "Accounts Team"

        # Choose least-loaded roster member matching team (fallback to department)
        candidates = [p for p in ENTERPRISE_ROSTER if p["team"] == rec_team]
        if not candidates:
            candidates = [p for p in ENTERPRISE_ROSTER if p["department"] == t.department] or list(ENTERPRISE_ROSTER)
        candidates.sort(key=lambda p: simulated_load[p["username"]])
        chosen = candidates[0]
        cur_load = simulated_load[chosen["username"]]
        simulated_load[chosen["username"]] += 1

        rationale_bits = [f"Matched to {rec_team}"]
        if rec_priority != t.priority:
            rationale_bits.append(f"elevated priority {t.priority}→{rec_priority} on urgency cues")
        rationale_bits.append(f"routed to {chosen['name']} (lowest team load: {cur_load} active)")

        recommendations.append(
            {
                "task_id": str(t.id),
                "task_key": t.task_key,
                "title": t.title,
                "client_org": em.client_org if em else "Internal",
                "department": t.department,
                "current_priority": t.priority,
                "recommended_team": rec_team,
                "recommended_priority": rec_priority,
                "recommended_assignee_username": chosen["username"],
                "recommended_assignee_name": chosen["name"],
                "assignee_active_load": cur_load,
                "rationale": "; ".join(rationale_bits),
                "selected": True,
            }
        )

    return recommendations


async def confirm_proposal(
    db: AsyncSession,
    proposal_id: str,
    security: SecurityContext,
    overrides: dict[str, Any] | None = None,
) -> ProposalConfirmResponse:
    try:
        pid = UUID(proposal_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid proposal ID.") from exc

    prop = await db.get(TaskActionProposal, pid)
    if prop is None:
        raise HTTPException(status_code=404, detail="Proposal not found.")
    if prop.status != "pending":
        raise HTTPException(status_code=409, detail=f"Proposal already {prop.status}.")

    payload = {**(prop.payload or {}), **(overrides or {})}
    now = datetime.now(timezone.utc)
    affected: list[TaskSummaryItem] = []
    msg = "Action applied."

    if prop.proposal_type in ("update", "handoff", "escalate"):
        task_ref = str(payload.get("task_key") or payload.get("task_id") or "")
        due_raw = payload.get("due_at")
        due_dt: datetime | None = None
        if isinstance(due_raw, str) and due_raw.strip():
            try:
                due_dt = datetime.fromisoformat(due_raw.replace("Z", "+00:00"))
            except ValueError:
                due_dt = None

        upd = TaskUpdateRequest(
            title=payload.get("title"),
            department=payload.get("department"),
            team=payload.get("team"),
            assignee_username=payload.get("assignee_username"),
            status=payload.get("status"),
            priority=payload.get("priority"),
            due_at=due_dt,
            comment=payload.get("comment") or payload.get("note"),
            ai_handoff_summary=payload.get("ai_handoff_summary"),
            ai_assisted=True,
        )
        updated = await update_task(db, task_ref, upd, security)
        affected.append(TaskSummaryItem(**{k: v for k, v in updated.model_dump().items() if k in TaskSummaryItem.model_fields}))
        msg = f"Applied {prop.proposal_type} to {updated.task_key}."

    elif prop.proposal_type == "bulk_triage":
        items = payload.get("items") or []
        applied_keys: list[str] = []
        for item in items:
            if not isinstance(item, dict) or not item.get("selected", True):
                continue
            tref = str(item.get("task_key") or item.get("task_id") or "")
            if not tref:
                continue
            upd = TaskUpdateRequest(
                team=item.get("recommended_team"),
                assignee_username=item.get("recommended_assignee_username"),
                priority=item.get("recommended_priority"),
                status="open",
                comment=f"AI Bulk Triage: {item.get('rationale', 'Auto-routed')}",
                ai_assisted=True,
            )
            updated = await update_task(db, tref, upd, security)
            affected.append(
                TaskSummaryItem(**{k: v for k, v in updated.model_dump().items() if k in TaskSummaryItem.model_fields})
            )
            applied_keys.append(updated.task_key)
        msg = f"Triaged and routed {len(applied_keys)} task(s): {', '.join(applied_keys)}."

    elif prop.proposal_type == "create_subtasks":
        parent_ref = str(payload.get("parent_task_key") or payload.get("parent_task_id") or "")
        sub_specs = payload.get("subtasks") or []
        parent_detail: TaskDetailResponse | None = None
        for spec in sub_specs:
            if not isinstance(spec, dict) or not spec.get("title"):
                continue
            parent_detail = await create_subtask(
                db,
                parent_ref,
                SubtaskCreateRequest(
                    title=str(spec["title"]),
                    description=str(spec.get("description") or ""),
                    team=str(spec.get("team") or "Support Team"),
                    assignee_username=spec.get("assignee_username"),
                    priority=spec.get("priority") or "medium",
                ),
                security,
                ai_assisted=True,
            )
        if parent_detail is not None:
            affected.append(
                TaskSummaryItem(**{k: v for k, v in parent_detail.model_dump().items() if k in TaskSummaryItem.model_fields})
            )
        msg = f"Created {len(sub_specs)} sub-task(s) under {parent_ref}."

    elif prop.proposal_type == "link_document":
        task_ref = str(payload.get("task_key") or payload.get("task_id") or "")
        updated = await link_document_to_task(
            db,
            task_ref,
            LinkDocumentRequest(
                document_id=str(payload.get("document_id") or ""),
                document_title=payload.get("document_title"),
                document_source=payload.get("document_source"),
                link_reason=str(payload.get("link_reason") or "Linked via AI Task OS"),
            ),
            security,
            ai_assisted=True,
        )
        affected.append(
            TaskSummaryItem(**{k: v for k, v in updated.model_dump().items() if k in TaskSummaryItem.model_fields})
        )
        msg = f"Linked '{payload.get('document_title')}' to {updated.task_key}."

    elif prop.proposal_type == "reply":
        task_ref = str(payload.get("task_key") or payload.get("task_id") or "")
        updated = await send_task_reply(
            db,
            task_ref,
            TaskReplyRequest(
                to=list(payload.get("to") or []),
                cc=list(payload.get("cc") or []),
                subject=payload.get("subject"),
                body=str(payload.get("body") or ""),
                linked_doc_titles=list(payload.get("linked_doc_titles") or []),
                next_status=payload.get("next_status"),
                ai_assisted=True,
            ),
            security,
        )
        affected.append(
            TaskSummaryItem(**{k: v for k, v in updated.model_dump().items() if k in TaskSummaryItem.model_fields})
        )
        msg = f"Sent reply and logged activity on {updated.task_key}."

    # Re-fetch prop in case nested commits expired it
    prop = await db.get(TaskActionProposal, pid)
    assert prop is not None
    prop.status = "approved"
    prop.resolved_at = now
    prop.executed_result = {"message": msg, "affected_task_keys": [t.task_key for t in affected]}
    await db.commit()
    await db.refresh(prop)

    return ProposalConfirmResponse(
        proposal=_to_proposal_response(prop),
        affected_tasks=affected,
        message=msg,
    )


async def reject_proposal(
    db: AsyncSession,
    proposal_id: str,
) -> ProposalResponse:
    try:
        pid = UUID(proposal_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid proposal ID.") from exc
    prop = await db.get(TaskActionProposal, pid)
    if prop is None:
        raise HTTPException(status_code=404, detail="Proposal not found.")
    if prop.status != "pending":
        raise HTTPException(status_code=409, detail=f"Proposal already {prop.status}.")
    prop.status = "rejected"
    prop.resolved_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(prop)
    return _to_proposal_response(prop)
