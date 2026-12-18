"""Automated Golden Evaluation Suite measuring Recall@5, MRR, Latency p95, and Zero-Hallucination."""

from __future__ import annotations

from dataclasses import dataclass
import math
import time
from typing import Any

from app.core.config import get_settings
from app.services.embeddings import embedding_service
from app.services.vespa import vespa_client


@dataclass(frozen=True)
class GoldenEvalCase:
    case_id: str
    category: str
    target: str  # "email" | "doc"
    query: str
    expected_title_substr: str | None  # None means zero-match abstention expected
    sender: str | None = None
    recipient: str | None = None
    has_attachments: bool | None = None
    date_from: str | None = None
    date_to: str | None = None
    doc_source: str | None = None


GOLDEN_CASES: tuple[GoldenEvalCase, ...] = (
    GoldenEvalCase(
        case_id="E01",
        category="sender_filter",
        target="email",
        query="",
        sender="Gokul",
        expected_title_substr="Project Helios",
    ),
    GoldenEvalCase(
        case_id="E02",
        category="sender_filter_enron",
        target="email",
        query="",
        sender="Muthu",
        expected_title_substr="Summer Associate Program",
    ),
    GoldenEvalCase(
        case_id="E03",
        category="recipient_and_date",
        target="email",
        query="",
        sender="Gokul",
        recipient="Priya",
        date_from="2026-12-01",
        date_to="2026-12-31",
        expected_title_substr="Q4 Budget Approval",
    ),
    GoldenEvalCase(
        case_id="E04",
        category="semantic_no_keywords",
        target="email",
        query="who did we approve to hire for the AI team and what is their compensation",
        expected_title_substr="Rohan Verma",
    ),
    GoldenEvalCase(
        case_id="E05",
        category="attachment_hybrid",
        target="email",
        query="Project Helios GPU cluster budget spreadsheet",
        has_attachments=True,
        expected_title_substr="Project Helios",
    ),
    GoldenEvalCase(
        case_id="E06",
        category="security_incident",
        target="email",
        query="December 10 staging API key exposure root cause and remediation",
        expected_title_substr="Security Postmortem",
    ),
    GoldenEvalCase(
        case_id="E07",
        category="vendor_negotiation",
        target="email",
        query="Apex Cloud multi-year renewal 18 percent discount",
        expected_title_substr="Apex Cloud Vendor Renewal",
    ),
    GoldenEvalCase(
        case_id="E08",
        category="benchmark_metrics",
        target="email",
        query="Vespa HNSW search latency dropped from 410ms to 42ms",
        expected_title_substr="Architecture Review",
    ),
    GoldenEvalCase(
        case_id="D01",
        category="onedrive_policy",
        target="doc",
        query="dual sign-off approval threshold over 50000 procurement policy",
        doc_source="onedrive",
        expected_title_substr="Procurement",
    ),
    GoldenEvalCase(
        case_id="D02",
        category="laserfiche_msa",
        target="doc",
        query="99.95 uptime SLA service credit unplanned outage",
        doc_source="laserfiche",
        expected_title_substr="Master Services Agreement",
    ),
    GoldenEvalCase(
        case_id="Z01",
        category="zero_match_abstention",
        target="email",
        query="",
        sender="ZzzNonExistentPerson999",
        expected_title_substr=None,
    ),
    GoldenEvalCase(
        case_id="Z02",
        category="date_range_exclusion",
        target="email",
        query="",
        sender="Gokul",
        date_from="2020-01-01",
        date_to="2020-12-31",
        expected_title_substr=None,
    ),
)


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return round(ordered[idx], 2)


async def run_golden_evaluation(
    modes: list[str] | None = None,
    use_reranker: bool = True,
) -> dict[str, Any]:
    """Run all 12 golden cases across requested Vespa ranking modes and compute Recall@5, MRR & p95."""
    settings = get_settings()
    active_modes = modes or ["bm25", "semantic", "hybrid"]
    started = time.perf_counter()

    mode_summaries: dict[str, Any] = {}
    detailed_results: dict[str, list[dict[str, Any]]] = {}

    for mode in active_modes:
        case_rows: list[dict[str, Any]] = []
        latencies: list[float] = []
        rr_scores: list[float] = []
        passed_count = 0

        for case in GOLDEN_CASES:
            c_start = time.perf_counter()
            query_vector: list[float] | None = None
            if case.query.strip() and mode in ("hybrid", "semantic"):
                emb = await embedding_service.embed_query(case.query)
                if emb is not None:
                    query_vector = emb.vector

            if case.target == "email":
                res = await vespa_client.search_emails(
                    query=case.query,
                    sender=case.sender,
                    recipient=case.recipient,
                    has_attachments=case.has_attachments,
                    date_from=case.date_from,
                    date_to=case.date_to,
                    limit=15 if (case.query.strip() and use_reranker) else 5,
                    ranking=mode,
                    snippet_chars=900,
                    deduplicate=True,
                    query_vector=query_vector,
                )
                hits = res.get("hits", [])
                titles = [str(h.get("subject") or "") for h in hits]
                snippets = [str(h.get("body_preview") or "") for h in hits]
            else:
                res = await vespa_client.search_documents(
                    query=case.query,
                    source=case.doc_source,
                    limit=10 if use_reranker else 5,
                    ranking=mode,
                    query_vector=query_vector,
                )
                hits = res.get("hits", [])
                titles = [str(h.get("title") or "") for h in hits]
                snippets = [str(h.get("content") or "") for h in hits]

            # Optional Cross-Encoder reranking on topic queries
            if use_reranker and case.query.strip() and len(hits) > 1:
                from app.schemas.rag import RagContextItem

                ctx_items = [
                    RagContextItem(
                        citation_id=f"C{i+1}",
                        source_type="email" if case.target == "email" else "doc",
                        source_system="eval",
                        document_id=str(h["id"]),
                        title=titles[i],
                        content_snippet=snippets[i],
                        score=float(h.get("relevance") or 0.0),
                    )
                    for i, h in enumerate(hits)
                ]
                rr_res = await embedding_service.rerank(
                    query=case.query,
                    items=ctx_items,
                    top_k=5,
                    apply_abstention_gate=False,
                )
                titles = [it.title for it in rr_res.items]
            else:
                titles = titles[:5]

            elapsed_ms = round((time.perf_counter() - c_start) * 1000, 2)
            latencies.append(elapsed_ms)

            if case.expected_title_substr is None:
                passed = len(titles) == 0
                rank_found = None
                rr = 1.0 if passed else 0.0
            else:
                needle = case.expected_title_substr.lower()
                rank_found = next(
                    (idx + 1 for idx, t in enumerate(titles) if needle in t.lower()),
                    None,
                )
                passed = rank_found is not None
                rr = round(1.0 / rank_found, 4) if rank_found else 0.0

            if passed:
                passed_count += 1
            rr_scores.append(rr)

            case_rows.append(
                {
                    "case_id": case.case_id,
                    "category": case.category,
                    "target": case.target,
                    "query": case.query or f"[filters: sender={case.sender}, recipient={case.recipient}, dates={case.date_from}..{case.date_to}]",
                    "expected": case.expected_title_substr or "<0 hits>",
                    "passed": passed,
                    "rank_found": rank_found,
                    "top_hit": titles[0] if titles else None,
                    "hits_count": len(titles),
                    "latency_ms": elapsed_ms,
                }
            )

        total_cases = len(GOLDEN_CASES)
        mode_summaries[mode] = {
            "passed": passed_count,
            "total": total_cases,
            "recall_at_5_pct": round((passed_count / total_cases) * 100, 1),
            "mrr": round(sum(rr_scores) / total_cases, 4),
            "avg_latency_ms": round(sum(latencies) / len(latencies), 2) if latencies else 0.0,
            "p95_latency_ms": _percentile(latencies, 95),
        }
        detailed_results[mode] = case_rows

    return {
        "embedding_model": settings.query_embedder_model,
        "vector_dimensions": settings.vespa_vector_dimensions,
        "vector_cell_type": "bfloat16",
        "reranker_model": settings.reranker_model if use_reranker else "disabled",
        "total_duration_ms": round((time.perf_counter() - started) * 1000, 1),
        "summary": mode_summaries,
        "cases": detailed_results,
    }
