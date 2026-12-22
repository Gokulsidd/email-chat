from typing import Any, Literal

from pydantic import BaseModel, Field


class RagRetrieveRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    mode: Literal["hybrid", "semantic", "bm25"] = Field(default="hybrid")
    sources: list[Literal["email", "doc"]] = Field(
        default_factory=lambda: ["email", "doc"],
        min_length=1,
    )
    top_k: int = Field(default=5, ge=1, le=50)
    sender: str | None = None
    recipient: str | None = None
    mailbox: str | None = None
    folder: str | None = None
    has_attachments: bool | None = None
    date_from: str | None = None
    date_to: str | None = None
    doc_source: str | None = None
    security_group_ids: list[str] | None = Field(
        default=None,
        description="Optional subset of user's authorized SG slugs or UUIDs.",
    )
    max_snippet_chars: int = Field(default=1200, ge=100, le=10000)


class RagContextItem(BaseModel):
    citation_id: str
    source_type: Literal["email", "doc"]
    source_system: str
    document_id: str
    title: str
    content_snippet: str
    score: float
    sender: str | None = None
    recipients: list[str] = Field(default_factory=list)
    sent_at: int | None = None
    attachment_names: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class RagRetrieveResponse(BaseModel):
    query: str
    mode: str
    sources_queried: list[str]
    total_candidates: int
    latency_ms: float
    contexts: list[RagContextItem]


class ChatHistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=4000)


class PriorCitationRef(BaseModel):
    citation_id: str = Field(..., min_length=1, max_length=16)
    source_type: Literal["email", "doc"]
    document_id: str = Field(..., min_length=1, max_length=128)
    title: str | None = None
    sender: str | None = None


class RagChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    mode: Literal["hybrid", "semantic", "bm25"] = Field(default="hybrid")
    sources: list[Literal["email", "doc"]] | None = None
    top_k: int = Field(default=5, ge=1, le=20)
    sender: str | None = None
    recipient: str | None = None
    mailbox: str | None = None
    folder: str | None = None
    has_attachments: bool | None = None
    date_from: str | None = None
    date_to: str | None = None
    doc_source: str | None = None
    security_group_ids: list[str] | None = Field(
        default=None,
        description="Optional subset of user's authorized SG slugs or UUIDs.",
    )
    history: list[ChatHistoryMessage] = Field(default_factory=list, max_length=20)
    previous_citations: list[PriorCitationRef] = Field(default_factory=list, max_length=20)
    enable_task_tools: bool = Field(
        default=False,
        description="Opt-in switch enabling AI Task Management OS tools & inline Generative UI blocks.",
    )


class AgentTraceStep(BaseModel):
    step: int
    action: str
    tool: str
    query: str
    filters: dict[str, Any] = Field(default_factory=dict)
    hits_returned: int = 0
    latency_ms: float = 0.0
    note: str | None = None


class RagChatResponse(BaseModel):
    question: str
    answer: str
    provider_used: str
    model_used: str
    citations: list[RagContextItem]
    agent_trace: list[AgentTraceStep]
    ui_blocks: list[dict[str, Any]] = Field(default_factory=list)
    total_latency_ms: float
