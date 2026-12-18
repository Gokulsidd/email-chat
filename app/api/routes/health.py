import time

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db
from app.schemas.document import DbHealthResponse, HealthResponse, VespaHealthResponse
from app.services.vespa import vespa_client

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        environment=settings.app_env,
        vespa_url_configured=settings.vespa_url,
    )


@router.get("/health/db", response_model=DbHealthResponse)
async def db_health_check(db: AsyncSession = Depends(get_db)) -> DbHealthResponse:
    started = time.perf_counter()
    try:
        result = await db.execute(text("SELECT current_database(), version()"))
        db_name, pg_version = result.one()
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        return DbHealthResponse(
            status="ok",
            database=db_name,
            postgres_version=pg_version,
            latency_ms=latency_ms,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"PostgreSQL connectivity check failed: {exc}",
        ) from exc


@router.get("/health/vespa", response_model=VespaHealthResponse)
async def vespa_health_check() -> VespaHealthResponse:
    result = await vespa_client.check_health()
    if result["status"] != "ok":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=result,
        )
    return VespaHealthResponse(**result)
