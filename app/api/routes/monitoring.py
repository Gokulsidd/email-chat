from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.logging import log_ring_handler, metrics_store
from app.db.session import get_db
from app.services.hardware_monitor import collect_hardware_snapshot
from app.services.vespa import vespa_client

router = APIRouter(prefix="/api/v1/monitor", tags=["monitoring"])


@router.get("/hardware")
async def get_hardware_usage(
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Deep nested hardware & resource telemetry across Vespa, Ollama GPU, PostgreSQL, FastAPI, and Next.js."""
    return await collect_hardware_snapshot(db)


@router.get("/metrics")
async def get_backend_metrics(
    include_dependencies: bool = Query(
        default=True,
        description="Also probe PostgreSQL and Vespa health in the same snapshot.",
    ),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Live backend HTTP metrics, uptime, per-route latency, and dependency health."""
    settings = get_settings()
    payload: dict[str, Any] = {
        "service": settings.app_name,
        "environment": settings.app_env,
        "log_level": settings.log_level,
        "log_format": settings.log_format,
        "http_metrics": metrics_store.snapshot(),
    }

    if include_dependencies:
        try:
            await db.execute(text("SELECT 1"))
            db_status = "ok"
        except Exception as exc:
            db_status = f"error: {exc}"

        vespa_health = await vespa_client.check_health()
        payload["dependencies"] = {
            "postgres": db_status,
            "vespa": vespa_health["status"],
            "vespa_latency_ms": vespa_health["latency_ms"],
        }

    return payload


@router.get("/logs")
async def get_recent_logs(
    level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] | None = Query(
        default=None,
        description="Filter recent logs by exact log level.",
    ),
    logger_contains: str | None = Query(
        default=None,
        description="Substring match on logger name (e.g. 'app.http', 'vespa', 'enron').",
    ),
    request_id: str | None = Query(
        default=None,
        description="Filter logs for a specific X-Request-ID.",
    ),
    limit: int = Query(default=50, ge=1, le=500),
) -> dict[str, Any]:
    """Inspect recent structured backend logs from the in-memory ring buffer."""
    entries = log_ring_handler.query(
        level=level,
        logger_contains=logger_contains,
        request_id=request_id,
        limit=limit,
    )
    return {
        "count": len(entries),
        "filters": {
            "level": level,
            "logger_contains": logger_contains,
            "request_id": request_id,
        },
        "entries": entries,
    }
