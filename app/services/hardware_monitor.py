"""Live multi-layer hardware & resource usage telemetry collector.

Collects nested, real-time compute, memory, VRAM, and storage telemetry across:
1. Docker Linux VM host (/proc/meminfo, /proc/loadavg, /proc/cpuinfo, /proc/uptime)
2. Vespa 8 Search Engine (metrics proxy :19092 -> 11 internal daemons -> per-schema & JVM pools)
3. Host Ollama LLM & GPU VRAM (/api/ps -> GPU VRAM vs RAM offload, /api/tags -> disk models)
4. PostgreSQL 16 (database size, memory settings, buffer cache hit ratio -> tables -> heap/TOAST/indexes)
5. FastAPI + LangGraph + FastEmbed API (/proc/self -> ONNX models, caches -> mounted volumes)
6. Next.js 15 Frontend Server (internal /api/health -> Node.js RSS, V8 heap, external buffers)
"""

from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import resource
import sys
import time
from typing import Any

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import log_ring_handler
from app.services.embeddings import embedding_service
from app.services.sync_manager import sync_manager

logger = logging.getLogger(__name__)

_PROCESS_START_MONO = time.monotonic()

_VESPA_DAEMON_ROLES: dict[str, tuple[str, str]] = {
    "vespa.container": ("JDisc Container + ONNX", "HTTP API, query routing, and document-side 768d BGE ONNX inference"),
    "vespa.searchnode": ("Proton Search Node", "C++ HNSW vector index, BM25 inverted index, attributes, and WAL"),
    "vespa.configserver": ("Config Server", "Cluster topology, schema compilation, and live deployment controller"),
    "vespa.distributor": ("Distributor", "Document bucket routing, feed coordination, and replica consistency"),
    "vespa.container-clustercontroller": ("Cluster Controller", "Node health state machine and disk/RAM feeding guardrails"),
    "vespa.logserver-container": ("Logserver Container", "Log aggregation HTTP container"),
    "vespa.metricsproxy-container": ("Metrics Proxy", "Internal Prometheus/JSON metrics aggregator on port 19092"),
    "vespa.logserver": ("Logserver", "Central Vespa structured log collector"),
    "vespa.slobrok": ("Slobrok", "Internal service discovery and RPC naming daemon"),
    "vespa.config-sentinel": ("Config Sentinel", "Vespa process supervisor and watchdog"),
    "vespa.logd": ("Log Daemon", "Local node log forwarder"),
}


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(val)
    except (TypeError, ValueError):
        return default


def _dir_size_and_entries(root: Path, max_entries: int = 12) -> dict[str, Any]:
    """Compute directory size, top-level child breakdown, and filesystem disk usage."""
    result: dict[str, Any] = {
        "path": str(root),
        "exists": root.exists(),
        "used_bytes": 0,
        "fs_total_bytes": 0,
        "fs_free_bytes": 0,
        "entries": [],
    }
    if not root.exists():
        return result

    try:
        st = os.statvfs(root)
        result["fs_total_bytes"] = st.f_blocks * st.f_frsize
        result["fs_free_bytes"] = st.f_bavail * st.f_frsize
    except OSError:
        pass

    entries: list[dict[str, Any]] = []
    total = 0
    try:
        for child in root.iterdir():
            child_size = 0
            file_count = 0
            is_dir = child.is_dir()
            if is_dir:
                for dirpath, _dirnames, filenames in os.walk(child):
                    for fn in filenames:
                        fp = Path(dirpath) / fn
                        try:
                            if not fp.is_symlink():
                                child_size += fp.stat().st_size
                                file_count += 1
                        except OSError:
                            continue
            else:
                try:
                    child_size = child.stat().st_size
                    file_count = 1
                except OSError:
                    child_size = 0
            total += child_size
            entries.append(
                {
                    "name": child.name,
                    "kind": "directory" if is_dir else "file",
                    "size_bytes": child_size,
                    "file_count": file_count,
                }
            )
    except OSError:
        pass

    entries.sort(key=lambda item: item["size_bytes"], reverse=True)
    result["used_bytes"] = total
    result["entries"] = entries[:max_entries]
    return result


def _collect_host_vm() -> dict[str, Any]:
    """Read Linux /proc metrics for the Docker engine VM."""
    meminfo: dict[str, int] = {}
    try:
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if ":" not in line:
                continue
            key, rest = line.split(":", 1)
            parts = rest.strip().split()
            if parts:
                val_kb = _safe_int(parts[0])
                meminfo[key.strip()] = val_kb * 1024
    except OSError:
        pass

    ram_total = meminfo.get("MemTotal", 0)
    ram_avail = meminfo.get("MemAvailable", meminfo.get("MemFree", 0))
    ram_used = max(0, ram_total - ram_avail)
    ram_cached = meminfo.get("Cached", 0) + meminfo.get("Buffers", 0)
    swap_total = meminfo.get("SwapTotal", 0)
    swap_free = meminfo.get("SwapFree", 0)
    swap_used = max(0, swap_total - swap_free)

    load_1m = load_5m = load_15m = 0.0
    try:
        load_1m, load_5m, load_15m = os.getloadavg()
    except OSError:
        pass

    uptime_sec = 0.0
    try:
        uptime_sec = _safe_float(Path("/proc/uptime").read_text(encoding="utf-8").split()[0])
    except (OSError, IndexError):
        pass

    cpu_model = "Unknown CPU"
    try:
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
            if line.lower().startswith("model name"):
                cpu_model = line.split(":", 1)[1].strip()
                break
    except OSError:
        pass

    return {
        "cpu_cores": os.cpu_count() or 1,
        "cpu_model": cpu_model,
        "load_1m": round(load_1m, 2),
        "load_5m": round(load_5m, 2),
        "load_15m": round(load_15m, 2),
        "ram_total_bytes": ram_total,
        "ram_used_bytes": ram_used,
        "ram_available_bytes": ram_avail,
        "ram_cached_bytes": ram_cached,
        "ram_utilization_pct": round((ram_used / ram_total) * 100.0, 2) if ram_total else 0.0,
        "swap_total_bytes": swap_total,
        "swap_used_bytes": swap_used,
        "uptime_seconds": round(uptime_sec, 1),
    }


def _collect_api_runtime() -> dict[str, Any]:
    """Read FastAPI process memory/CPU/FD telemetry, ONNX models, and mounted volumes."""
    settings = get_settings()
    status_map: dict[str, str] = {}
    try:
        for line in Path("/proc/self/status").read_text(encoding="utf-8").splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                status_map[k.strip()] = v.strip()
    except OSError:
        pass

    def _kb_field(name: str) -> int:
        raw = status_map.get(name, "0").split()
        return _safe_int(raw[0]) * 1024 if raw else 0

    rss_bytes = _kb_field("VmRSS")
    vms_bytes = _kb_field("VmSize")
    peak_rss_bytes = _kb_field("VmHWM")
    threads = _safe_int(status_map.get("Threads", "1"))

    open_fds = 0
    try:
        open_fds = len(os.listdir("/proc/self/fd"))
    except OSError:
        pass

    rusage = resource.getrusage(resource.RUSAGE_SELF)
    if rss_bytes == 0 and rusage.ru_maxrss > 0:
        rss_bytes = int(rusage.ru_maxrss) * 1024

    embed_loaded = embedding_service._embed_model is not None
    rerank_loaded = embedding_service._rerank_model is not None
    with embedding_service._cache_lock:
        cache_entries = len(embedding_service._vector_cache)
        cache_maxsize = embedding_service._vector_cache.maxsize

    with log_ring_handler._lock:
        log_entries = len(log_ring_handler._entries)
        log_capacity = log_ring_handler._entries.maxlen or 0

    sync_st = sync_manager.state
    sync_state_label = "running" if sync_st.running else sync_st.mode

    model_cache_vol = _dir_size_and_entries(Path(settings.fastembed_cache_path))
    enron_vol = _dir_size_and_entries(Path(settings.enron_csv_path).parent)

    return {
        "status": "ok",
        "container": "vespa-poc-api",
        "pid": os.getpid(),
        "python_version": sys.version.split()[0],
        "rss_bytes": rss_bytes,
        "vms_bytes": vms_bytes,
        "peak_rss_bytes": peak_rss_bytes,
        "threads": threads,
        "open_fds": open_fds,
        "cpu_user_sec": round(rusage.ru_utime, 2),
        "cpu_sys_sec": round(rusage.ru_stime, 2),
        "uptime_seconds": round(time.monotonic() - _PROCESS_START_MONO, 1),
        "subsystems": {
            "query_embedder": {
                "model": settings.query_embedder_model,
                "dims": settings.vespa_vector_dimensions,
                "loaded": embed_loaded,
                "cache_entries": cache_entries,
                "cache_maxsize": cache_maxsize,
            },
            "cross_encoder": {
                "model": settings.reranker_model,
                "loaded": rerank_loaded,
            },
            "log_ring_buffer": {
                "entries": log_entries,
                "capacity": log_capacity,
            },
            "sync_worker": {
                "state": sync_state_label,
                "concurrency": sync_st.concurrency,
                "total_synced_session": sync_st.emails_synced + sync_st.docs_synced,
            },
        },
        "volumes": [
            {"id": "model_cache", "label": "FastEmbed ONNX Model Cache", **model_cache_vol},
            {"id": "enron_data", "label": "Enron Dataset Staging Volume", **enron_vol},
        ],
    }


async def _collect_vespa_metrics(client: httpx.AsyncClient) -> dict[str, Any]:
    """Query Vespa metrics-proxy (:19092) for all 11 daemons, Proton schemas, and JVM pools."""
    settings = get_settings()
    # Derive metrics proxy URL from vespa_url host (e.g. http://vespa:8080 -> http://vespa:19092)
    vespa_host = settings.vespa_url.split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
    metrics_url = f"http://{vespa_host}:19092/metrics/v2/values"

    started = time.perf_counter()
    try:
        resp = await client.get(metrics_url, timeout=5.0)
        resp.raise_for_status()
        raw = resp.json()
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
    except Exception as exc:
        return {
            "status": f"error: {exc}",
            "container": "vespa-poc-vespa",
            "latency_ms": round((time.perf_counter() - started) * 1000.0, 2),
            "total_rss_bytes": 0,
            "total_virt_bytes": 0,
            "total_cpu_pct": 0.0,
            "total_disk_bytes": 0,
            "total_wal_bytes": 0,
            "guardrails": {},
            "daemons": [],
            "schemas": [],
            "threadpools": [],
            "gc": [],
            "query_stats": {},
        }

    nodes = raw.get("nodes", [])
    services = nodes[0].get("services", []) if nodes else []

    daemons: list[dict[str, Any]] = []
    schemas: list[dict[str, Any]] = []
    threadpools: list[dict[str, Any]] = []
    gc_stats: list[dict[str, Any]] = []
    query_stats: dict[str, Any] = {
        "qps": 0.0,
        "avg_latency_ms": 0.0,
        "p95_latency_ms": 0.0,
        "feed_ops_rate": 0.0,
    }
    guardrails: dict[str, Any] = {
        "max_memory_utilization_pct": 0.0,
        "max_disk_utilization_pct": 0.0,
        "proton_memory_pct": 0.0,
        "proton_disk_pct": 0.0,
        "feeding_blocked": False,
        "nodes_above_limit": 0,
    }

    total_rss = 0
    total_virt = 0
    total_cpu_util = 0.0
    total_docdb_disk = 0
    total_wal_disk = 0

    for svc in services:
        svc_name = svc.get("name", "unknown")
        svc_status = svc.get("status", {}).get("code", "unknown")
        rss = 0
        virt = 0
        cpu_cores_pct = 0.0
        cpu_util_pct = 0.0
        heap_free: int | None = None

        for metric in svc.get("metrics", []):
            dims = metric.get("dimensions", {})
            vals = metric.get("values", {})

            if "memory_rss" in vals:
                rss = _safe_int(vals.get("memory_rss"))
                virt = _safe_int(vals.get("memory_virt"))
                cpu_cores_pct = round(_safe_float(vals.get("cpu")), 2)
                cpu_util_pct = round(_safe_float(vals.get("cpu_util")), 2)

            if "mem.heap.free.average" in vals:
                heap_free = _safe_int(vals.get("mem.heap.free.average"))

            # Cluster controller guardrails
            if svc_name == "vespa.container-clustercontroller":
                if "cluster-controller.resource_usage.max_memory_utilization.last" in vals:
                    guardrails["max_memory_utilization_pct"] = round(
                        _safe_float(vals["cluster-controller.resource_usage.max_memory_utilization.last"]) * 100.0,
                        2,
                    )
                if "cluster-controller.resource_usage.max_disk_utilization.last" in vals:
                    guardrails["max_disk_utilization_pct"] = round(
                        _safe_float(vals["cluster-controller.resource_usage.max_disk_utilization.last"]) * 100.0,
                        2,
                    )
                if "cluster-controller.resource_usage.nodes_above_limit.last" in vals:
                    guardrails["nodes_above_limit"] = _safe_int(
                        vals["cluster-controller.resource_usage.nodes_above_limit.last"]
                    )

            # Search node Proton resource usage & per-schema breakdown
            if svc_name == "vespa.searchnode":
                if "content.proton.resource_usage.memory.average" in vals:
                    guardrails["proton_memory_pct"] = round(
                        _safe_float(vals["content.proton.resource_usage.memory.average"]) * 100.0, 2
                    )
                if "content.proton.resource_usage.disk.average" in vals:
                    guardrails["proton_disk_pct"] = round(
                        _safe_float(vals["content.proton.resource_usage.disk.average"]) * 100.0, 2
                    )
                if "content.proton.resource_usage.feeding_blocked.last" in vals:
                    guardrails["feeding_blocked"] = bool(
                        _safe_int(vals["content.proton.resource_usage.feeding_blocked.last"])
                    )
                if "documenttype" in dims and "rankProfile" not in dims:
                    doc_type = str(dims["documenttype"])
                    alloc_ram = _safe_int(vals.get("content.proton.documentdb.memory_usage.allocated_bytes.last"))
                    disk_b = _safe_int(vals.get("content.proton.documentdb.disk_usage.last"))
                    wal_b = _safe_int(vals.get("content.proton.transactionlog.disk_usage.last"))
                    total_docdb_disk += disk_b
                    total_wal_disk += wal_b
                    schemas.append(
                        {
                            "schema": doc_type,
                            "active_docs": _safe_int(vals.get("content.proton.documentdb.documents.active.last")),
                            "ready_docs": _safe_int(vals.get("content.proton.documentdb.documents.ready.last")),
                            "total_docs": _safe_int(vals.get("content.proton.documentdb.documents.total.last")),
                            "allocated_ram_bytes": alloc_ram,
                            "disk_bytes": disk_b,
                            "wal_bytes": wal_b,
                            "docs_matched_rate": round(
                                _safe_float(vals.get("content.proton.documentdb.matching.docs_matched.rate")), 2
                            ),
                            "tensor_spec": f"tensor<bfloat16>(x[{settings.vespa_vector_dimensions}])",
                            "paged_fields": (
                                ["source_file", "message_id", "mailbox", "folder", "recipients"]
                                if doc_type == "email"
                                else ["source", "external_id"]
                            ),
                        }
                    )

            # Container JVM threadpools, GC, and query/feed stats
            if svc_name == "vespa.container":
                if "threadpool" in dims and "jdisc.thread_pool.size.max" in vals:
                    threadpools.append(
                        {
                            "name": str(dims["threadpool"]),
                            "active_threads": round(_safe_float(vals.get("serverActiveThreads.average")), 2),
                            "max_threads": _safe_int(vals.get("jdisc.thread_pool.size.max")),
                            "queue_max": _safe_int(vals.get("jdisc.thread_pool.work_queue.size.max")),
                            "queue_capacity": _safe_int(vals.get("jdisc.thread_pool.work_queue.capacity.max")),
                        }
                    )
                if "gcName" in dims and "jdisc.gc.ms.average" in vals:
                    gc_stats.append(
                        {
                            "collector": str(dims["gcName"]),
                            "avg_ms": round(_safe_float(vals.get("jdisc.gc.ms.average")), 2),
                            "max_ms": round(_safe_float(vals.get("jdisc.gc.ms.max")), 2),
                        }
                    )
                if dims.get("chain") == "vespa" and "queries.rate" in vals:
                    query_stats["qps"] = round(_safe_float(vals.get("queries.rate")), 3)
                    query_stats["avg_latency_ms"] = round(_safe_float(vals.get("query_latency.average")), 2)
                    query_stats["p95_latency_ms"] = round(_safe_float(vals.get("query_latency.95percentile")), 2)
                if dims.get("api") == "documentV1" and "feed.operations.rate" in vals:
                    query_stats["feed_ops_rate"] = round(
                        query_stats["feed_ops_rate"] + _safe_float(vals.get("feed.operations.rate")), 2
                    )

        total_rss += rss
        total_virt += virt
        total_cpu_util += cpu_util_pct

        short_label, role_desc = _VESPA_DAEMON_ROLES.get(
            svc_name, (svc_name, "Internal Vespa service daemon")
        )
        daemons.append(
            {
                "name": svc_name,
                "label": short_label,
                "role": role_desc,
                "status": svc_status,
                "rss_bytes": rss,
                "virt_bytes": virt,
                "cpu_cores_pct": cpu_cores_pct,
                "cpu_util_pct": cpu_util_pct,
                "heap_free_bytes": heap_free,
            }
        )

    daemons.sort(key=lambda item: item["rss_bytes"], reverse=True)
    schemas.sort(key=lambda item: item["allocated_ram_bytes"], reverse=True)
    threadpools.sort(key=lambda item: item["max_threads"], reverse=True)

    return {
        "status": "ok",
        "container": "vespa-poc-vespa",
        "latency_ms": latency_ms,
        "total_rss_bytes": total_rss,
        "total_virt_bytes": total_virt,
        "total_cpu_pct": round(total_cpu_util, 2),
        "total_disk_bytes": total_docdb_disk,
        "total_wal_bytes": total_wal_disk,
        "guardrails": guardrails,
        "daemons": daemons,
        "schemas": schemas,
        "threadpools": threadpools,
        "gc": gc_stats,
        "query_stats": query_stats,
    }


async def _collect_ollama_metrics(client: httpx.AsyncClient) -> dict[str, Any]:
    """Query host Ollama /api/ps & /api/tags, or report Cloud API mode cleanly when using Groq/OpenAI/Gemini."""
    settings = get_settings()
    provider, active_model, active_base_url, _ = settings.resolve_llm_target()

    if provider in ("groq", "openai", "gemini") and not (settings.ollama_base_url or "").strip():
        return {
            "status": "ok",
            "base_url": active_base_url or f"cloud://{provider}",
            "configured_model": f"{provider} · {active_model} (cloud API, 0 local VRAM)",
            "latency_ms": 0.0,
            "total_vram_bytes": 0,
            "total_ram_offload_bytes": 0,
            "total_loaded_bytes": 0,
            "gpu_offload_pct": 0.0,
            "total_disk_models_bytes": 0,
            "loaded_models": [],
            "installed_models": [],
        }

    base_url = (settings.ollama_base_url or "http://host.docker.internal:11434").rstrip("/")
    started = time.perf_counter()

    try:
        ps_resp, tags_resp = await asyncio.gather(
            client.get(f"{base_url}/api/ps", timeout=4.0),
            client.get(f"{base_url}/api/tags", timeout=4.0),
        )
        ps_resp.raise_for_status()
        tags_resp.raise_for_status()
        ps_data = ps_resp.json()
        tags_data = tags_resp.json()
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
    except Exception as exc:
        return {
            "status": f"unreachable: {exc}",
            "base_url": base_url,
            "configured_model": settings.ollama_model,
            "latency_ms": round((time.perf_counter() - started) * 1000.0, 2),
            "total_vram_bytes": 0,
            "total_ram_offload_bytes": 0,
            "total_loaded_bytes": 0,
            "gpu_offload_pct": 0.0,
            "total_disk_models_bytes": 0,
            "loaded_models": [],
            "installed_models": [],
        }

    loaded_models: list[dict[str, Any]] = []
    loaded_names: set[str] = set()
    total_vram = 0
    total_ram_offload = 0
    total_loaded = 0

    for m in ps_data.get("models", []):
        name = str(m.get("name") or m.get("model") or "unknown")
        loaded_names.add(name)
        size_b = _safe_int(m.get("size"))
        vram_b = _safe_int(m.get("size_vram"))
        ram_b = max(0, size_b - vram_b)
        gpu_pct = round((vram_b / size_b) * 100.0, 1) if size_b else 0.0
        details = m.get("details") or {}
        total_vram += vram_b
        total_ram_offload += ram_b
        total_loaded += size_b
        loaded_models.append(
            {
                "name": name,
                "size_bytes": size_b,
                "vram_bytes": vram_b,
                "ram_offload_bytes": ram_b,
                "gpu_pct": gpu_pct,
                "cpu_pct": round(100.0 - gpu_pct, 1),
                "parameter_size": details.get("parameter_size", ""),
                "quantization": details.get("quantization_level", ""),
                "family": details.get("family", ""),
                "context_length": _safe_int(m.get("context_length")),
                "runner": m.get("runner", "llamacpp"),
                "expires_at": m.get("expires_at"),
            }
        )

    installed_models: list[dict[str, Any]] = []
    total_disk = 0
    for m in tags_data.get("models", []):
        name = str(m.get("name") or m.get("model") or "unknown")
        size_b = _safe_int(m.get("size"))
        details = m.get("details") or {}
        total_disk += size_b
        installed_models.append(
            {
                "name": name,
                "size_bytes": size_b,
                "family": details.get("family", ""),
                "parameter_size": details.get("parameter_size", ""),
                "quantization": details.get("quantization_level", ""),
                "is_loaded": name in loaded_names,
                "is_active_config": name == settings.ollama_model,
            }
        )
    installed_models.sort(key=lambda item: (not item["is_loaded"], not item["is_active_config"], -item["size_bytes"]))

    return {
        "status": "ok",
        "base_url": base_url,
        "configured_model": settings.ollama_model,
        "latency_ms": latency_ms,
        "total_vram_bytes": total_vram,
        "total_ram_offload_bytes": total_ram_offload,
        "total_loaded_bytes": total_loaded,
        "gpu_offload_pct": round((total_vram / total_loaded) * 100.0, 1) if total_loaded else 0.0,
        "total_disk_models_bytes": total_disk,
        "loaded_models": loaded_models,
        "installed_models": installed_models,
    }


async def _collect_postgres_metrics(db: AsyncSession) -> dict[str, Any]:
    """Collect nested PostgreSQL storage, buffer cache, activity, tables, and indexes."""
    started = time.perf_counter()
    try:
        meta_row = (
            await db.execute(
                text(
                    """
                    SELECT
                        current_database() AS db_name,
                        pg_database_size(current_database()) AS db_size_bytes,
                        current_setting('server_version') AS server_version,
                        current_setting('shared_buffers') AS shared_buffers,
                        current_setting('work_mem') AS work_mem,
                        current_setting('effective_cache_size') AS effective_cache_size,
                        current_setting('maintenance_work_mem') AS maintenance_work_mem,
                        current_setting('max_connections')::int AS max_connections
                    """
                )
            )
        ).mappings().one()

        db_stat = (
            await db.execute(
                text(
                    """
                    SELECT
                        COALESCE(blks_hit, 0) AS blks_hit,
                        COALESCE(blks_read, 0) AS blks_read,
                        COALESCE(xact_commit, 0) AS xact_commit,
                        COALESCE(xact_rollback, 0) AS xact_rollback,
                        COALESCE(temp_bytes, 0) AS temp_bytes,
                        COALESCE(numbackends, 0) AS numbackends
                    FROM pg_stat_database
                    WHERE datname = current_database()
                    """
                )
            )
        ).mappings().one()

        conn_rows = (
            await db.execute(
                text(
                    """
                    SELECT COALESCE(state, 'other') AS state, COUNT(*) AS cnt
                    FROM pg_stat_activity
                    WHERE datname = current_database()
                    GROUP BY COALESCE(state, 'other')
                    """
                )
            )
        ).mappings().all()

        table_rows = (
            await db.execute(
                text(
                    """
                    SELECT
                        c.relname AS table_name,
                        pg_total_relation_size(c.oid) AS total_bytes,
                        pg_relation_size(c.oid) AS heap_bytes,
                        GREATEST(0, pg_total_relation_size(c.oid) - pg_relation_size(c.oid) - pg_indexes_size(c.oid)) AS toast_bytes,
                        pg_indexes_size(c.oid) AS index_bytes,
                        COALESCE(s.n_live_tup, 0) AS live_rows,
                        COALESCE(s.n_dead_tup, 0) AS dead_rows,
                        COALESCE(s.seq_scan, 0) AS seq_scans,
                        COALESCE(s.idx_scan, 0) AS idx_scans
                    FROM pg_class c
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
                    WHERE n.nspname = 'public' AND c.relkind = 'r'
                    ORDER BY pg_total_relation_size(c.oid) DESC
                    """
                )
            )
        ).mappings().all()

        index_rows = (
            await db.execute(
                text(
                    """
                    SELECT
                        t.relname AS table_name,
                        i.relname AS index_name,
                        pg_relation_size(i.oid) AS size_bytes,
                        COALESCE(s.idx_scan, 0) AS idx_scans
                    FROM pg_index ix
                    JOIN pg_class t ON t.oid = ix.indrelid
                    JOIN pg_class i ON i.oid = ix.indexrelid
                    JOIN pg_namespace n ON n.oid = t.relnamespace
                    LEFT JOIN pg_stat_user_indexes s ON s.indexrelid = i.oid
                    WHERE n.nspname = 'public'
                    ORDER BY pg_relation_size(i.oid) DESC
                    """
                )
            )
        ).mappings().all()

        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
    except Exception as exc:
        return {
            "status": f"error: {exc}",
            "container": "vespa-poc-db",
            "latency_ms": round((time.perf_counter() - started) * 1000.0, 2),
            "database_name": "",
            "db_size_bytes": 0,
            "server_version": "",
            "memory_config": {},
            "activity": {},
            "tables": [],
        }

    indexes_by_table: dict[str, list[dict[str, Any]]] = {}
    for ix in index_rows:
        tname = str(ix["table_name"])
        indexes_by_table.setdefault(tname, []).append(
            {
                "index_name": str(ix["index_name"]),
                "size_bytes": _safe_int(ix["size_bytes"]),
                "idx_scans": _safe_int(ix["idx_scans"]),
            }
        )

    conn_map = {str(r["state"]): _safe_int(r["cnt"]) for r in conn_rows}
    blks_hit = _safe_int(db_stat["blks_hit"])
    blks_read = _safe_int(db_stat["blks_read"])
    hit_ratio = round((blks_hit / (blks_hit + blks_read)) * 100.0, 2) if (blks_hit + blks_read) > 0 else 100.0

    tables: list[dict[str, Any]] = []
    for row in table_rows:
        tname = str(row["table_name"])
        tables.append(
            {
                "table_name": tname,
                "total_bytes": _safe_int(row["total_bytes"]),
                "heap_bytes": _safe_int(row["heap_bytes"]),
                "toast_bytes": _safe_int(row["toast_bytes"]),
                "index_bytes": _safe_int(row["index_bytes"]),
                "live_rows": _safe_int(row["live_rows"]),
                "dead_rows": _safe_int(row["dead_rows"]),
                "seq_scans": _safe_int(row["seq_scans"]),
                "idx_scans": _safe_int(row["idx_scans"]),
                "indexes": indexes_by_table.get(tname, []),
            }
        )

    return {
        "status": "ok",
        "container": "vespa-poc-db",
        "latency_ms": latency_ms,
        "database_name": str(meta_row["db_name"]),
        "db_size_bytes": _safe_int(meta_row["db_size_bytes"]),
        "server_version": str(meta_row["server_version"]),
        "memory_config": {
            "shared_buffers": str(meta_row["shared_buffers"]),
            "work_mem": str(meta_row["work_mem"]),
            "effective_cache_size": str(meta_row["effective_cache_size"]),
            "maintenance_work_mem": str(meta_row["maintenance_work_mem"]),
            "max_connections": _safe_int(meta_row["max_connections"]),
        },
        "activity": {
            "active_connections": conn_map.get("active", 0),
            "idle_connections": conn_map.get("idle", 0),
            "total_connections": _safe_int(db_stat["numbackends"]),
            "cache_hit_ratio_pct": hit_ratio,
            "blks_hit": blks_hit,
            "blks_read": blks_read,
            "xact_commit": _safe_int(db_stat["xact_commit"]),
            "xact_rollback": _safe_int(db_stat["xact_rollback"]),
            "temp_bytes": _safe_int(db_stat["temp_bytes"]),
        },
        "tables": tables,
    }


async def _collect_frontend_metrics(client: httpx.AsyncClient) -> dict[str, Any]:
    """Query internal Next.js /api/health endpoint for Node.js V8 heap & RSS stats."""
    frontend_url = os.getenv("INTERNAL_FRONTEND_URL", "http://frontend:3000").rstrip("/")
    started = time.perf_counter()
    try:
        resp = await client.get(f"{frontend_url}/api/health", timeout=3.0)
        resp.raise_for_status()
        data = resp.json()
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
    except Exception as exc:
        return {
            "status": f"unreachable: {exc}",
            "container": "vespa-poc-frontend",
            "latency_ms": round((time.perf_counter() - started) * 1000.0, 2),
            "node_version": "",
            "uptime_seconds": 0.0,
            "memory": {
                "rss_bytes": 0,
                "heap_used_bytes": 0,
                "heap_total_bytes": 0,
                "external_bytes": 0,
                "array_buffers_bytes": 0,
            },
            "cpu": {"user_ms": 0.0, "system_ms": 0.0},
        }

    rt = data.get("runtime") or {}
    mem = rt.get("memory") or {}
    cpu = rt.get("cpu") or {}
    return {
        "status": "ok",
        "container": "vespa-poc-frontend",
        "latency_ms": latency_ms,
        "node_version": str(rt.get("nodeVersion", "")),
        "uptime_seconds": round(_safe_float(rt.get("uptimeSeconds")), 1),
        "memory": {
            "rss_bytes": _safe_int(mem.get("rssBytes")),
            "heap_used_bytes": _safe_int(mem.get("heapUsedBytes")),
            "heap_total_bytes": _safe_int(mem.get("heapTotalBytes")),
            "external_bytes": _safe_int(mem.get("externalBytes")),
            "array_buffers_bytes": _safe_int(mem.get("arrayBuffersBytes")),
        },
        "cpu": {
            "user_ms": round(_safe_float(cpu.get("userMs")), 2),
            "system_ms": round(_safe_float(cpu.get("systemMs")), 2),
        },
    }


def _parse_pg_size_bytes(raw: str) -> int:
    """Parse PostgreSQL size strings like '128MB' or '4GB' into bytes."""
    s = (raw or "").strip().upper()
    units = [("TB", 1024**4), ("GB", 1024**3), ("MB", 1024**2), ("KB", 1024), ("B", 1)]
    for suffix, mult in units:
        if s.endswith(suffix):
            return int(_safe_float(s[: -len(suffix)].strip()) * mult)
    return 0


def _build_capacity_projections(vespa: dict[str, Any], postgres: dict[str, Any]) -> dict[str, Any]:
    """Compute live observed per-email bytes and projections for 100k / 500k / 1M emails."""
    email_schema = next((s for s in vespa.get("schemas", []) if s.get("schema") == "email"), None)
    pg_email_tbl = next((t for t in postgres.get("tables", []) if t.get("table_name") == "emails"), None)

    active_vespa = _safe_int(email_schema.get("active_docs")) if email_schema else 0
    vespa_ram_per_email = (
        round(_safe_int(email_schema.get("allocated_ram_bytes")) / active_vespa, 1)
        if email_schema and active_vespa > 0
        else 0.0
    )
    vespa_disk_per_email = (
        round(_safe_int(email_schema.get("disk_bytes")) / active_vespa, 1)
        if email_schema and active_vespa > 0
        else 0.0
    )

    pg_rows = _safe_int(pg_email_tbl.get("live_rows")) if pg_email_tbl else 0
    pg_disk_per_email = (
        round(_safe_int(pg_email_tbl.get("total_bytes")) / pg_rows, 1)
        if pg_email_tbl and pg_rows > 0
        else 0.0
    )

    # Fixed baseline overhead: Vespa container JVM + config + API + Frontend
    base_fixed_ram = 2_800_000_000  # ~2.8 GB base services
    tiers = []
    for target in (100_000, 500_000, 1_000_000):
        tiers.append(
            {
                "emails": target,
                "vespa_index_ram_bytes": int(vespa_ram_per_email * target),
                "total_ram_estimate_bytes": int(base_fixed_ram + vespa_ram_per_email * target),
                "vespa_disk_bytes": int(vespa_disk_per_email * target),
                "postgres_disk_bytes": int(pg_disk_per_email * target),
            }
        )

    return {
        "observed_vespa_emails": active_vespa,
        "observed_postgres_emails": pg_rows,
        "vespa_ram_bytes_per_email": vespa_ram_per_email,
        "vespa_disk_bytes_per_email": vespa_disk_per_email,
        "postgres_disk_bytes_per_email": pg_disk_per_email,
        "tiers": tiers,
    }


async def collect_hardware_snapshot(db: AsyncSession) -> dict[str, Any]:
    """Gather a complete, live nested hardware & resource snapshot across the entire stack."""
    started = time.perf_counter()

    host_vm = _collect_host_vm()
    api_rt = _collect_api_runtime()

    async with httpx.AsyncClient() as client:
        vespa, ollama, postgres, frontend = await asyncio.gather(
            _collect_vespa_metrics(client),
            _collect_ollama_metrics(client),
            _collect_postgres_metrics(db),
            _collect_frontend_metrics(client),
        )

    pg_shared_buf = _parse_pg_size_bytes(postgres.get("memory_config", {}).get("shared_buffers", "128MB"))
    api_vol_disk = sum(_safe_int(v.get("used_bytes")) for v in api_rt.get("volumes", []))

    vespa_ram = _safe_int(vespa.get("total_rss_bytes"))
    api_ram = _safe_int(api_rt.get("rss_bytes"))
    frontend_ram = _safe_int(frontend.get("memory", {}).get("rss_bytes"))
    ollama_ram = _safe_int(ollama.get("total_ram_offload_bytes"))
    ollama_vram = _safe_int(ollama.get("total_vram_bytes"))

    project_ram_bytes = vespa_ram + api_ram + frontend_ram + ollama_ram + pg_shared_buf
    vespa_disk_total = _safe_int(vespa.get("total_disk_bytes")) + _safe_int(vespa.get("total_wal_bytes"))
    pg_disk_total = _safe_int(postgres.get("db_size_bytes"))
    ollama_disk_total = _safe_int(ollama.get("total_disk_models_bytes"))
    project_disk_bytes = vespa_disk_total + pg_disk_total + api_vol_disk + ollama_disk_total

    statuses = [
        vespa.get("status") == "ok",
        ollama.get("status") == "ok",
        postgres.get("status") == "ok",
        api_rt.get("status") == "ok",
        frontend.get("status") == "ok",
    ]

    vm_total = _safe_int(host_vm.get("ram_total_bytes"))
    ram_share_pct = round((project_ram_bytes / vm_total) * 100.0, 2) if vm_total else 0.0

    breakdown = [
        {
            "id": "vespa",
            "label": "Vespa 8 Search Engine",
            "container": "vespa-poc-vespa",
            "ram_bytes": vespa_ram,
            "vram_bytes": 0,
            "disk_bytes": vespa_disk_total,
            "cpu_pct": _safe_float(vespa.get("total_cpu_pct")),
            "status": vespa.get("status"),
        },
        {
            "id": "ollama",
            "label": "Ollama LLM Runtime (Host GPU)",
            "container": "host.docker.internal:11434",
            "ram_bytes": ollama_ram,
            "vram_bytes": ollama_vram,
            "disk_bytes": ollama_disk_total,
            "cpu_pct": 0.0,
            "status": ollama.get("status"),
        },
        {
            "id": "api",
            "label": "FastAPI + LangGraph + FastEmbed",
            "container": "vespa-poc-api",
            "ram_bytes": api_ram,
            "vram_bytes": 0,
            "disk_bytes": api_vol_disk,
            "cpu_pct": 0.0,
            "status": api_rt.get("status"),
        },
        {
            "id": "postgres",
            "label": "PostgreSQL 16 Database",
            "container": "vespa-poc-db",
            "ram_bytes": pg_shared_buf,
            "vram_bytes": 0,
            "disk_bytes": pg_disk_total,
            "cpu_pct": 0.0,
            "status": postgres.get("status"),
        },
        {
            "id": "frontend",
            "label": "Next.js 15 Enterprise UI",
            "container": "vespa-poc-frontend",
            "ram_bytes": frontend_ram,
            "vram_bytes": 0,
            "disk_bytes": 0,
            "cpu_pct": 0.0,
            "status": frontend.get("status"),
        },
    ]

    return {
        "collected_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "collection_ms": round((time.perf_counter() - started) * 1000.0, 2),
        "host_vm": host_vm,
        "summary": {
            "project_ram_bytes": project_ram_bytes,
            "project_vram_bytes": ollama_vram,
            "project_disk_bytes": project_disk_bytes,
            "ram_share_of_vm_pct": ram_share_pct,
            "healthy_services": sum(1 for ok in statuses if ok),
            "total_services": len(statuses),
            "breakdown": breakdown,
        },
        "services": {
            "vespa": vespa,
            "ollama": ollama,
            "postgres": postgres,
            "api": api_rt,
            "frontend": frontend,
        },
        "capacity_projections": _build_capacity_projections(vespa, postgres),
    }
