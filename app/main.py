import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import connectors, documents, emails, health, monitoring, rag, security, sync, tasks, vespa
from app.core.config import get_settings
from app.core.logging import RequestLoggingMiddleware, setup_logging
from app.db.session import engine, init_db
from app.services.embeddings import embedding_service
from app.services.vespa import vespa_client

settings = get_settings()
setup_logging(
    level=settings.log_level,
    log_format=settings.log_format,
    log_file=settings.log_file,
    buffer_size=settings.log_buffer_size,
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    logger.info("Starting %s (%s)...", settings.app_name, settings.app_env)
    await init_db()
    await vespa_client.start()
    warmup_task = asyncio.create_task(embedding_service.warm_up())
    yield
    if not warmup_task.done():
        warmup_task.cancel()
    logger.info("Shutting down Vespa HTTP pool and database engine...")
    await vespa_client.close()
    await engine.dispose()


app = FastAPI(
    title=settings.app_name,
    version="0.4.1",
    description="FastAPI + PostgreSQL + Vespa POC: enterprise connectors, incremental ingestion, hybrid HNSW search, Agentic AI RAG, and observability.",
    lifespan=lifespan,
)

app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(monitoring.router)
app.include_router(documents.router)
app.include_router(emails.router)
app.include_router(connectors.router)
app.include_router(vespa.router)
app.include_router(sync.router)
app.include_router(rag.router)
app.include_router(security.router)
app.include_router(tasks.router)


@app.get("/", tags=["root"])
async def root() -> dict[str, str]:
    return {
        "service": settings.app_name,
        "docs": "/docs",
        "health": "/health",
        "db_health": "/health/db",
        "vespa_health": "/health/vespa",
        "monitor_metrics": "/api/v1/monitor/metrics",
        "monitor_logs": "/api/v1/monitor/logs",
        "connectors": "/api/v1/connectors",
        "emails_stats": "/api/v1/emails/stats",
        "rag_retrieve": "/api/v1/rag/retrieve",
        "rag_chat": "/api/v1/rag/chat",
    }
