"""Security Groups, Collections, POC Mock User Personas, and ACL Partial-Update API routes."""

from __future__ import annotations

from collections import defaultdict
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import SecurityContext, get_security_context
from app.db.models import (
    Collection,
    DocumentCollection,
    EmailCollection,
    MockUser,
    MockUserSecurityGroup,
    SecurityGroup,
    SecurityGroupCollection,
)
from app.db.session import get_db
from app.schemas.security import (
    CollectionAssignRequest,
    CollectionAssignResponse,
    CollectionBrief,
    CollectionCreate,
    CollectionRead,
    MockUserRead,
    SecurityGroupCollectionsUpdate,
    SecurityGroupCreate,
    SecurityGroupRead,
    SecurityMeResponse,
)
from app.services.security_acls import (
    backfill_all_vespa_acls,
    backfill_postgres_poc_assignments,
    seed_poc_security_entities,
    sync_vespa_acls_for_collections,
    sync_vespa_acls_for_document_ids,
    sync_vespa_acls_for_email_ids,
)

router = APIRouter(prefix="/api/v1/security", tags=["security"])


async def _resolve_collection_tokens(db: AsyncSession, tokens: list[str]) -> list[Collection]:
    if not tokens:
        return []
    uuids: list[UUID] = []
    slugs: list[str] = []
    for raw in tokens:
        tok = (raw or "").strip()
        if not tok:
            continue
        try:
            uuids.append(UUID(tok))
        except ValueError:
            slugs.append(tok.lower())

    found: dict[UUID, Collection] = {}
    if uuids:
        rows = (await db.execute(select(Collection).where(Collection.id.in_(uuids)))).scalars().all()
        for r in rows:
            found[r.id] = r
    if slugs:
        rows = (await db.execute(select(Collection).where(Collection.slug.in_(slugs)))).scalars().all()
        for r in rows:
            found[r.id] = r
    return list(found.values())


async def _resolve_sg_tokens(db: AsyncSession, tokens: list[str]) -> list[SecurityGroup]:
    if not tokens:
        return []
    uuids: list[UUID] = []
    slugs: list[str] = []
    for raw in tokens:
        tok = (raw or "").strip()
        if not tok:
            continue
        try:
            uuids.append(UUID(tok))
        except ValueError:
            slugs.append(tok.lower())

    found: dict[UUID, SecurityGroup] = {}
    if uuids:
        rows = (await db.execute(select(SecurityGroup).where(SecurityGroup.id.in_(uuids)))).scalars().all()
        for r in rows:
            found[r.id] = r
    if slugs:
        rows = (await db.execute(select(SecurityGroup).where(SecurityGroup.slug.in_(slugs)))).scalars().all()
        for r in rows:
            found[r.id] = r
    return list(found.values())


async def _build_sg_reads(
    db: AsyncSession,
    sgs: list[SecurityGroup],
) -> list[SecurityGroupRead]:
    if not sgs:
        return []
    sg_ids = [sg.id for sg in sgs]

    # Collection counts (emails & docs per collection)
    col_email_counts = dict(
        (
            await db.execute(
                select(EmailCollection.collection_id, func.count(EmailCollection.email_id)).group_by(
                    EmailCollection.collection_id
                )
            )
        ).all()
    )
    col_doc_counts = dict(
        (
            await db.execute(
                select(
                    DocumentCollection.collection_id, func.count(DocumentCollection.document_id)
                ).group_by(DocumentCollection.collection_id)
            )
        ).all()
    )

    # Distinct email/doc counts per SG
    sg_email_counts = dict(
        (
            await db.execute(
                select(
                    SecurityGroupCollection.security_group_id,
                    func.count(func.distinct(EmailCollection.email_id)),
                )
                .join(
                    EmailCollection,
                    EmailCollection.collection_id == SecurityGroupCollection.collection_id,
                )
                .where(SecurityGroupCollection.security_group_id.in_(sg_ids))
                .group_by(SecurityGroupCollection.security_group_id)
            )
        ).all()
    )
    sg_doc_counts = dict(
        (
            await db.execute(
                select(
                    SecurityGroupCollection.security_group_id,
                    func.count(func.distinct(DocumentCollection.document_id)),
                )
                .join(
                    DocumentCollection,
                    DocumentCollection.collection_id == SecurityGroupCollection.collection_id,
                )
                .where(SecurityGroupCollection.security_group_id.in_(sg_ids))
                .group_by(SecurityGroupCollection.security_group_id)
            )
        ).all()
    )

    # SG -> Collection links
    link_rows = (
        await db.execute(
            select(SecurityGroupCollection.security_group_id, Collection)
            .join(Collection, Collection.id == SecurityGroupCollection.collection_id)
            .where(SecurityGroupCollection.security_group_id.in_(sg_ids))
            .order_by(Collection.name.asc())
        )
    ).all()

    cols_by_sg: dict[UUID, list[CollectionBrief]] = defaultdict(list)
    for sg_id, col in link_rows:
        cols_by_sg[sg_id].append(
            CollectionBrief(
                id=col.id,
                slug=col.slug,
                name=col.name,
                description=col.description,
                email_count=int(col_email_counts.get(col.id, 0)),
                doc_count=int(col_doc_counts.get(col.id, 0)),
            )
        )

    return [
        SecurityGroupRead(
            id=sg.id,
            slug=sg.slug,
            name=sg.name,
            external_id=sg.external_id,
            description=sg.description,
            collections=cols_by_sg.get(sg.id, []),
            email_count=int(sg_email_counts.get(sg.id, 0)),
            doc_count=int(sg_doc_counts.get(sg.id, 0)),
            created_at=sg.created_at,
            updated_at=sg.updated_at,
        )
        for sg in sgs
    ]


@router.get("/mock-users", response_model=list[MockUserRead])
async def list_mock_users(db: AsyncSession = Depends(get_db)) -> list[MockUserRead]:
    """POC-only: list simulated user personas and their authorized Security Groups."""
    settings = get_settings()
    if (settings.auth_mode or "mock").strip().lower() != "mock":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Mock users endpoint is disabled outside AUTH_MODE=mock.",
        )

    users = list((await db.execute(select(MockUser).order_by(MockUser.is_admin.asc(), MockUser.display_name.asc()))).scalars().all())
    if not users:
        return []

    links = (
        await db.execute(
            select(MockUserSecurityGroup.mock_user_id, SecurityGroup.slug, SecurityGroup.name)
            .join(SecurityGroup, SecurityGroup.id == MockUserSecurityGroup.security_group_id)
            .order_by(SecurityGroup.name.asc())
        )
    ).all()

    slugs_by_user: dict[UUID, list[str]] = defaultdict(list)
    names_by_user: dict[UUID, list[str]] = defaultdict(list)
    for uid, slug, name in links:
        slugs_by_user[uid].append(slug)
        names_by_user[uid].append(name)

    return [
        MockUserRead(
            id=u.id,
            username=u.username,
            display_name=u.display_name,
            email=u.email,
            role_label=u.role_label,
            is_admin=u.is_admin,
            security_group_slugs=slugs_by_user.get(u.id, []),
            security_group_names=names_by_user.get(u.id, []),
        )
        for u in users
    ]


@router.get("/me", response_model=SecurityMeResponse)
async def get_security_me(
    ctx: SecurityContext = Depends(get_security_context),
    db: AsyncSession = Depends(get_db),
) -> SecurityMeResponse:
    """Return active user identity, authorized Security Groups with collections, and scoped corpus totals."""
    sgs = list(
        (
            await db.execute(
                select(SecurityGroup)
                .where(SecurityGroup.id.in_(list(ctx.authorized_sg_ids)))
                .order_by(SecurityGroup.name.asc())
            )
        ).scalars().all()
    )
    sg_reads = await _build_sg_reads(db, sgs)

    all_col_ids = list(
        (
            await db.execute(
                select(SecurityGroupCollection.collection_id)
                .where(SecurityGroupCollection.security_group_id.in_(list(ctx.authorized_sg_ids)))
                .distinct()
            )
        ).scalars().all()
    )
    total_emails = 0
    total_docs = 0
    if all_col_ids:
        total_emails = int(
            (
                await db.scalar(
                    select(func.count(func.distinct(EmailCollection.email_id))).where(
                        EmailCollection.collection_id.in_(all_col_ids)
                    )
                )
            )
            or 0
        )
        total_docs = int(
            (
                await db.scalar(
                    select(func.count(func.distinct(DocumentCollection.document_id))).where(
                        DocumentCollection.collection_id.in_(all_col_ids)
                    )
                )
            )
            or 0
        )

    return SecurityMeResponse(
        auth_mode=ctx.auth_mode,
        user_id=ctx.user_id,
        username=ctx.username,
        display_name=ctx.display_name,
        email=ctx.email,
        role_label=ctx.role_label,
        is_admin=ctx.is_admin,
        authorized_security_groups=sg_reads,
        total_accessible_emails=total_emails,
        total_accessible_documents=total_docs,
    )


@router.get("/groups", response_model=list[SecurityGroupRead])
async def list_security_groups(db: AsyncSession = Depends(get_db)) -> list[SecurityGroupRead]:
    sgs = list((await db.execute(select(SecurityGroup).order_by(SecurityGroup.name.asc()))).scalars().all())
    return await _build_sg_reads(db, sgs)


@router.post("/groups", response_model=SecurityGroupRead, status_code=status.HTTP_201_CREATED)
async def create_security_group(
    payload: SecurityGroupCreate,
    db: AsyncSession = Depends(get_db),
) -> SecurityGroupRead:
    existing = (
        await db.execute(select(SecurityGroup).where(SecurityGroup.slug == payload.slug))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Security group slug '{payload.slug}' already exists.",
        )

    sg = SecurityGroup(
        slug=payload.slug,
        name=payload.name,
        external_id=payload.external_id,
        description=payload.description,
    )
    db.add(sg)
    await db.flush()

    cols = await _resolve_collection_tokens(db, payload.collection_ids)
    for col in cols:
        await db.execute(
            pg_insert(SecurityGroupCollection)
            .values(security_group_id=sg.id, collection_id=col.id)
            .on_conflict_do_nothing()
        )
    await db.commit()
    await db.refresh(sg)

    if cols:
        await sync_vespa_acls_for_collections(db, [c.id for c in cols])

    return (await _build_sg_reads(db, [sg]))[0]


@router.put("/groups/{sg_id_or_slug}/collections", response_model=dict[str, Any])
async def replace_security_group_collections(
    sg_id_or_slug: str,
    payload: SecurityGroupCollectionsUpdate,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    sgs = await _resolve_sg_tokens(db, [sg_id_or_slug])
    if not sgs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Security group not found.")
    sg = sgs[0]

    old_col_ids = set(
        (
            await db.execute(
                select(SecurityGroupCollection.collection_id).where(
                    SecurityGroupCollection.security_group_id == sg.id
                )
            )
        ).scalars().all()
    )
    new_cols = await _resolve_collection_tokens(db, payload.collection_ids)
    new_col_ids = {c.id for c in new_cols}

    await db.execute(
        delete(SecurityGroupCollection).where(SecurityGroupCollection.security_group_id == sg.id)
    )
    if new_col_ids:
        await db.execute(
            pg_insert(SecurityGroupCollection)
            .values([{"security_group_id": sg.id, "collection_id": cid} for cid in new_col_ids])
            .on_conflict_do_nothing()
        )
    await db.commit()

    changed_col_ids = list(old_col_ids ^ new_col_ids)
    vespa_res = None
    if payload.sync_vespa_acls and changed_col_ids:
        vespa_res = await sync_vespa_acls_for_collections(db, changed_col_ids)

    sg_read = (await _build_sg_reads(db, [sg]))[0]
    return {
        "security_group": sg_read.model_dump(mode="json"),
        "changed_collections_count": len(changed_col_ids),
        "vespa_partial_update": vespa_res,
    }


@router.get("/collections", response_model=list[CollectionRead])
async def list_collections(db: AsyncSession = Depends(get_db)) -> list[CollectionRead]:
    cols = list((await db.execute(select(Collection).order_by(Collection.name.asc()))).scalars().all())
    if not cols:
        return []

    sg_links = (
        await db.execute(
            select(SecurityGroupCollection.collection_id, SecurityGroup.slug)
            .join(SecurityGroup, SecurityGroup.id == SecurityGroupCollection.security_group_id)
            .order_by(SecurityGroup.slug.asc())
        )
    ).all()
    sgs_by_col: dict[UUID, list[str]] = defaultdict(list)
    for cid, sg_slug in sg_links:
        sgs_by_col[cid].append(sg_slug)

    email_counts = dict(
        (
            await db.execute(
                select(EmailCollection.collection_id, func.count(EmailCollection.email_id)).group_by(
                    EmailCollection.collection_id
                )
            )
        ).all()
    )
    doc_counts = dict(
        (
            await db.execute(
                select(
                    DocumentCollection.collection_id, func.count(DocumentCollection.document_id)
                ).group_by(DocumentCollection.collection_id)
            )
        ).all()
    )

    return [
        CollectionRead(
            id=c.id,
            slug=c.slug,
            name=c.name,
            description=c.description,
            metadata_schema=c.metadata_schema,
            security_group_slugs=sgs_by_col.get(c.id, []),
            email_count=int(email_counts.get(c.id, 0)),
            doc_count=int(doc_counts.get(c.id, 0)),
            created_at=c.created_at,
            updated_at=c.updated_at,
        )
        for c in cols
    ]


@router.post("/collections", response_model=CollectionRead, status_code=status.HTTP_201_CREATED)
async def create_collection(
    payload: CollectionCreate,
    db: AsyncSession = Depends(get_db),
) -> CollectionRead:
    existing = (
        await db.execute(select(Collection).where(Collection.slug == payload.slug))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Collection slug '{payload.slug}' already exists.",
        )

    col = Collection(
        slug=payload.slug,
        name=payload.name,
        description=payload.description,
        metadata_schema=payload.metadata_schema,
    )
    db.add(col)
    await db.flush()

    sgs = await _resolve_sg_tokens(db, payload.security_group_ids)
    for sg in sgs:
        await db.execute(
            pg_insert(SecurityGroupCollection)
            .values(security_group_id=sg.id, collection_id=col.id)
            .on_conflict_do_nothing()
        )
    await db.commit()
    await db.refresh(col)

    return CollectionRead(
        id=col.id,
        slug=col.slug,
        name=col.name,
        description=col.description,
        metadata_schema=col.metadata_schema,
        security_group_slugs=sorted([s.slug for s in sgs]),
        email_count=0,
        doc_count=0,
        created_at=col.created_at,
        updated_at=col.updated_at,
    )


@router.post("/collections/{col_id_or_slug}/assign", response_model=CollectionAssignResponse)
async def assign_records_to_collection(
    col_id_or_slug: str,
    payload: CollectionAssignRequest,
    db: AsyncSession = Depends(get_db),
) -> CollectionAssignResponse:
    cols = await _resolve_collection_tokens(db, [col_id_or_slug])
    if not cols:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Collection not found.")
    col = cols[0]

    if payload.email_ids:
        await db.execute(
            pg_insert(EmailCollection)
            .values(
                [
                    {
                        "email_id": eid,
                        "collection_id": col.id,
                        "custom_metadata": payload.custom_metadata or {},
                    }
                    for eid in payload.email_ids
                ]
            )
            .on_conflict_do_nothing()
        )
    if payload.document_ids:
        await db.execute(
            pg_insert(DocumentCollection)
            .values(
                [
                    {
                        "document_id": did,
                        "collection_id": col.id,
                        "custom_metadata": payload.custom_metadata or {},
                    }
                    for did in payload.document_ids
                ]
            )
            .on_conflict_do_nothing()
        )
    await db.commit()

    vespa_res: dict[str, Any] | None = None
    if payload.sync_vespa_acls and (payload.email_ids or payload.document_ids):
        vespa_res = {}
        if payload.email_ids:
            vespa_res["emails"] = await sync_vespa_acls_for_email_ids(db, payload.email_ids)
        if payload.document_ids:
            vespa_res["documents"] = await sync_vespa_acls_for_document_ids(db, payload.document_ids)

    return CollectionAssignResponse(
        collection_id=col.id,
        collection_slug=col.slug,
        emails_assigned=len(payload.email_ids),
        documents_assigned=len(payload.document_ids),
        vespa_partial_update=vespa_res,
    )


@router.post("/poc/seed-and-backfill")
async def seed_poc_and_backfill(
    sync_vespa_acls: bool = Query(
        default=False,
        description="Also run fast Vespa Partial Updates for all vespa_synced=True emails & docs.",
    ),
    concurrency: int = Query(default=24, ge=1, le=64),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """POC-only: seed demo SGs/Collections/MockUsers, map unassigned Postgres rows, optionally patch Vespa ACLs."""
    settings = get_settings()
    if (settings.auth_mode or "mock").strip().lower() != "mock":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="POC seed endpoint is disabled outside AUTH_MODE=mock.",
        )

    seeded = await seed_poc_security_entities(db)
    pg_backfill = await backfill_postgres_poc_assignments(db)
    vespa_backfill = None
    if sync_vespa_acls:
        vespa_backfill = await backfill_all_vespa_acls(db, concurrency=concurrency)

    return {
        "seeded": {
            "security_groups": seeded["security_groups"],
            "collections": seeded["collections"],
            "mock_users": seeded["mock_users"],
        },
        "postgres_backfill": pg_backfill,
        "vespa_partial_update": vespa_backfill,
    }
