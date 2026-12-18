from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.connectors.registry import (
    ingest_connector_payload,
    ingest_uploaded_file,
    list_connector_statuses,
)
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


@router.post("/{source_system}/ingest", response_model=ConnectorIngestResponse)
async def ingest_from_connector(
    source_system: ConnectorSource,
    payload: ConnectorIngestRequest,
    db: AsyncSession = Depends(get_db),
) -> ConnectorIngestResponse:
    """Ingest normalized JSON batches from OneDrive, Outlook, Exchange, or Laserfiche."""
    if not payload.documents and not payload.emails:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one item in 'documents' or 'emails'.",
        )
    return await ingest_connector_payload(db=db, source_system=source_system, payload=payload)


@router.post("/{source_system}/upload", response_model=ConnectorUploadResponse)
async def upload_connector_file(
    source_system: ConnectorSource,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    chunk_size: int = Form(default=1200, ge=200, le=8000),
    chunk_overlap: int = Form(default=200, ge=0, le=2000),
    sync_to_vespa: bool = Form(default=True),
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
