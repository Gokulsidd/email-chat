"""State definitions and request-scoped run context for the LangGraph RAG agent."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Annotated, Any, TypedDict

from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import SecurityContext
from app.schemas.rag import AgentTraceStep, PriorCitationRef, RagChatRequest, RagContextItem


class AgentGraphState(TypedDict):
    messages: Annotated[list[BaseMessage], add_messages]
    iterations: int


@dataclass
class AgentRunContext:
    """Mutable per-request context shared safely across LangGraph nodes and tools."""

    req: RagChatRequest
    db: AsyncSession | None
    security: SecurityContext | None = None
    on_event: Callable[[str, dict[str, Any]], None] | None = None
    trace: list[AgentTraceStep] = field(default_factory=list)
    collected_citations: list[RagContextItem] = field(default_factory=list)
    ui_blocks: list[dict[str, Any]] = field(default_factory=list)
    _citation_index: dict[tuple[str, str], RagContextItem] = field(default_factory=dict)
    _step_counter: int = 0

    def emit(self, event_type: str, data: dict[str, Any]) -> None:
        if self.on_event is not None:
            try:
                self.on_event(event_type, data)
            except Exception:
                pass

    def emit_ui_block(self, block_type: str, title: str, data: dict[str, Any]) -> dict[str, Any]:
        block = {
            "id": f"uib-{len(self.ui_blocks) + 1}",
            "type": block_type,
            "title": title,
            "data": data,
        }
        self.ui_blocks.append(block)
        self.emit("ui_block", block)
        return block

    def add_trace(
        self,
        *,
        action: str,
        tool: str,
        query: str,
        filters: dict[str, Any] | None = None,
        hits_returned: int = 0,
        latency_ms: float = 0.0,
        note: str | None = None,
    ) -> AgentTraceStep:
        self._step_counter += 1
        step = AgentTraceStep(
            step=self._step_counter,
            action=action,
            tool=tool,
            query=query,
            filters=filters or {},
            hits_returned=hits_returned,
            latency_ms=round(latency_ms, 2),
            note=note,
        )
        self.trace.append(step)
        self.emit("trace", step.model_dump())
        return step

    def register_citations(self, items: list[RagContextItem]) -> list[RagContextItem]:
        """Deduplicate citations across tool calls and assign stable C1..CN IDs."""
        registered: list[RagContextItem] = []
        for item in items:
            key = (item.source_type, item.document_id)
            existing = self._citation_index.get(key)
            if existing is not None:
                # If a hydrated Postgres record replaces a shorter Vespa snippet, upgrade snippet in place.
                if len(item.content_snippet) > len(existing.content_snippet):
                    existing.content_snippet = item.content_snippet
                    existing.metadata = {**(existing.metadata or {}), **(item.metadata or {})}
                registered.append(existing)
                continue

            cid = f"C{len(self.collected_citations) + 1}"
            item.citation_id = cid
            self.collected_citations.append(item)
            self._citation_index[key] = item
            registered.append(item)
        if registered:
            self.emit(
                "citations",
                {"citations": [c.model_dump() for c in self.collected_citations]},
            )
        return registered

    def resolve_prior_refs(self, requested_ids: list[str] | None) -> list[PriorCitationRef]:
        """Resolve requested [C1]/C2 IDs against previous turn citations (or return all if omitted)."""
        prior = self.req.previous_citations
        if not prior:
            return []
        if not requested_ids:
            return list(prior)
        normalized = {cid.strip().strip("[]").upper() for cid in requested_ids if cid and cid.strip()}
        matched = [ref for ref in prior if ref.citation_id.upper() in normalized]
        return matched or list(prior)
