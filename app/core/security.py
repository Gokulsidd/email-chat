"""Pluggable fail-closed Security Group authorization context (POC mock persona -> Prod OIDC/JWT)."""

from __future__ import annotations

from dataclasses import dataclass
import re
from uuid import UUID

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import (
    Collection,
    MockUser,
    MockUserSecurityGroup,
    SecurityGroup,
    SecurityGroupCollection,
)
from app.db.session import get_db

SLUG_SAFE_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")


@dataclass(frozen=True)
class SecurityContext:
    user_id: UUID
    username: str
    display_name: str
    email: str
    role_label: str
    is_admin: bool
    auth_mode: str
    authorized_sg_ids: tuple[UUID, ...]
    authorized_sg_slugs: tuple[str, ...]
    effective_sg_ids: tuple[UUID, ...]
    effective_sg_slugs: tuple[str, ...]
    effective_collection_ids: tuple[UUID, ...]
    effective_collection_slugs: tuple[str, ...]


def validate_safe_acl_token(token: str) -> str:
    """Validate an SG/collection token before interpolating into Vespa YQL."""
    clean = (token or "").strip()
    if not clean or not SLUG_SAFE_RE.fullmatch(clean):
        raise ValueError(f"Invalid ACL token for Vespa query: {token!r}")
    return clean


async def _load_collections_for_sgs(
    db: AsyncSession,
    sg_ids: list[UUID],
) -> tuple[tuple[UUID, ...], tuple[str, ...]]:
    if not sg_ids:
        return (), ()
    rows = (
        await db.execute(
            select(Collection.id, Collection.slug)
            .join(
                SecurityGroupCollection,
                SecurityGroupCollection.collection_id == Collection.id,
            )
            .where(SecurityGroupCollection.security_group_id.in_(sg_ids))
            .distinct()
            .order_by(Collection.slug.asc())
        )
    ).all()
    return tuple(r.id for r in rows), tuple(r.slug for r in rows)


async def _resolve_mock_user(
    db: AsyncSession,
    mock_user_header: str | None,
) -> tuple[MockUser, list[SecurityGroup]]:
    raw = (mock_user_header or "").strip()
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Mock-User-Id header (fail-closed).",
        )

    user: MockUser | None = None
    try:
        uid = UUID(raw)
        user = await db.get(MockUser, uid)
    except ValueError:
        user = (
            await db.execute(select(MockUser).where(MockUser.username == raw.lower()))
        ).scalar_one_or_none()

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Unknown mock user identity '{raw}'.",
        )

    sgs = list(
        (
            await db.execute(
                select(SecurityGroup)
                .join(
                    MockUserSecurityGroup,
                    MockUserSecurityGroup.security_group_id == SecurityGroup.id,
                )
                .where(MockUserSecurityGroup.mock_user_id == user.id)
                .order_by(SecurityGroup.name.asc())
            )
        ).scalars().all()
    )
    if not sgs:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"User '{user.username}' has no assigned Security Groups.",
        )
    return user, sgs


async def resolve_security_context(
    db: AsyncSession,
    *,
    mock_user_header: str | None = None,
    authorization_header: str | None = None,
    requested_sgs: list[str] | None = None,
) -> SecurityContext:
    """Resolve authenticated user + validate optional requested SG subset (fail-closed)."""
    settings = get_settings()
    mode = (settings.auth_mode or "mock").strip().lower()

    if mode == "mock":
        user, authorized_sgs = await _resolve_mock_user(db, mock_user_header)
    elif mode == "oidc":
        # Production hook: verify Bearer JWT / OIDC claims and resolve SecurityGroup rows by external_id/slug.
        _ = authorization_header
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="AUTH_MODE=oidc requires configuring the production JWT/IdP verifier in app/core/security.py.",
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Unsupported AUTH_MODE '{mode}'.",
        )

    by_id: dict[str, SecurityGroup] = {str(sg.id): sg for sg in authorized_sgs}
    by_slug: dict[str, SecurityGroup] = {sg.slug.lower(): sg for sg in authorized_sgs}

    if requested_sgs is None:
        effective_sgs = authorized_sgs
    else:
        cleaned_req = [s.strip() for s in requested_sgs if s and s.strip()]
        if not cleaned_req:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Select at least one Security Group (fail-closed).",
            )
        selected: list[SecurityGroup] = []
        seen_ids: set[UUID] = set()
        unauthorized: list[str] = []
        for token in cleaned_req:
            match = by_id.get(token) or by_slug.get(token.lower())
            if match is None:
                unauthorized.append(token)
            elif match.id not in seen_ids:
                seen_ids.add(match.id)
                selected.append(match)
        if unauthorized:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied to unauthorized Security Group(s): {', '.join(unauthorized)}",
            )
        effective_sgs = selected

    effective_sg_ids = [sg.id for sg in effective_sgs]
    col_ids, col_slugs = await _load_collections_for_sgs(db, effective_sg_ids)

    return SecurityContext(
        user_id=user.id,
        username=user.username,
        display_name=user.display_name,
        email=user.email,
        role_label=user.role_label,
        is_admin=user.is_admin,
        auth_mode=mode,
        authorized_sg_ids=tuple(sg.id for sg in authorized_sgs),
        authorized_sg_slugs=tuple(sg.slug for sg in authorized_sgs),
        effective_sg_ids=tuple(effective_sg_ids),
        effective_sg_slugs=tuple(sg.slug for sg in effective_sgs),
        effective_collection_ids=col_ids,
        effective_collection_slugs=col_slugs,
    )


async def narrow_security_context(
    db: AsyncSession,
    ctx: SecurityContext,
    requested_sgs: list[str] | None,
) -> SecurityContext:
    """Validate and apply body-level requested_sgs (UUIDs or slugs) onto an existing SecurityContext."""
    if requested_sgs is None:
        return ctx
    cleaned_req = [s.strip() for s in requested_sgs if s and s.strip()]
    if not cleaned_req:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Select at least one Security Group (fail-closed).",
        )

    id_to_slug = dict(zip([str(i) for i in ctx.authorized_sg_ids], ctx.authorized_sg_slugs))
    slug_to_id = dict(zip([s.lower() for s in ctx.authorized_sg_slugs], ctx.authorized_sg_ids))

    next_ids: list[UUID] = []
    next_slugs: list[str] = []
    seen: set[UUID] = set()
    unauthorized: list[str] = []

    for token in cleaned_req:
        if token in id_to_slug:
            uid = UUID(token)
            slug = id_to_slug[token]
        elif token.lower() in slug_to_id:
            uid = slug_to_id[token.lower()]
            slug = id_to_slug[str(uid)]
        else:
            unauthorized.append(token)
            continue
        if uid not in seen:
            seen.add(uid)
            next_ids.append(uid)
            next_slugs.append(slug)

    if unauthorized:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied to unauthorized Security Group(s): {', '.join(unauthorized)}",
        )

    col_ids, col_slugs = await _load_collections_for_sgs(db, next_ids)
    return SecurityContext(
        user_id=ctx.user_id,
        username=ctx.username,
        display_name=ctx.display_name,
        email=ctx.email,
        role_label=ctx.role_label,
        is_admin=ctx.is_admin,
        auth_mode=ctx.auth_mode,
        authorized_sg_ids=ctx.authorized_sg_ids,
        authorized_sg_slugs=ctx.authorized_sg_slugs,
        effective_sg_ids=tuple(next_ids),
        effective_sg_slugs=tuple(next_slugs),
        effective_collection_ids=col_ids,
        effective_collection_slugs=col_slugs,
    )


async def get_security_context(
    db: AsyncSession = Depends(get_db),
    x_mock_user_id: str | None = Header(default=None, alias="X-Mock-User-Id"),
    x_security_groups: str | None = Header(default=None, alias="X-Security-Groups"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> SecurityContext:
    """FastAPI dependency resolving the active user's fail-closed SecurityContext."""
    requested: list[str] | None = None
    if x_security_groups is not None:
        requested = [part.strip() for part in x_security_groups.split(",") if part.strip()]
    return await resolve_security_context(
        db=db,
        mock_user_header=x_mock_user_id,
        authorization_header=authorization,
        requested_sgs=requested,
    )
