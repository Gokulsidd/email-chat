"""LangGraph tools for the switchable AI Task Management OS (loaded only when opt-in enabled)."""

from __future__ import annotations

import time
from typing import Any

from langchain_core.tools import BaseTool, tool
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.agent.state import AgentRunContext
from app.services import task_service


def _opt_str(v: Any) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    if not s or s.lower() in {"none", "null", "n/a", "nil", "any", "all"}:
        return None
    return s


def _opt_bool(v: Any) -> bool:
    if isinstance(v, bool):
        return v
    return str(v or "").strip().lower() in {"true", "1", "yes"}


class GetTaskAnalyticsInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    date_window_days: int | None = Field(
        default=30,
        description="Number of past days to aggregate (e.g. 7, 30, 90, or null for all time).",
    )
    department: str | None = Field(
        default=None,
        description="Optional department filter: Accounting, Payment Teams, IssuesPC, Issues_CR.",
    )
    team: str | None = Field(
        default=None,
        description="Optional team filter: UI Dev Team, API Developers, QA Testing Team, DevOps, Support Team, Finance Team, Accounts Team.",
    )

    @field_validator("department", "team", mode="before")
    @classmethod
    def _v_str(cls, v: Any) -> str | None:
        return _opt_str(v)


class QueryTasksInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    search: str | None = Field(
        default=None,
        description="Optional semantic or keyword topic (e.g. 'wire cutoff', '502 error', 'invoice discrepancy', 'Kavitha').",
    )
    status: str | None = Field(
        default=None,
        description="Canonical status: unassigned, open, in_progress, waiting_confirmation, completed, all_open, or active.",
    )
    priority: str | None = Field(
        default=None,
        description="Priority: critical, high, medium, low.",
    )
    department: str | None = Field(
        default=None,
        description="Department: Accounting, Payment Teams, IssuesPC, Issues_CR.",
    )
    team: str | None = Field(
        default=None,
        description="Team name (e.g. UI Dev Team, QA Testing Team, DevOps, Finance Team, Accounts Team, API Developers, Support Team).",
    )
    assignee: str | None = Field(
        default=None,
        description="Assignee username or name (e.g. 'gokul', 'priya', 'parthipan', 'arjun', 'kavitha', 'muthu', 'karthik', 'ananya', 'meera').",
    )
    mine_only: bool = Field(
        default=False,
        description="Set true when user asks for 'my tasks', 'my open tasks', or 'assigned to me'.",
    )
    overdue_only: bool = Field(
        default=False,
        description="Set true when user asks for overdue or SLA-breached tasks.",
    )
    aging_bucket: str | None = Field(
        default=None,
        description="Optional overdue aging bucket: '1-3 Days', '4-10 Days', '2-5 Weeks', '5+ Weeks'.",
    )
    limit: int = Field(default=12, description="Maximum number of tasks to return (1..25).")

    @field_validator("search", "status", "priority", "department", "team", "assignee", "aging_bucket", mode="before")
    @classmethod
    def _v_str(cls, v: Any) -> str | None:
        return _opt_str(v)

    @field_validator("mine_only", "overdue_only", mode="before")
    @classmethod
    def _v_bool(cls, v: Any) -> bool:
        return _opt_bool(v)


class GetTaskDetailInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    task_key: str = Field(..., description="Task key such as 'TSK-1001' or task UUID.")


class ProposeTaskHandoffInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    task_key: str = Field(..., description="Task key e.g. 'TSK-1003'.")
    assignee: str = Field(..., description="Target assignee name or username (e.g. 'Parthipan', 'gokul', 'muthu').")
    team: str | None = Field(default=None, description="Optional target team name.")
    status: str | None = Field(
        default=None,
        description="Optional new status: open, in_progress, waiting_confirmation, completed.",
    )
    priority: str | None = Field(default=None, description="Optional new priority: critical, high, medium, low.")
    handoff_note: str = Field(
        default="",
        description="Concise handoff summary explaining what was completed and what the next person needs to do.",
    )

    @field_validator("team", "status", "priority", mode="before")
    @classmethod
    def _v_opt(cls, v: Any) -> str | None:
        return _opt_str(v)


class ProposeTaskUpdateInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    task_key: str = Field(..., description="Task key e.g. 'TSK-1001'.")
    status: str | None = Field(default=None, description="unassigned, open, in_progress, waiting_confirmation, completed.")
    priority: str | None = Field(default=None, description="critical, high, medium, low.")
    team: str | None = Field(default=None)
    department: str | None = Field(default=None)
    assignee: str | None = Field(default=None)
    due_at: str | None = Field(default=None, description="ISO date/datetime string e.g. '2026-12-26T17:00:00Z'.")
    comment: str = Field(default="", description="Reason/comment logged to the activity timeline.")
    is_escalation: bool = Field(default=False, description="Set true when escalating an SLA-breached or critical task.")

    @field_validator("status", "priority", "team", "department", "assignee", "due_at", mode="before")
    @classmethod
    def _v_opt(cls, v: Any) -> str | None:
        return _opt_str(v)

    @field_validator("is_escalation", mode="before")
    @classmethod
    def _v_esc(cls, v: Any) -> bool:
        return _opt_bool(v)


class ProposeBulkTriageInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    department: str | None = Field(default=None, description="Optional department to scope bulk triage.")
    limit: int = Field(default=10, description="Max unassigned tasks to include in triage matrix (1..15).")

    @field_validator("department", mode="before")
    @classmethod
    def _v_dept(cls, v: Any) -> str | None:
        return _opt_str(v)


class SubtaskSpecInput(BaseModel):
    title: str
    team: str = "Support Team"
    assignee: str | None = None
    priority: str = "medium"
    description: str = ""


class ProposeSubtasksInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    parent_task_key: str = Field(..., description="Parent task key e.g. 'TSK-1006'.")
    subtasks: list[SubtaskSpecInput] = Field(..., min_length=1, max_length=6)


class ProposeLinkDocumentInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    task_key: str = Field(..., description="Task key e.g. 'TSK-1005'.")
    document_query: str = Field(..., description="Title or topic of the enterprise document to find and attach.")
    link_reason: str = Field(default="Attached from Enterprise Document Pack for verification.")


class DraftTaskReplyInput(BaseModel):
    model_config = ConfigDict(extra="ignore")
    task_key: str = Field(..., description="Task key e.g. 'TSK-1007'.")
    body: str = Field(..., description="Clear, professional, grounded reply body ready to send to the sender.")
    next_status: str | None = Field(
        default="waiting_confirmation",
        description="Optional status transition after sending reply (usually 'waiting_confirmation' or null).",
    )
    include_linked_docs: bool = Field(
        default=True,
        description="Include titles of linked enterprise documents on this task in the reply.",
    )

    @field_validator("next_status", mode="before")
    @classmethod
    def _v_ns(cls, v: Any) -> str | None:
        return _opt_str(v)


TASK_OS_SYSTEM_ADDENDUM = """

--- AI TASK MANAGEMENT OS MODE (ACTIVE) ---
You also have live read & human-in-the-loop workflow tools for the Enterprise Task Management system (where every incoming department email is a trackable Task with key `TSK-xxxx`).

WHEN TO USE TASK TOOLS:
1. DASHBOARD / ANALYTICS / BRIEFING (`/dashboard`, `/briefing`, "overview", "charts", "metrics", "workload", "bottlenecks"):
   - Call `get_task_analytics` (renders an interactive KPI + Charts widget directly in chat).
   - For `/briefing` ("what needs my attention today?"), call `get_task_analytics` AND `query_tasks(mine_only=True)` (or `overdue_only=True`) in parallel!
2. LISTING / SEARCHING TASKS (`/my-tasks`, `/overdue`, `/unassigned`, "show Accounting tasks", "find Kavitha's task", "wire cutoff task"):
   - Call `query_tasks` with appropriate filters (`mine_only`, `overdue_only`, `status`, `department`, `team`, `assignee`, `priority`, `search`). It renders an interactive Task Table widget in chat.
3. INSPECTING A SPECIFIC TASK ("open TSK-1001", "show full email & history for TSK-1004"):
   - Call `get_task_detail(task_key="TSK-xxxx")`. It renders a rich Task Snapshot Card with an `Inspect in Drawer` button.
4. EDITING / REASSIGNING / SMART HANDOFF / ESCALATING (SAFE HUMAN-IN-THE-LOOP):
   - NEVER claim an edit is already saved — call `propose_task_handoff` or `propose_task_update` to render an interactive **Before/After Approval Diff Card** so the user clicks **`Approve & Apply`**.
   - If the user refers to a task by topic/sender rather than `TSK-xxxx` (e.g. "hand off Kavitha's task to Gokul"), call `query_tasks` FIRST to find the exact `task_key`, then call `propose_task_handoff` with a crisp `handoff_note`.
5. BULK AI TRIAGE (`/triage`, "triage unassigned tasks", "auto-assign unassigned queue"):
   - Call `propose_bulk_triage`. It computes workload-balanced team & assignee recommendations and renders an interactive **Bulk Triage Approval Matrix**.
6. ENTERPRISE WORKFLOWS:
   - **Sub-Tasks**: Call `propose_subtasks` to decompose a complex CR/incident across teams (`UI Dev Team`, `API Developers`, `QA Testing Team`, `DevOps`, `Finance Team`, `Accounts Team`).
   - **Document Pack / Laserfiche Linking**: Call `propose_link_document` (or `search_documents` + `propose_link_document`) to attach internal policy/MSA/compliance documents to a task.
   - **Drafting Replies**: Call `get_task_detail` first if you haven't read the email yet, then call `draft_task_reply` to render an editable **Draft Reply Card**.

RESPONSE STYLE WHEN UI BLOCKS ARE EMITTED:
- Because the interactive widget (Dashboard, Table, Approval Card, Triage Matrix, or Reply Draft) renders directly below your message, keep your prose response **crisp, executive, and non-repetitive** (2–4 concise bullet points or 1 short paragraph highlighting key takeaways and telling the user they can click `Approve & Apply` or `Inspect` on the card).
"""


def build_task_agent_tools(ctx: AgentRunContext) -> list[BaseTool]:
    """Create request-bound LangGraph tools for AI Task Management OS."""

    def _require_db_and_sec() -> tuple[Any, Any] | None:
        if ctx.db is None or ctx.security is None or not ctx.security.effective_sg_slugs:
            return None
        return ctx.db, ctx.security

    @tool("get_task_analytics", args_schema=GetTaskAnalyticsInput)
    async def get_task_analytics_tool(
        date_window_days: int | None = 30,
        department: str | None = None,
        team: str | None = None,
    ) -> str:
        """Fetch live ACL-scoped Task Management KPIs, 6 analytics charts, and AI operational insights; emits an interactive inline Analytics Dashboard widget."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        res = await task_service.get_task_analytics(
            db,
            security,
            date_window_days=date_window_days,
            department=department,
            team=team,
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="task_analytics",
            tool="postgres_task_analytics",
            query=f"window={date_window_days}d dept={department or 'all'} team={team or 'all'}",
            filters={"department": department, "team": team, "user": security.username},
            hits_returned=res.kpis.total_tasks,
            latency_ms=ms,
            note=f"Computed KPIs & 6 charts across {res.kpis.total_tasks} authorized tasks",
        )
        ctx.emit_ui_block(
            "analytics_dashboard",
            f"Task Operations Overview ({department or 'All Departments'})",
            res.model_dump(mode="json"),
        )
        k = res.kpis
        return (
            f"Analytics Dashboard rendered for {res.active_user_name}: "
            f"Total={k.total_tasks}, My Open={k.my_open_tasks}, All Open={k.all_open_tasks}, "
            f"Unassigned={k.unassigned_tasks}, Waiting Confirmation={k.waiting_confirmation_tasks}, "
            f"Completed={k.completed_tasks}, Overdue={k.overdue_tasks}, SLA Breached={k.sla_breached_tasks}. "
            f"Top teams: {', '.join(f'{x.name} ({x.value})' for x in res.by_team[:4])}. "
            f"Insights: {' | '.join(res.ai_insights)}"
        )

    @tool("query_tasks", args_schema=QueryTasksInput)
    async def query_tasks_tool(
        search: str | None = None,
        status: str | None = None,
        priority: str | None = None,
        department: str | None = None,
        team: str | None = None,
        assignee: str | None = None,
        mine_only: bool = False,
        overdue_only: bool = False,
        aging_bucket: str | None = None,
        limit: int = 12,
    ) -> str:
        """Search and filter enterprise tasks with hybrid semantic + SQL filters (ACL-scoped); emits an interactive inline Task Table widget."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        res = await task_service.list_tasks(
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
            limit=max(1, min(limit, 25)),
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="query_tasks",
            tool="task_hybrid_engine",
            query=search or f"status={status or 'any'} dept={department or 'any'}",
            filters={
                "status": status,
                "priority": priority,
                "department": department,
                "team": team,
                "assignee": assignee,
                "mine_only": mine_only,
                "overdue_only": overdue_only,
            },
            hits_returned=res.total,
            latency_ms=ms,
            note=f"Matched {res.total} task(s) (showing {len(res.items)})",
        )
        label_bits = []
        if mine_only:
            label_bits.append("My Open Tasks")
        if overdue_only:
            label_bits.append("Overdue / SLA Breached")
        if status:
            label_bits.append(status.replace("_", " ").title())
        if department:
            label_bits.append(department)
        if team:
            label_bits.append(team)
        if search:
            label_bits.append(f'"{search}"')
        title = " · ".join(label_bits) if label_bits else "Matching Enterprise Tasks"

        ctx.emit_ui_block(
            "task_table",
            title,
            {
                "total": res.total,
                "filters": {
                    "status": status,
                    "priority": priority,
                    "department": department,
                    "team": team,
                    "assignee": assignee,
                    "mine_only": mine_only,
                    "overdue_only": overdue_only,
                    "search": search,
                },
                "items": [item.model_dump(mode="json") for item in res.items],
            },
        )
        if not res.items:
            return "No matching authorized tasks found for those filters."
        lines = [f"Found {res.total} matching task(s) (interactive table rendered):"]
        for it in res.items[:10]:
            sla = f"OVERDUE {it.overdue_days}d" if it.is_overdue else it.sla_status
            lines.append(
                f"- {it.task_key}: {it.title} | {it.department}/{it.team} | Assignee={it.assignee_name or 'Unassigned'} | "
                f"Status={it.status} | Priority={it.priority} | SLA={sla} | Client={it.client_org}"
            )
        return "\n".join(lines)

    @tool("get_task_detail", args_schema=GetTaskDetailInput)
    async def get_task_detail_tool(task_key: str) -> str:
        """Load full task details, full email thread, attachments, sub-tasks, linked docs, and activity timeline for a specific task key."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        detail = await task_service.get_task_detail(db, task_key, security)
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="get_task_detail",
            tool="postgres_task_detail",
            query=detail.task_key,
            filters={"department": detail.department, "status": detail.status},
            hits_returned=1,
            latency_ms=ms,
            note=f"Loaded full email thread, {len(detail.subtasks)} subtasks, {len(detail.activities)} activity entries",
        )
        ctx.emit_ui_block(
            "task_detail_card",
            f"{detail.task_key} — {detail.title}",
            detail.model_dump(mode="json"),
        )
        em_body = (detail.task_email.body if detail.task_email else detail.description)[:1400]
        acts = "; ".join(
            f"{a.action_type} by {a.actor_name} ({a.note[:80]})" for a in detail.activities[:4]
        )
        subs = ", ".join(f"{s.task_key}:{s.title} [{s.status}]" for s in detail.subtasks) or "none"
        docs = ", ".join(d.document_title for d in detail.linked_documents) or "none"
        return (
            f"Task {detail.task_key}: {detail.title}\n"
            f"Client: {detail.client_org} | Sender: {detail.sender_name} <{detail.sender_email}>\n"
            f"Dept/Team: {detail.department} / {detail.team} | Assignee: {detail.assignee_name or 'Unassigned'} | "
            f"Status: {detail.status} | Priority: {detail.priority} | SLA: {detail.sla_status}\n"
            f"AI Handoff Summary: {detail.ai_handoff_summary or 'None'}\n"
            f"Sub-tasks: {subs}\nLinked Docs: {docs}\nRecent Activity: {acts}\n\n"
            f"Email Content:\n{em_body}"
        )

    @tool("propose_task_handoff", args_schema=ProposeTaskHandoffInput)
    async def propose_task_handoff_tool(
        task_key: str,
        assignee: str,
        team: str | None = None,
        status: str | None = None,
        priority: str | None = None,
        handoff_note: str = "",
    ) -> str:
        """Propose a Human-in-the-Loop smart handoff of a task to another person/team with an AI Handoff Brief; emits an interactive Approval Diff Card."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        detail = await task_service.get_task_detail(db, task_key, security)
        target = task_service.resolve_person(assignee)
        target_username = target["username"] if target else assignee.strip().lower()
        target_name = target["name"] if target else assignee.strip()
        target_team = team or (target["team"] if target else detail.team)
        next_status = status or ("open" if detail.status == "unassigned" else detail.status)
        next_priority = priority or detail.priority

        brief = handoff_note.strip() or (
            f"Handing off {detail.task_key} ({detail.client_org}) to {target_name} ({target_team}). "
            f"Previous status: {detail.status}."
        )
        diffs: list[dict[str, str]] = [
            {"field": "Assignee", "before": detail.assignee_name or "Unassigned", "after": target_name},
        ]
        if target_team != detail.team:
            diffs.append({"field": "Team", "before": detail.team, "after": target_team})
        if next_status != detail.status:
            diffs.append({"field": "Status", "before": detail.status, "after": next_status})
        if next_priority != detail.priority:
            diffs.append({"field": "Priority", "before": detail.priority, "after": next_priority})

        prop = await task_service.create_proposal(
            db,
            proposal_type="handoff",
            requested_by=security.username,
            summary=f"Smart Handoff {detail.task_key} → {target_name} ({target_team})",
            payload={
                "task_id": detail.id,
                "task_key": detail.task_key,
                "task_title": detail.title,
                "assignee_username": target_username,
                "assignee_name": target_name,
                "team": target_team,
                "status": next_status,
                "priority": next_priority,
                "comment": brief,
                "ai_handoff_summary": brief,
                "diffs": diffs,
            },
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="propose_handoff",
            tool="hitl_proposal_engine",
            query=detail.task_key,
            filters={"target_assignee": target_name, "target_team": target_team},
            hits_returned=1,
            latency_ms=ms,
            note=f"Created pending HITL proposal {prop.id[:8]} for user approval",
        )
        ctx.emit_ui_block("action_approval", prop.summary, prop.model_dump(mode="json"))
        return (
            f"Created pending Smart Handoff proposal ({prop.id}) for {detail.task_key} → {target_name} ({target_team}). "
            f"The interactive Approval Card is displayed for the user to review and click 'Approve & Apply'."
        )

    @tool("propose_task_update", args_schema=ProposeTaskUpdateInput)
    async def propose_task_update_tool(
        task_key: str,
        status: str | None = None,
        priority: str | None = None,
        team: str | None = None,
        department: str | None = None,
        assignee: str | None = None,
        due_at: str | None = None,
        comment: str = "",
        is_escalation: bool = False,
    ) -> str:
        """Propose a Human-in-the-Loop edit or SLA escalation on a task; emits an interactive Before/After Approval Card."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        detail = await task_service.get_task_detail(db, task_key, security)

        diffs: list[dict[str, str]] = []
        payload: dict[str, Any] = {
            "task_id": detail.id,
            "task_key": detail.task_key,
            "task_title": detail.title,
            "comment": comment or ("SLA Escalation triggered via AI Task OS" if is_escalation else "Updated via AI Task OS"),
        }
        if status and status != detail.status:
            diffs.append({"field": "Status", "before": detail.status, "after": status})
            payload["status"] = status
        if priority and priority != detail.priority:
            diffs.append({"field": "Priority", "before": detail.priority, "after": priority})
            payload["priority"] = priority
        elif is_escalation and detail.priority != "critical":
            diffs.append({"field": "Priority", "before": detail.priority, "after": "critical"})
            payload["priority"] = "critical"
        if team and team != detail.team:
            diffs.append({"field": "Team", "before": detail.team, "after": team})
            payload["team"] = team
        if department and department != detail.department:
            diffs.append({"field": "Department", "before": detail.department, "after": department})
            payload["department"] = department
        if assignee:
            person = task_service.resolve_person(assignee)
            t_un = person["username"] if person else assignee.strip().lower()
            t_nm = person["name"] if person else assignee.strip()
            diffs.append({"field": "Assignee", "before": detail.assignee_name or "Unassigned", "after": t_nm})
            payload["assignee_username"] = t_un
            payload["assignee_name"] = t_nm
        if due_at:
            diffs.append({"field": "Due Date", "before": str(detail.due_at.date()) if detail.due_at else "Unset", "after": due_at[:10]})
            payload["due_at"] = due_at
        payload["diffs"] = diffs

        ptype = "escalate" if is_escalation else "update"
        summary = (
            f"Escalate SLA Breach on {detail.task_key}"
            if is_escalation
            else f"Proposed Update to {detail.task_key}"
        )
        prop = await task_service.create_proposal(
            db,
            proposal_type=ptype,
            requested_by=security.username,
            summary=summary,
            payload=payload,
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action=f"propose_{ptype}",
            tool="hitl_proposal_engine",
            query=detail.task_key,
            filters={"changes": len(diffs)},
            hits_returned=1,
            latency_ms=ms,
            note=f"Created pending proposal {prop.id[:8]} with {len(diffs)} field change(s)",
        )
        ctx.emit_ui_block("action_approval", prop.summary, prop.model_dump(mode="json"))
        return (
            f"Created pending {ptype} proposal ({prop.id}) for {detail.task_key}. "
            f"The interactive Approval Card is displayed for the user to confirm."
        )

    @tool("propose_bulk_triage", args_schema=ProposeBulkTriageInput)
    async def propose_bulk_triage_tool(
        department: str | None = None,
        limit: int = 10,
    ) -> str:
        """Analyze unassigned email tasks, classify urgency/team, select least-loaded assignees, and emit an interactive Bulk Triage Approval Matrix."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        recs = await task_service.compute_bulk_triage_recommendations(
            db,
            security,
            department=department,
            limit=max(1, min(limit, 15)),
        )
        if not recs:
            return "Great news — there are currently 0 unassigned tasks matching your scope."

        prop = await task_service.create_proposal(
            db,
            proposal_type="bulk_triage",
            requested_by=security.username,
            summary=f"AI Bulk Triage — {len(recs)} Unassigned Task(s)" + (f" ({department})" if department else ""),
            payload={"department": department, "items": recs},
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="propose_bulk_triage",
            tool="ai_triage_router",
            query=department or "all_unassigned",
            filters={"recommended_count": len(recs)},
            hits_returned=len(recs),
            latency_ms=ms,
            note=f"Generated workload-balanced routing for {len(recs)} unassigned tasks",
        )
        ctx.emit_ui_block("bulk_triage", prop.summary, prop.model_dump(mode="json"))
        return (
            f"Generated AI Bulk Triage Matrix ({prop.id}) covering {len(recs)} unassigned tasks. "
            f"Top urgent items: {', '.join(f'{r['task_key']}->{r['recommended_assignee_name']} ({r['recommended_team']})' for r in recs[:4])}. "
            f"The user can check/uncheck rows and click 'Approve Selected' on the card."
        )

    @tool("propose_subtasks", args_schema=ProposeSubtasksInput)
    async def propose_subtasks_tool(
        parent_task_key: str,
        subtasks: list[SubtaskSpecInput],
    ) -> str:
        """Propose decomposing a complex parent task into parallel multi-team sub-tasks; emits an Approval Card."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        parent = await task_service.get_task_detail(db, parent_task_key, security)
        specs = []
        for s in subtasks:
            person = task_service.resolve_person(s.assignee) if s.assignee else None
            specs.append(
                {
                    "title": s.title,
                    "team": s.team,
                    "assignee_username": person["username"] if person else None,
                    "assignee_name": person["name"] if person else "Unassigned",
                    "priority": s.priority,
                    "description": s.description,
                }
            )
        prop = await task_service.create_proposal(
            db,
            proposal_type="create_subtasks",
            requested_by=security.username,
            summary=f"Decompose {parent.task_key} into {len(specs)} Sub-Task(s)",
            payload={
                "parent_task_id": parent.id,
                "parent_task_key": parent.task_key,
                "parent_title": parent.title,
                "subtasks": specs,
            },
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="propose_subtasks",
            tool="hitl_proposal_engine",
            query=parent.task_key,
            filters={"subtask_count": len(specs)},
            hits_returned=len(specs),
            latency_ms=ms,
            note=f"Proposed {len(specs)} sub-tasks under {parent.task_key}",
        )
        ctx.emit_ui_block("action_approval", prop.summary, prop.model_dump(mode="json"))
        return f"Proposed {len(specs)} sub-task(s) under {parent.task_key}. Approval Card is ready for confirmation."

    @tool("propose_link_document", args_schema=ProposeLinkDocumentInput)
    async def propose_link_document_tool(
        task_key: str,
        document_query: str,
        link_reason: str = "Attached from Enterprise Document Pack for verification.",
    ) -> str:
        """Search authorized OneDrive/Laserfiche enterprise documents and propose linking the best match to a task."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        detail = await task_service.get_task_detail(db, task_key, security)
        matches = await task_service.search_linkable_documents(db, security, query=document_query, limit=5)
        if not matches:
            matches = await task_service.search_linkable_documents(db, security, query="", limit=3)
        if not matches:
            return "No authorized enterprise documents were found in OneDrive/Laserfiche collections to link."

        best = matches[0]
        prop = await task_service.create_proposal(
            db,
            proposal_type="link_document",
            requested_by=security.username,
            summary=f"Link Document '{best['title']}' → {detail.task_key}",
            payload={
                "task_id": detail.id,
                "task_key": detail.task_key,
                "task_title": detail.title,
                "document_id": best["document_id"],
                "document_title": best["title"],
                "document_source": best["source"],
                "link_reason": link_reason,
                "diffs": [
                    {"field": "Document Pack Link", "before": "Not linked", "after": f"{best['title']} ({best['source']})"}
                ],
            },
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="propose_link_document",
            tool="enterprise_document_pack",
            query=document_query,
            filters={"task_key": detail.task_key, "doc_source": best["source"]},
            hits_returned=len(matches),
            latency_ms=ms,
            note=f"Matched '{best['title']}' ({best['source']}) for {detail.task_key}",
        )
        ctx.emit_ui_block("action_approval", prop.summary, prop.model_dump(mode="json"))
        return f"Proposed linking '{best['title']}' ({best['source']}) to {detail.task_key}. Approval Card rendered."

    @tool("draft_task_reply", args_schema=DraftTaskReplyInput)
    async def draft_task_reply_tool(
        task_key: str,
        body: str,
        next_status: str | None = "waiting_confirmation",
        include_linked_docs: bool = True,
    ) -> str:
        """Draft an editable, grounded email reply for a task thread and emit an interactive Draft Reply Card for human review before sending."""
        pair = _require_db_and_sec()
        if pair is None:
            return "Access denied or database unavailable."
        db, security = pair
        t0 = time.perf_counter()
        detail = await task_service.get_task_detail(db, task_key, security)
        to_list = [detail.sender_email] if detail.sender_email else [detail.owner_email]
        cc_list = list(detail.task_email.recipients_cc) if detail.task_email else []
        subject = f"RE: {detail.task_email.subject}" if detail.task_email else f"RE: {detail.title}"
        doc_titles = [d.document_title for d in detail.linked_documents] if include_linked_docs else []

        prop = await task_service.create_proposal(
            db,
            proposal_type="reply",
            requested_by=security.username,
            summary=f"Draft Reply for {detail.task_key} → {', '.join(to_list)}",
            payload={
                "task_id": detail.id,
                "task_key": detail.task_key,
                "task_title": detail.title,
                "to": to_list,
                "cc": cc_list,
                "subject": subject,
                "body": body.strip(),
                "linked_doc_titles": doc_titles,
                "next_status": next_status,
            },
        )
        ms = (time.perf_counter() - t0) * 1000
        ctx.add_trace(
            action="draft_reply",
            tool="hitl_reply_composer",
            query=detail.task_key,
            filters={"to": to_list, "next_status": next_status},
            hits_returned=1,
            latency_ms=ms,
            note=f"Drafted reply for {detail.task_key} awaiting user send confirmation",
        )
        ctx.emit_ui_block("draft_reply", prop.summary, prop.model_dump(mode="json"))
        return (
            f"Drafted email reply ({prop.id}) for {detail.task_key} to {', '.join(to_list)}. "
            f"The user can edit the body directly on the Draft Reply Card and click 'Send Reply & Log'."
        )

    return [
        get_task_analytics_tool,
        query_tasks_tool,
        get_task_detail_tool,
        propose_task_handoff_tool,
        propose_task_update_tool,
        propose_bulk_triage_tool,
        propose_subtasks_tool,
        propose_link_document_tool,
        draft_task_reply_tool,
    ]
