"""Structured logging, correlation request IDs, secret redaction, and in-memory monitoring."""

from collections import defaultdict, deque
from contextvars import ContextVar
from datetime import datetime, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
import re
import sys
import threading
import time
from typing import Any
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")

SECRET_REDACT_RE = re.compile(
    r"(?i)((?:api[_-]?key|password|secret|authorization|bearer|token|[?&]key)\s*[:=]\s*['\"]?)([^\s,'\"&}]+)"
)
RAW_KEY_RE = re.compile(
    r"\b(?:AQ\.[A-Za-z0-9._-]{16,}|AIza[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9_-]{20,})\b"
)


def _redact(text: str) -> str:
    masked = SECRET_REDACT_RE.sub(r"\1***REDACTED***", text)
    return RAW_KEY_RE.sub("***REDACTED***", masked)


class SecretRedactionFilter(logging.Filter):
    """Redacts sensitive credentials/tokens from log messages before emission."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = _redact(record.msg)
        record.request_id = request_id_ctx.get("-")
        return True


class HealthAccessNoiseFilter(logging.Filter):
    """Suppresses routine 200 OK Docker healthcheck probes from uvicorn.access."""

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        if '"GET /health HTTP/' in msg and " 200" in msg:
            return False
        return True


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", request_id_ctx.get("-")),
            "message": _redact(record.getMessage()),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


class PrettyLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=timezone.utc).strftime(
            "%Y-%m-%d %H:%M:%S"
        )
        req_id = getattr(record, "request_id", request_id_ctx.get("-"))
        msg = _redact(record.getMessage())
        base = f"{ts} | {record.levelname:<7} | req={req_id} | {record.name} | {msg}"
        if record.exc_info:
            base += "\n" + self.formatException(record.exc_info)
        return base


class InMemoryLogRingHandler(logging.Handler):
    """Captures recent structured log entries in memory for /api/v1/monitor/logs."""

    def __init__(self, maxlen: int = 500) -> None:
        super().__init__()
        self._entries: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self._lock = threading.Lock()

    def emit(self, record: logging.LogRecord) -> None:
        entry = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", request_id_ctx.get("-")),
            "message": _redact(record.getMessage()),
        }
        if record.exc_info:
            entry["has_exception"] = True
        with self._lock:
            self._entries.append(entry)

    def query(
        self,
        level: str | None = None,
        logger_contains: str | None = None,
        request_id: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        level_upper = level.upper() if level else None
        logger_lower = logger_contains.lower() if logger_contains else None
        with self._lock:
            snapshot = list(self._entries)

        filtered: list[dict[str, Any]] = []
        for item in reversed(snapshot):
            if level_upper and item["level"] != level_upper:
                continue
            if logger_lower and logger_lower not in item["logger"].lower():
                continue
            if request_id and item["request_id"] != request_id:
                continue
            filtered.append(item)
            if len(filtered) >= limit:
                break
        return filtered


class RequestMetricsStore:
    """Thread-safe lightweight in-memory HTTP metrics tracker."""

    def __init__(self) -> None:
        self._started_at = time.monotonic()
        self._started_utc = datetime.now(timezone.utc)
        self._lock = threading.Lock()
        self._total_requests = 0
        self._status_counts: dict[str, int] = defaultdict(int)
        self._total_latency_ms = 0.0
        self._routes: dict[str, dict[str, Any]] = {}

    def record(self, method: str, path: str, status_code: int, latency_ms: float) -> None:
        route_key = f"{method} {path}"
        status_bucket = f"{status_code // 100}xx"
        with self._lock:
            self._total_requests += 1
            self._status_counts[status_bucket] += 1
            self._total_latency_ms += latency_ms
            stat = self._routes.get(route_key)
            if stat is None:
                stat = {
                    "count": 0,
                    "errors": 0,
                    "total_ms": 0.0,
                    "max_ms": 0.0,
                    "last_status": status_code,
                }
                self._routes[route_key] = stat
            stat["count"] += 1
            if status_code >= 400:
                stat["errors"] += 1
            stat["total_ms"] += latency_ms
            if latency_ms > stat["max_ms"]:
                stat["max_ms"] = latency_ms
            stat["last_status"] = status_code

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            total = self._total_requests
            errors = self._status_counts.get("4xx", 0) + self._status_counts.get("5xx", 0)
            avg_ms = round(self._total_latency_ms / total, 2) if total else 0.0
            per_route = {
                key: {
                    "count": v["count"],
                    "errors": v["errors"],
                    "avg_ms": round(v["total_ms"] / v["count"], 2),
                    "max_ms": round(v["max_ms"], 2),
                    "last_status": v["last_status"],
                }
                for key, v in sorted(
                    self._routes.items(),
                    key=lambda kv: kv[1]["count"],
                    reverse=True,
                )
            }
            return {
                "started_at": self._started_utc.isoformat(),
                "uptime_seconds": round(time.monotonic() - self._started_at, 1),
                "total_requests": total,
                "status_buckets": dict(self._status_counts),
                "error_rate_pct": round((errors / total) * 100, 2) if total else 0.0,
                "avg_latency_ms": avg_ms,
                "routes": per_route,
            }


log_ring_handler = InMemoryLogRingHandler(maxlen=500)
metrics_store = RequestMetricsStore()


def setup_logging(
    level: str = "INFO",
    log_format: str = "pretty",
    log_file: str | None = None,
    buffer_size: int = 500,
) -> None:
    """Configure root, FastAPI, and Uvicorn loggers with redaction & ring buffer."""
    global log_ring_handler
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    formatter: logging.Formatter = (
        JsonLogFormatter() if log_format.lower() == "json" else PrettyLogFormatter()
    )
    redaction_filter = SecretRedactionFilter()

    root_logger = logging.getLogger()
    root_logger.setLevel(numeric_level)
    root_logger.handlers.clear()

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setLevel(numeric_level)
    stream_handler.setFormatter(formatter)
    stream_handler.addFilter(redaction_filter)
    root_logger.addHandler(stream_handler)

    if log_ring_handler._entries.maxlen != buffer_size:
        log_ring_handler = InMemoryLogRingHandler(maxlen=buffer_size)
    log_ring_handler.setLevel(numeric_level)
    log_ring_handler.addFilter(redaction_filter)
    root_logger.addHandler(log_ring_handler)

    if log_file:
        file_handler = RotatingFileHandler(
            log_file,
            maxBytes=5 * 1024 * 1024,
            backupCount=3,
            encoding="utf-8",
        )
        file_handler.setLevel(numeric_level)
        file_handler.setFormatter(formatter)
        file_handler.addFilter(redaction_filter)
        root_logger.addHandler(file_handler)

    # Reduce third-party chatter and filter noisy /health Docker probe access logs.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    uvicorn_access = logging.getLogger("uvicorn.access")
    uvicorn_access.addFilter(HealthAccessNoiseFilter())


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    """Assigns X-Request-ID, records metrics, and logs every HTTP request/response."""

    def __init__(self, app: Any) -> None:
        super().__init__(app)
        self._logger = logging.getLogger("app.http")

    async def dispatch(self, request: Request, call_next: Any) -> Response:
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        token = request_id_ctx.set(req_id)
        started = time.perf_counter()
        path = request.url.path
        method = request.method
        client_ip = request.client.host if request.client else "-"

        try:
            response = await call_next(request)
        except Exception:
            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            metrics_store.record(method, path, 500, latency_ms)
            self._logger.exception(
                "%s %s -> 500 (%.2f ms) client=%s",
                method,
                path,
                latency_ms,
                client_ip,
            )
            request_id_ctx.reset(token)
            raise

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        status_code = response.status_code
        response.headers["X-Request-ID"] = req_id
        response.headers["X-Response-Time-Ms"] = str(latency_ms)

        # Skip recording/logging routine Docker /health probes unless they fail.
        if path != "/health" or status_code >= 400:
            metrics_store.record(method, path, status_code, latency_ms)
            log_fn = (
                self._logger.error
                if status_code >= 500
                else (self._logger.warning if status_code >= 400 else self._logger.info)
            )
            log_fn(
                "%s %s -> %d (%.2f ms) client=%s",
                method,
                path,
                status_code,
                latency_ms,
                client_ip,
            )

        request_id_ctx.reset(token)
        return response
