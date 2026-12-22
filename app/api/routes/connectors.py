import json

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.connectors.registry import (
    ingest_connector_payload,
    ingest_uploaded_file,
    list_connector_statuses,
)
from app.core.security import SecurityContext, get_security_context
from app.db.session import get_db
from app.schemas.connector import (
    ConnectorIngestRequest,
    ConnectorIngestResponse,
    ConnectorListResponse,
    ConnectorSource,
    ConnectorUploadResponse,
)
from app.services.vespa import VespaServiceError

router = APIRouter(prefix="/api/v1/connectors", tags=["connectors"])

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB per file upload


@router.get("", response_model=ConnectorListResponse)
async def get_connectors(db: AsyncSession = Depends(get_db)) -> ConnectorListResponse:
    """List all configured & ready enterprise connectors with live Postgres/Vespa counts."""
    items = await list_connector_statuses(db)
    return ConnectorListResponse(connectors=items)


def _validate_target_collections(
    requested: list[str] | None,
    security: SecurityContext,
) -> list[str]:
    """Ensure requested upload/ingest collections belong to user's authorized collections; fallback to default."""
    allowed_ids = {str(cid) for cid in security.effective_collection_ids}
    allowed_slugs = {slug.lower() for slug in security.effective_collection_slugs}
    if not requested:
        # Auto-assign to the user's first accessible collection when omitted on quick-upload
        return [security.effective_collection_slugs[0]] if security.effective_collection_slugs else []
    unauthorized = [
        tok for tok in requested if tok not in allowed_ids and tok.lower() not in allowed_slugs
    ]
    if unauthorized:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Cannot assign to unauthorized collection(s): {', '.join(unauthorized)}",
        )
    return requested


@router.post("/{source_system}/ingest", response_model=ConnectorIngestResponse)
async def ingest_from_connector(
    source_system: ConnectorSource,
    payload: ConnectorIngestRequest,
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> ConnectorIngestResponse:
    """Ingest normalized JSON batches from OneDrive, Outlook, Exchange, or Laserfiche."""
    if not payload.documents and not payload.emails:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one item in 'documents' or 'emails'.",
        )
    validated_cols = _validate_target_collections(payload.collection_ids or None, security)
    payload.collection_ids = validated_cols
    return await ingest_connector_payload(db=db, source_system=source_system, payload=payload)


@router.post("/{source_system}/upload", response_model=ConnectorUploadResponse)
async def upload_connector_file(
    source_system: ConnectorSource,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    chunk_size: int = Form(default=1200, ge=200, le=8000),
    chunk_overlap: int = Form(default=200, ge=0, le=2000),
    sync_to_vespa: bool = Form(default=True),
    collection_ids: str | None = Form(
        default=None,
        description="Optional comma-separated Collection UUIDs or slugs.",
    ),
    custom_metadata: str | None = Form(
        default=None,
        description="Optional JSON object string for dynamic metadata.",
    ),
    security: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> ConnectorUploadResponse:
    """Upload a real PDF, DOCX, XLSX, TXT, CSV, or EML file for a connector into Postgres + Vespa."""
    data = await file.read()
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit.",
        )

    parsed_cols = (
        [c.strip() for c in collection_ids.split(",") if c.strip()] if collection_ids else None
    )
    validated_cols = _validate_target_collections(parsed_cols, security)
    parsed_meta: dict | None = None
    if custom_metadata:
        try:
            loaded = json.loads(custom_metadata)
            if not isinstance(loaded, dict):
                raise ValueError("custom_metadata must be a JSON object.")
            parsed_meta = loaded
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid custom_metadata JSON: {exc}",
            ) from exc

    try:
        return await ingest_uploaded_file(
            db=db,
            source_system=source_system,
            filename=file.filename or "uploaded_file",
            data=data,
            content_type=file.content_type,
            title=title,
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            sync_to_vespa=sync_to_vespa,
            collection_ids=validated_cols,
            custom_metadata=parsed_meta,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except VespaServiceError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
