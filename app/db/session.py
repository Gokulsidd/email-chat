from collections.abc import AsyncGenerator
import asyncio
import logging

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.db.base import Base

logger = logging.getLogger(__name__)
settings = get_settings()

engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def init_db(max_retries: int = 5, retry_delay_seconds: float = 1.5) -> None:
    """Ensure database tables exist on startup with short retry protection."""
    # Import models so SQLAlchemy metadata is populated before create_all.
    import app.db.models  # noqa: F401
    if settings.enable_task_management:
        import app.db.task_models  # noqa: F401

    last_error: Exception | None = None
    for attempt in range(1, max_retries + 1):
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
            logger.info("Database schema initialized successfully.")
            return
        except Exception as exc:
            last_error = exc
            logger.warning(
                "Database initialization attempt %d/%d failed: %s",
                attempt,
                max_retries,
                exc,
            )
            if attempt < max_retries:
                await asyncio.sleep(retry_delay_seconds)

    raise RuntimeError("Failed to initialize database schema.") from last_error


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
