"""LangGraph stateful tool-calling agent for conversational & hybrid vector RAG."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import json
import logging
import time
from typing import Any

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langgraph.graph import END, START, StateGraph

from app.agent.state import AgentGraphState, AgentRunContext
from app.agent.tools import build_agent_tools
from app.core.config import get_settings
from app.core.security import SecurityContext
from app.schemas.rag import RagChatRequest, RagChatResponse
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)


SYSTEM_PROMPT_TEMPLATE = """You are an Enterprise AI Assistant connected to a live Vespa hybrid vector search engine (768-dim bfloat16 BGE-base embeddings + BM25 + BGE Cross-Encoder reranking) and PostgreSQL database containing corporate emails and enterprise documents (Outlook, Exchange, OneDrive, Laserfiche, Enron).

HOW TO ACT:
1. CONVERSATION MODE (NO TOOLS): If the user simply greets you ("hi", "hello", "thanks"), makes small talk, or asks a general question that does NOT require searching emails/documents, reply naturally, warmly, and concisely WITHOUT calling any tools.
2. EMAIL / DOCUMENT SEARCH: Whenever the user asks about emails, mails, messages, people, senders, recipients, dates, attachments, topics, or enterprise documents, ALWAYS call the appropriate tool (`search_emails` and/or `search_documents`).
   - CRITICAL FOR SENDER / RECIPIENT / DATE QUERIES:
     * "any emails/mails from <Name>" -> `search_emails(sender="<Name>", query="")`
     * "emails <Sender> sent to <Recipient> in December 2026" -> `search_emails(sender="<Sender>", recipient="<Recipient>", date_from="2026-12-01", date_to="2026-12-31", query="")`
     * "emails from <Name> about <Topic>" -> pass BOTH `sender="<Name>"` AND `query="<Topic>"`.
   - FOR GENERAL TOPIC QUESTIONS (e.g. "California electricity price forecast", "budget approval", "power crisis"): ALWAYS call `search_emails` (and optionally `search_documents` in parallel). Never stop after searching only `search_documents` if it returns 0 hits — immediately call `search_emails`!
   - If a filtered search returns 0 results, you may retry ONCE with a broader query (never drop an explicit sender/recipient name to fabricate unrelated emails).
3. FOLLOW-UPS ON PREVIOUS CITATIONS: If the user says "summarize these emails", "compare them", "tell me more about [C1]", or "what did he say?", call `get_full_records` to read the complete email/document bodies from PostgreSQL before answering.
4. CORPUS INVENTORY: If the user asks how many emails/documents are indexed or what sources are connected, call `get_corpus_stats`.
5. STRICT GROUNDING & CITATIONS:
   - You MUST cite retrieved emails/documents inline using exact bracketed tags `[C1]`, `[C2]`, etc. (e.g., "The Q3 forecast rose by 12% [C1], and the vendor agreement was renewed [C2].").
   - Never fabricate emails, senders, dates, or quotes. Base every statement strictly on the tool observations returned in this run. If tools return no matching records, say so clearly and honestly.
   - Keep answers well-structured, direct, and conversational.
{prior_context_block}"""


def _build_prior_context_block(req: RagChatRequest, security: SecurityContext | None = None) -> str:
    blocks: list[str] = []
    if security is not None:
        blocks.append(
            f"\nACTIVE SECURITY SCOPE: User '{security.display_name}' ({security.username}) · "
            f"Security Groups: {', '.join(security.effective_sg_slugs)}. "
            "All tool results are strictly scoped to these Security Groups; never assume or fabricate records outside this scope."
        )
    if req.previous_citations:
        lines = [
            "\nPRIOR TURN CITATIONS (available for `get_full_records` if the user refers to them):"
        ]
        for ref in req.previous_citations:
            sender_part = f" from {ref.sender}" if ref.sender else ""
            lines.append(f"- [{ref.citation_id}] ({ref.source_type}) {ref.title or '(untitled)'}{sender_part}")
        blocks.append("\n".join(lines))
    return "\n".join(blocks)


def _create_chat_model() -> tuple[Any, str, str] | None:
    """Instantiate a LangChain tool-calling chat model matching .env provider settings."""
    settings = get_settings()
    provider, model_name, base_url, api_key = settings.resolve_llm_target()

    if provider == "ollama" and base_url:
        from langchain_ollama import ChatOllama

        llm = ChatOllama(
            model=model_name,
            base_url=base_url,
            temperature=0.2,
            num_ctx=settings.ollama_num_ctx,
        )
        return llm, "ollama", model_name

    if provider in ("groq", "openai") and api_key:
        from langchain_openai import ChatOpenAI

        llm = ChatOpenAI(
            model=model_name,
            api_key=api_key,
            base_url=base_url,
            temperature=0.2,
            timeout=60.0,
            max_retries=2,
        )
        return llm, provider, model_name

    return None


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("text"):
                parts.append(str(block["text"]))
        return "\n".join(parts).strip()
    return str(content or "").strip()


def _describe_tool_status(tool_calls: list[dict[str, Any]]) -> str:
    """Create a concise human-readable live status label for active tool calls."""
    parts: list[str] = []
    for tc in tool_calls:
        name = str(tc.get("name", ""))
        args = tc.get("args") or {}
        if name == "search_emails":
            bits: list[str] = []
            if args.get("sender"):
                bits.append(f"from {args['sender']}")
            if args.get("recipient"):
                bits.append(f"to {args['recipient']}")
            if args.get("date_from") or args.get("date_to"):
                bits.append(f"{args.get('date_from') or '..'}–{args.get('date_to') or '..'}")
            if args.get("query"):
                bits.append(f'"{str(args["query"])[:40]}"')
            parts.append("Searching emails" + (f" ({', '.join(bits)})" if bits else ""))
        elif name == "search_documents":
            q = str(args.get("query") or "").strip()
            parts.append(f'Searching enterprise docs ("{q[:40]}")' if q else "Searching enterprise documents")
        elif name == "get_full_records":
            ids = args.get("citation_ids")
            parts.append(f"Reading full records ({', '.join(ids)})" if ids else "Reading full records from PostgreSQL")
        elif name == "get_corpus_stats":
            parts.append("Checking live PostgreSQL & Vespa inventory")
        elif name == "get_task_analytics":
            parts.append("Computing live Task KPIs & analytics charts")
        elif name == "query_tasks":
            parts.append("Querying enterprise tasks & SLA status")
        elif name == "get_task_detail":
            parts.append(f"Loading task {args.get('task_key', '')} email thread & history")
        elif name in ("propose_task_handoff", "propose_task_update"):
            parts.append(f"Preparing Approval Diff Card for {args.get('task_key', 'task')}")
        elif name == "propose_bulk_triage":
            parts.append("Running AI workload-balanced bulk triage")
        elif name == "propose_subtasks":
            parts.append(f"Planning multi-team sub-tasks for {args.get('parent_task_key', 'task')}")
        elif name == "propose_link_document":
            parts.append("Matching Enterprise Document Pack files")
        elif name == "draft_task_reply":
            parts.append(f"Drafting grounded reply for {args.get('task_key', 'task')}")
        else:
            parts.append(f"Running {name}")
    return " · ".join(parts) + "..." if parts else "Running retrieval tools..."


async def run_langgraph_agent(
    req: RagChatRequest,
    db: AsyncSession | None = None,
    security: SecurityContext | None = None,
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> RagChatResponse | None:
    """Execute the LangGraph tool-calling agent. Returns None if no LangGraph LLM is configured."""
    model_bundle = _create_chat_model()
    if model_bundle is None:
        return None

    llm, provider_name, model_name = model_bundle
    settings = get_settings()
    max_iterations = max(1, settings.rag_max_tool_iterations)
    started = time.perf_counter()

    ctx = AgentRunContext(req=req, db=db, security=security, on_event=on_event)
    tools = build_agent_tools(ctx)
    task_mode_active = bool(settings.enable_task_management and req.enable_task_tools)
    task_addendum = ""
    if task_mode_active:
        from app.agent.task_tools import TASK_OS_SYSTEM_ADDENDUM, build_task_agent_tools

        tools = [*tools, *build_task_agent_tools(ctx)]
        task_addendum = TASK_OS_SYSTEM_ADDENDUM
    tool_map = {t.name: t for t in tools}
    llm_with_tools = llm.bind_tools(tools)

    async def _invoke_or_stream(runnable: Any, messages: list[BaseMessage], *, allow_token_stream: bool) -> AIMessage:
        if on_event is None:
            return await runnable.ainvoke(messages)

        merged: AIMessageChunk | None = None
        saw_tool_chunk = False
        started_writing = False

        async for chunk in runnable.astream(messages):
            if merged is None:
                merged = chunk
            else:
                merged = merged + chunk

            if getattr(chunk, "tool_call_chunks", None) or getattr(chunk, "tool_calls", None):
                saw_tool_chunk = True

            if allow_token_stream and not saw_tool_chunk:
                piece = chunk.content if isinstance(chunk.content, str) else ""
                if piece:
                    if not started_writing:
                        started_writing = True
                        ctx.emit(
                            "status",
                            {
                                "stage": "writing",
                                "label": f"Writing grounded answer ({model_name})...",
                                "model": model_name,
                            },
                        )
                    ctx.emit("token", {"delta": piece})

        if merged is None:
            return AIMessage(content="")
        return AIMessage(
            content=merged.content,
            tool_calls=getattr(merged, "tool_calls", None) or [],
            additional_kwargs=getattr(merged, "additional_kwargs", None) or {},
            response_metadata=getattr(merged, "response_metadata", None) or {},
        )

    async def agent_node(state: AgentGraphState) -> dict[str, Any]:
        step_start = time.perf_counter()
        if state["iterations"] == 0:
            ctx.emit(
                "status",
                {
                    "stage": "planning",
                    "label": f"Understanding request & planning tools ({model_name})...",
                    "model": model_name,
                },
            )
        else:
            cit_count = len(ctx.collected_citations)
            ctx.emit(
                "status",
                {
                    "stage": "thinking",
                    "label": (
                        f"Evaluating {cit_count} retrieved source(s) ({model_name})..."
                        if cit_count > 0
                        else f"Reviewing search observations ({model_name})..."
                    ),
                    "model": model_name,
                },
            )

        response: AIMessage = await _invoke_or_stream(
            llm_with_tools,
            state["messages"],
            allow_token_stream=True,
        )
        elapsed_ms = (time.perf_counter() - step_start) * 1000
        tool_calls = getattr(response, "tool_calls", None) or []

        if tool_calls:
            planned_summary = ", ".join(
                f"{tc['name']}({json.dumps(tc.get('args', {}), ensure_ascii=False)})"
                for tc in tool_calls
            )
            ctx.add_trace(
                action="agent_plan",
                tool=f"langgraph_{provider_name}",
                query=req.question,
                filters={
                    "model": model_name,
                    "iteration": state["iterations"] + 1,
                    "planned_tools": [tc["name"] for tc in tool_calls],
                },
                hits_returned=0,
                latency_ms=elapsed_ms,
                note=f"LLM planned: {planned_summary[:260]}",
            )
        else:
            action = "synthesize" if ctx.collected_citations else "direct_reply"
            ctx.add_trace(
                action=action,
                tool=provider_name,
                query=req.question,
                filters={
                    "model": model_name,
                    "citation_count": len(ctx.collected_citations),
                    "conversational_only": len(ctx.collected_citations) == 0,
                },
                hits_returned=len(ctx.collected_citations),
                latency_ms=elapsed_ms,
            )

        return {
            "messages": [response],
            "iterations": state["iterations"] + 1,
        }

    async def tools_node(state: AgentGraphState) -> dict[str, Any]:
        last_msg = state["messages"][-1]
        tool_calls = getattr(last_msg, "tool_calls", None) or []
        ctx.emit(
            "status",
            {
                "stage": "retrieving",
                "label": _describe_tool_status(tool_calls),
                "model": model_name,
            },
        )

        async def _run_one(tc: dict[str, Any]) -> ToolMessage:
            name = tc.get("name", "")
            args = tc.get("args") or {}
            tc_id = tc.get("id") or f"call_{name}"
            tool_obj = tool_map.get(name)
            if tool_obj is None:
                return ToolMessage(
                    content=f"Unknown tool '{name}'. Available tools: {list(tool_map.keys())}",
                    tool_call_id=tc_id,
                    name=name,
                )
            try:
                result = await tool_obj.ainvoke(args)
                return ToolMessage(content=str(result), tool_call_id=tc_id, name=name)
            except Exception as exc:
                logger.warning("LangGraph tool '%s' raised error: %s", name, exc)
                return ToolMessage(
                    content=f"Tool '{name}' error: {exc}. Adjust arguments or answer honestly.",
                    tool_call_id=tc_id,
                    name=name,
                )

        tool_messages = await asyncio.gather(*(_run_one(tc) for tc in tool_calls))
        return {"messages": list(tool_messages)}

    async def finalize_node(state: AgentGraphState) -> dict[str, Any]:
        step_start = time.perf_counter()
        ctx.emit(
            "status",
            {
                "stage": "writing",
                "label": f"Synthesizing final grounded answer ({model_name})...",
                "model": model_name,
            },
        )
        prompt_msgs = list(state["messages"]) + [
            HumanMessage(
                content=(
                    "You have reached the tool-call limit. Now synthesize a concise, accurate final answer "
                    "grounded strictly in the observations above with inline [C#] citations."
                )
            )
        ]
        response: AIMessage = await _invoke_or_stream(
            llm,
            prompt_msgs,
            allow_token_stream=True,
        )
        ctx.add_trace(
            action="synthesize",
            tool=provider_name,
            query=req.question,
            filters={"model": model_name, "citation_count": len(ctx.collected_citations), "capped": True},
            hits_returned=len(ctx.collected_citations),
            latency_ms=(time.perf_counter() - step_start) * 1000,
        )
        return {"messages": [response]}

    def route_after_agent(state: AgentGraphState) -> str:
        last_msg = state["messages"][-1]
        tool_calls = getattr(last_msg, "tool_calls", None) or []
        if not tool_calls:
            return END
        if state["iterations"] >= max_iterations:
            return "finalize"
        return "tools"

    builder = StateGraph(AgentGraphState)
    builder.add_node("agent", agent_node)
    builder.add_node("tools", tools_node)
    builder.add_node("finalize", finalize_node)
    builder.add_edge(START, "agent")
    builder.add_conditional_edges(
        "agent",
        route_after_agent,
        {"tools": "tools", "finalize": "finalize", END: END},
    )
    builder.add_edge("tools", "agent")
    builder.add_edge("finalize", END)
    graph = builder.compile()

    system_msg = SystemMessage(
        content=SYSTEM_PROMPT_TEMPLATE.format(
            prior_context_block=_build_prior_context_block(req, security)
        )
        + task_addendum
    )
    initial_messages: list[BaseMessage] = [system_msg]
    for turn in req.history[-8:]:
        if turn.role == "user":
            initial_messages.append(HumanMessage(content=turn.content))
        else:
            initial_messages.append(AIMessage(content=turn.content))
    initial_messages.append(HumanMessage(content=req.question))

    final_state = await graph.ainvoke({"messages": initial_messages, "iterations": 0})
    final_msg = final_state["messages"][-1]
    answer_text = _extract_text(getattr(final_msg, "content", ""))
    if not answer_text:
        answer_text = "I checked the available records, but could not generate a response. Please try rephrasing."

    total_ms = round((time.perf_counter() - started) * 1000, 2)
    logger.info(
        "LangGraph Agentic RAG completed: provider=%s model=%s citations=%d steps=%d total_ms=%.1f",
        provider_name,
        model_name,
        len(ctx.collected_citations),
        len(ctx.trace),
        total_ms,
    )
    return RagChatResponse(
        question=req.question,
        answer=answer_text,
        provider_used=provider_name,
        model_used=model_name,
        citations=ctx.collected_citations,
        agent_trace=ctx.trace,
        ui_blocks=ctx.ui_blocks,
        total_latency_ms=total_ms,
    )
