"""Explicit ONNX query vectorization (BAAI/bge-small-en-v1.5, 384-dim) and Cross-Encoder reranking."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging
import math
from pathlib import Path
import threading
import time
from typing import Any

from cachetools import TTLCache

from app.core.config import get_settings
from app.schemas.rag import RagContextItem

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class QueryEmbeddingResult:
    vector: list[float]
    model: str
    dims: int
    l2_norm: float
    latency_ms: float
    cache_hit: bool

    @property
    def preview(self) -> list[float]:
        return [round(v, 4) for v in self.vector[:4]]


@dataclass(slots=True)
class RerankResult:
    items: list[RagContextItem]
    model: str
    input_count: int
    output_count: int
    dropped_low_relevance: int
    top_score: float | None
    latency_ms: float


class EmbeddingRerankService:
    """Thread-safe lazy ONNX embedder + cross-encoder reranker with TTL vector caching."""

    def __init__(self) -> None:
        self._embed_lock = threading.Lock()
        self._rerank_lock = threading.Lock()
        self._embed_model: Any | None = None
        self._rerank_model: Any | None = None
        self._vector_cache: TTLCache[str, list[float]] = TTLCache(maxsize=512, ttl=3600)
        self._cache_lock = threading.Lock()

    def _ensure_cache_dir(self) -> str:
        cache_dir = Path(get_settings().fastembed_cache_path)
        cache_dir.mkdir(parents=True, exist_ok=True)
        return str(cache_dir)

    def _get_embed_model(self) -> Any:
        if self._embed_model is not None:
            return self._embed_model
        with self._embed_lock:
            if self._embed_model is None:
                from fastembed import TextEmbedding

                settings = get_settings()
                cache_dir = self._ensure_cache_dir()
                started = time.perf_counter()
                logger.info(
                    "Loading fastembed query encoder %s (cache=%s)...",
                    settings.query_embedder_model,
                    cache_dir,
                )
                self._embed_model = TextEmbedding(
                    model_name=settings.query_embedder_model,
                    cache_dir=cache_dir,
                )
                logger.info(
                    "Loaded fastembed query encoder %s in %.0f ms",
                    settings.query_embedder_model,
                    (time.perf_counter() - started) * 1000,
                )
        return self._embed_model

    def _get_rerank_model(self) -> Any:
        if self._rerank_model is not None:
            return self._rerank_model
        with self._rerank_lock:
            if self._rerank_model is None:
                from fastembed.rerank.cross_encoder import TextCrossEncoder

                settings = get_settings()
                cache_dir = self._ensure_cache_dir()
                started = time.perf_counter()
                logger.info(
                    "Loading fastembed cross-encoder %s (cache=%s)...",
                    settings.reranker_model,
                    cache_dir,
                )
                self._rerank_model = TextCrossEncoder(
                    model_name=settings.reranker_model,
                    cache_dir=cache_dir,
                )
                logger.info(
                    "Loaded fastembed cross-encoder %s in %.0f ms",
                    settings.reranker_model,
                    (time.perf_counter() - started) * 1000,
                )
        return self._rerank_model

    def _embed_sync(self, text: str) -> list[float]:
        model = self._get_embed_model()
        if hasattr(model, "query_embed"):
            raw_vec = next(iter(model.query_embed(text)))
        else:
            raw_vec = next(iter(model.embed([text])))
        vec = [float(x) for x in raw_vec.tolist()]
        # Guarantee unit L2 norm for Vespa `prenormalized-angular` distance metric
        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0.0 and abs(norm - 1.0) > 1e-4:
            vec = [v / norm for v in vec]
        return vec

    async def embed_query(self, query: str) -> QueryEmbeddingResult | None:
        """Compute (or return cached) 384-dim L2-normalized vector for Vespa HNSW search."""
        settings = get_settings()
        clean = (query or "").strip()
        if not clean or settings.query_embedder_backend.lower() != "fastembed":
            return None

        cache_key = f"{settings.query_embedder_model}:{clean.lower()}"
        started = time.perf_counter()
        with self._cache_lock:
            cached = self._vector_cache.get(cache_key)
        if cached is not None:
            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            return QueryEmbeddingResult(
                vector=cached,
                model=settings.query_embedder_model,
                dims=len(cached),
                l2_norm=round(math.sqrt(sum(v * v for v in cached)), 4),
                latency_ms=latency_ms,
                cache_hit=True,
            )

        vec = await asyncio.to_thread(self._embed_sync, clean)
        with self._cache_lock:
            self._vector_cache[cache_key] = vec
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return QueryEmbeddingResult(
            vector=vec,
            model=settings.query_embedder_model,
            dims=len(vec),
            l2_norm=round(math.sqrt(sum(v * v for v in vec)), 4),
            latency_ms=latency_ms,
            cache_hit=False,
        )

    def _rerank_sync(self, query: str, docs: list[str]) -> list[float]:
        model = self._get_rerank_model()
        scores = list(model.rerank(query, docs))
        return [float(s) for s in scores]

    async def rerank(
        self,
        query: str,
        items: list[RagContextItem],
        top_k: int,
        apply_abstention_gate: bool = True,
    ) -> RerankResult:
        """Rerank Vespa candidates with a Cross-Encoder and drop low-relevance noise."""
        settings = get_settings()
        started = time.perf_counter()
        if not items or not (query or "").strip() or not settings.reranker_enabled:
            trimmed = items[:top_k]
            return RerankResult(
                items=trimmed,
                model="disabled",
                input_count=len(items),
                output_count=len(trimmed),
                dropped_low_relevance=0,
                top_score=None,
                latency_ms=0.0,
            )

        passages = [
            f"Subject/Title: {it.title}\n"
            + (f"From: {it.sender}\n" if it.sender else "")
            + (f"Attachments: {', '.join(it.attachment_names)}\n" if it.attachment_names else "")
            + (it.content_snippet or "")[:1000]
            for it in items
        ]
        scores = await asyncio.to_thread(self._rerank_sync, query.strip(), passages)

        scored_pairs = sorted(zip(scores, items), key=lambda pair: pair[0], reverse=True)
        min_score = settings.reranker_min_score
        kept: list[RagContextItem] = []
        dropped = 0
        for score, item in scored_pairs:
            if apply_abstention_gate and score < min_score:
                dropped += 1
                continue
            item.metadata = {
                **(item.metadata or {}),
                "vespa_score": round(float(item.score), 6),
                "rerank_score": round(float(score), 4),
            }
            kept.append(item)
            if len(kept) >= top_k:
                break

        top_score = round(float(scored_pairs[0][0]), 4) if scored_pairs else None
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return RerankResult(
            items=kept,
            model=settings.reranker_model,
            input_count=len(items),
            output_count=len(kept),
            dropped_low_relevance=dropped,
            top_score=top_score,
            latency_ms=latency_ms,
        )

    async def warm_up(self) -> None:
        """Background pre-load so first live user query is instant."""
        settings = get_settings()
        try:
            if settings.query_embedder_backend.lower() == "fastembed":
                await asyncio.to_thread(self._get_embed_model)
            if settings.reranker_enabled:
                await asyncio.to_thread(self._get_rerank_model)
        except Exception as exc:
            logger.warning("Background ONNX model warm-up skipped/failed: %s", exc)


embedding_service = EmbeddingRerankService()
