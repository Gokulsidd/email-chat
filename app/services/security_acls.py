"""Security Group & Collection ACL resolution, POC deterministic routing, and Vespa partial-update helpers."""

from __future__ import annotations

from collections import defaultdict
import hashlib
import logging
import time
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    Collection,
    Document,
    DocumentCollection,
    Email,
    EmailCollection,
    MockUser,
    MockUserSecurityGroup,
    SecurityGroup,
    SecurityGroupCollection,
)
from app.services.vespa import vespa_client

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# POC-ONLY Seed Blueprint (5 Enterprise SGs, 7 Collections w/ M:N overlap, 4 Mock Users)
# Keep in project memory as a reference pattern; in production SGs & Collections
# come from your IdP / enterprise directory & admin configuration.
# ---------------------------------------------------------------------------

POC_SECURITY_GROUPS: tuple[dict[str, str], ...] = (
    {
        "slug": "sg-executive",
        "name": "Executive Leadership",
        "description": "Board & leadership briefings, company announcements, and executive Outlook mail.",
    },
    {
        "slug": "sg-finance",
        "name": "Trading & Finance",
        "description": "Energy trading desk, financial forecasts, budgets, and procurement approvals.",
    },
    {
        "slug": "sg-legal",
        "name": "Legal & Compliance",
        "description": "Contracts, deeds, regulatory compliance, and shared procurement reviews.",
    },
    {
        "slug": "sg-operations",
        "name": "Operations & HR",
        "description": "Scheduling, staffing, operational updates, and company-wide announcements.",
    },
    {
        "slug": "sg-engineering",
        "name": "IT & Engineering",
        "description": "Infrastructure, search architecture, benchmarks, and engineering Outlook/Exchange mail.",
    },
)

POC_COLLECTIONS: tuple[dict[str, Any], ...] = (
    {
        "slug": "col-exec-board",
        "name": "Executive Board & Strategy",
        "description": "Senior leadership mailboxes and strategic initiatives.",
        "sg_slugs": ["sg-executive"],
    },
    {
        "slug": "col-enron-trading",
        "name": "Trading Desk & Markets",
        "description": "Gas/power trading, California energy markets, and desk operations.",
        "sg_slugs": ["sg-finance"],
    },
    {
        "slug": "col-legal-contracts",
        "name": "Legal Contracts & Deeds",
        "description": "Warranty deeds, MSAs, amendments, and regulatory filings.",
        "sg_slugs": ["sg-legal"],
    },
    {
        "slug": "col-ops-scheduling",
        "name": "Operations & Scheduling",
        "description": "Plant operations, HR, scheduling, and logistics mail.",
        "sg_slugs": ["sg-operations"],
    },
    {
        "slug": "col-it-infra",
        "name": "IT & Engineering Systems",
        "description": "Platform engineering, infrastructure, and technical correspondence.",
        "sg_slugs": ["sg-engineering"],
    },
    {
        "slug": "col-budget-procurement",
        "name": "Budget & Procurement (Shared)",
        "description": "Shared Finance + Legal collection for budgets, vendor quotes, and procurement policies.",
        "sg_slugs": ["sg-finance", "sg-legal"],
    },
    {
        "slug": "col-company-announcements",
        "name": "Company Announcements (Shared)",
        "description": "Shared Executive + Finance + Operations broadcast communications.",
        "sg_slugs": ["sg-executive", "sg-finance", "sg-operations"],
    },
    {
        "slug": "col-outlook-demo",
        "name": "XecTec Outlook & Exchange (Shared)",
        "description": "Shared Executive + Engineering enterprise Outlook/Exchange demo emails.",
        "sg_slugs": ["sg-executive", "sg-engineering"],
    },
)

POC_MOCK_USERS: tuple[dict[str, Any], ...] = (
    {
        "username": "priya",
        "display_name": "Priya Menon",
        "email": "priya.menon@xectec.io",
        "role_label": "Finance & Legal Lead",
        "is_admin": False,
        "sg_slugs": ["sg-finance", "sg-legal"],
    },
    {
        "username": "arjun",
        "display_name": "Arjun Rao",
        "email": "arjun.rao@xectec.io",
        "role_label": "Staff Engineer",
        "is_admin": False,
        "sg_slugs": ["sg-engineering"],
    },
    {
        "username": "meera",
        "display_name": "Meera Krishnan",
        "email": "meera.krishnan@xectec.io",
        "role_label": "VP Operations & Executive",
        "is_admin": False,
        "sg_slugs": ["sg-executive", "sg-operations"],
    },
    {
        "username": "gokul",
        "display_name": "Gokul Nair",
        "email": "gokul.nair@xectec.io",
        "role_label": "Platform Admin (All SGs)",
        "is_admin": True,
        "sg_slugs": [sg["slug"] for sg in POC_SECURITY_GROUPS],
    },
)

# Primary Enron bucket collections for deterministic mailbox hashing (POC-only)
ENRON_PRIMARY_BUCKETS: tuple[str, ...] = (
    "col-enron-trading",
    "col-legal-contracts",
    "col-ops-scheduling",
    "col-it-infra",
    "col-exec-board",
)


def deterministic_poc_email_collections(
    mailbox: str,
    source_system: str = "enron_csv",
    folder: str = "",
) -> list[str]:
    """POC-ONLY deterministic routing: maps an email's mailbox/source_system to 1+ Collection slugs.

    Using a stable SHA-256 hash of `mailbox` ensures every email from the same custodian lands
    in the exact same Collection(s) across both the 80k backfill and the 400k+ remaining Enron rows.
    """
    src = (source_system or "").strip().lower()
    mb = (mailbox or "").strip().lower()
    fld = (folder or "").strip().lower()

    if src in {"outlook", "exchange"}:
        # Place enterprise Outlook/Exchange demo emails in the shared Outlook demo collection
        # and also budget/procurement when folder hints finance/procurement.
        cols = ["col-outlook-demo"]
        if any(tok in mb or tok in fld for tok in ("finance", "budget", "procure", "legal")):
            cols.append("col-budget-procurement")
        return cols

    key = mb or "default-mailbox"
    digest = int(hashlib.sha256(key.encode("utf-8")).hexdigest()[:8], 16)
    primary = ENRON_PRIMARY_BUCKETS[digest % len(ENRON_PRIMARY_BUCKETS)]
    cols = [primary]

    # Deterministic M:N overlap (~15% of mailboxes also belong to a shared collection)
    secondary_bucket = digest % 20
    if secondary_bucket == 0:
        cols.append("col-company-announcements")
    elif secondary_bucket == 1:
        cols.append("col-budget-procurement")

    return list(dict.fromkeys(cols))


def deterministic_poc_doc_collections(source: str, title: str = "") -> list[str]:
    """POC-ONLY deterministic routing for existing enterprise documents."""
    s = (source or "").strip().lower()
    t = (title or "").strip().lower()
    if "procure" in t or "budget" in t or "quote" in t or "policy" in t:
        return ["col-budget-procurement"]
    if s == "laserfiche" or "msa" in t or "contract" in t or "legal" in t or "deed" in t:
        return ["col-legal-contracts"]
    if s == "onedrive":
        return ["col-budget-procurement", "col-it-infra"]
    return ["col-it-infra"]


# ---------------------------------------------------------------------------
# Batch ACL Resolution (PostgreSQL -> Vespa payloads)
# ---------------------------------------------------------------------------


async def compute_email_acls_batch(
    db: AsyncSession,
    email_ids: list[UUID],
) -> dict[UUID, tuple[list[str], list[str]]]:
    """Return {email_id: (sorted_collection_slugs, sorted_sg_slugs)} in a single SQL query."""
    if not email_ids:
        return {}

    rows = (
        await db.execute(
            select(
                EmailCollection.email_id,
                Collection.slug.label("col_slug"),
                SecurityGroup.slug.label("sg_slug"),
            )
            .join(Collection, Collection.id == EmailCollection.collection_id)
            .outerjoin(
                SecurityGroupCollection,
                SecurityGroupCollection.collection_id == Collection.id,
            )
            .outerjoin(
                SecurityGroup,
                SecurityGroup.id == SecurityGroupCollection.security_group_id,
            )
            .where(EmailCollection.email_id.in_(email_ids))
        )
    ).all()

    cols_map: dict[UUID, set[str]] = defaultdict(set)
    sgs_map: dict[UUID, set[str]] = defaultdict(set)
    for row in rows:
        cols_map[row.email_id].add(row.col_slug)
        if row.sg_slug:
            sgs_map[row.email_id].add(row.sg_slug)

    result: dict[UUID, tuple[list[str], list[str]]] = {}
    for eid in email_ids:
        result[eid] = (sorted(cols_map.get(eid, set())), sorted(sgs_map.get(eid, set())))
    return result


async def compute_document_acls_batch(
    db: AsyncSession,
    doc_ids: list[UUID],
) -> dict[UUID, tuple[list[str], list[str]]]:
    """Return {doc_id: (sorted_collection_slugs, sorted_sg_slugs)} in a single SQL query."""
    if not doc_ids:
        return {}

    rows = (
        await db.execute(
            select(
                DocumentCollection.document_id,
                Collection.slug.label("col_slug"),
                SecurityGroup.slug.label("sg_slug"),
            )
            .join(Collection, Collection.id == DocumentCollection.collection_id)
            .outerjoin(
                SecurityGroupCollection,
                SecurityGroupCollection.collection_id == Collection.id,
            )
            .outerjoin(
                SecurityGroup,
                SecurityGroup.id == SecurityGroupCollection.security_group_id,
            )
            .where(DocumentCollection.document_id.in_(doc_ids))
        )
    ).all()

    cols_map: dict[UUID, set[str]] = defaultdict(set)
    sgs_map: dict[UUID, set[str]] = defaultdict(set)
    for row in rows:
        cols_map[row.document_id].add(row.col_slug)
        if row.sg_slug:
            sgs_map[row.document_id].add(row.sg_slug)

    result: dict[UUID, tuple[list[str], list[str]]] = {}
    for did in doc_ids:
        result[did] = (sorted(cols_map.get(did, set())), sorted(sgs_map.get(did, set())))
    return result


# ---------------------------------------------------------------------------
# Fast Vespa Partial-Update Backfill (NO Re-Embedding!)
# ---------------------------------------------------------------------------


async def sync_vespa_acls_for_email_ids(
    db: AsyncSession,
    email_ids: list[UUID],
    *,
    concurrency: int = 16,
) -> dict[str, Any]:
    """Compute ACLs from Postgres and push Vespa Partial Updates for the given email IDs."""
    if not email_ids:
        return {"requested": 0, "updated": 0, "not_found": 0, "failed": 0, "errors": [], "duration_ms": 0.0}

    started = time.perf_counter()
    # Only partial-update records already synced to Vespa
    synced_ids = list(
        (
            await db.execute(
                select(Email.id).where(Email.id.in_(email_ids), Email.vespa_synced.is_(True))
            )
        ).scalars().all()
    )
    if not synced_ids:
        return {
            "requested": len(email_ids),
            "updated": 0,
            "not_found": 0,
            "failed": 0,
            "errors": [],
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        }

    acls = await compute_email_acls_batch(db, synced_ids)
    updates = [(eid, sg_slugs, col_slugs) for eid, (col_slugs, sg_slugs) in acls.items()]
    updated, not_found, errors = await vespa_client.partial_update_emails_acls_batch(
        updates, concurrency=concurrency
    )
    return {
        "requested": len(synced_ids),
        "updated": updated,
        "not_found": not_found,
        "failed": len(errors),
        "errors": errors[:25],
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
    }


async def sync_vespa_acls_for_document_ids(
    db: AsyncSession,
    doc_ids: list[UUID],
    *,
    concurrency: int = 16,
) -> dict[str, Any]:
    """Compute ACLs from Postgres and push Vespa Partial Updates for the given document IDs."""
    if not doc_ids:
        return {"requested": 0, "updated": 0, "not_found": 0, "failed": 0, "errors": [], "duration_ms": 0.0}

    started = time.perf_counter()
    synced_ids = list(
        (
            await db.execute(
                select(Document.id).where(Document.id.in_(doc_ids), Document.vespa_synced.is_(True))
            )
        ).scalars().all()
    )
    if not synced_ids:
        return {
            "requested": len(doc_ids),
            "updated": 0,
            "not_found": 0,
            "failed": 0,
            "errors": [],
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        }

    acls = await compute_document_acls_batch(db, synced_ids)
    updates = [(did, sg_slugs, col_slugs) for did, (col_slugs, sg_slugs) in acls.items()]
    updated, not_found, errors = await vespa_client.partial_update_documents_acls_batch(
        updates, concurrency=concurrency
    )
    return {
        "requested": len(synced_ids),
        "updated": updated,
        "not_found": not_found,
        "failed": len(errors),
        "errors": errors[:25],
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
    }


async def sync_vespa_acls_for_collections(
    db: AsyncSession,
    collection_ids: list[UUID],
    *,
    batch_size: int = 1000,
    concurrency: int = 24,
) -> dict[str, Any]:
    """Propagate SG/Collection membership changes to Vespa via fast Partial Updates for affected collections."""
    if not collection_ids:
        return {"emails_updated": 0, "docs_updated": 0, "not_found": 0, "failed": 0, "errors": [], "duration_ms": 0.0}

    started = time.perf_counter()
    emails_updated = 0
    docs_updated = 0
    total_not_found = 0
    errors: list[str] = []

    # 1. Documents in affected collections
    doc_ids = list(
        (
            await db.execute(
                select(DocumentCollection.document_id)
                .join(Document, Document.id == DocumentCollection.document_id)
                .where(
                    DocumentCollection.collection_id.in_(collection_ids),
                    Document.vespa_synced.is_(True),
                )
                .distinct()
            )
        ).scalars().all()
    )
    if doc_ids:
        res = await sync_vespa_acls_for_document_ids(db, doc_ids, concurrency=concurrency)
        docs_updated += res["updated"]
        total_not_found += res["not_found"]
        errors.extend(res["errors"])

    # 2. Emails in affected collections (streamed in batches using keyset pagination)
    last_id: UUID | None = None
    while True:
        q = (
            select(Email.id)
            .join(EmailCollection, EmailCollection.email_id == Email.id)
            .where(
                EmailCollection.collection_id.in_(collection_ids),
                Email.vespa_synced.is_(True),
            )
            .distinct()
            .order_by(Email.id.asc())
            .limit(batch_size)
        )
        if last_id is not None:
            q = q.where(Email.id > last_id)
        batch_ids = list((await db.execute(q)).scalars().all())
        if not batch_ids:
            break
        last_id = batch_ids[-1]
        res = await sync_vespa_acls_for_email_ids(db, batch_ids, concurrency=concurrency)
        emails_updated += res["updated"]
        total_not_found += res["not_found"]
        errors.extend(res["errors"])

    return {
        "emails_updated": emails_updated,
        "docs_updated": docs_updated,
        "not_found": total_not_found,
        "failed": len(errors),
        "errors": errors[:25],
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
    }


async def backfill_all_vespa_acls(
    db: AsyncSession,
    *,
    batch_size: int = 1000,
    concurrency: int = 24,
    progress_cb: Any | None = None,
) -> dict[str, Any]:
    """Patch security_group_ids + collection_ids onto ALL vespa_synced=True records via Vespa Partial Updates."""
    started = time.perf_counter()
    emails_updated = 0
    docs_updated = 0
    not_found = 0
    errors: list[str] = []

    # 1. All synced documents
    all_doc_ids = list(
        (await db.execute(select(Document.id).where(Document.vespa_synced.is_(True)))).scalars().all()
    )
    if all_doc_ids:
        res = await sync_vespa_acls_for_document_ids(db, all_doc_ids, concurrency=concurrency)
        docs_updated += res["updated"]
        not_found += res["not_found"]
        errors.extend(res["errors"])

    # 2. All synced emails (keyset pagination by UUID for O(1) scan over 80k–500k rows)
    total_synced = int(
        (await db.scalar(select(func.count(Email.id)).where(Email.vespa_synced.is_(True)))) or 0
    )
    last_id: UUID | None = None
    batches = 0
    while True:
        q = (
            select(Email.id)
            .where(Email.vespa_synced.is_(True))
            .order_by(Email.id.asc())
            .limit(batch_size)
        )
        if last_id is not None:
            q = q.where(Email.id > last_id)
        batch_ids = list((await db.execute(q)).scalars().all())
        if not batch_ids:
            break
        last_id = batch_ids[-1]
        batches += 1

        acls = await compute_email_acls_batch(db, batch_ids)
        updates = [(eid, sg_slugs, col_slugs) for eid, (col_slugs, sg_slugs) in acls.items()]
        upd, nf, errs = await vespa_client.partial_update_emails_acls_batch(
            updates, concurrency=concurrency
        )
        emails_updated += upd
        not_found += nf
        if errs:
            errors.extend(errs[:10])
        if progress_cb is not None:
            progress_cb(batches, emails_updated, total_synced, nf, len(errs))

    return {
        "total_synced_emails": total_synced,
        "emails_updated": emails_updated,
        "docs_updated": docs_updated,
        "not_found": not_found,
        "failed": len(errors),
        "errors": errors[:25],
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
    }


# ---------------------------------------------------------------------------
# POC Seeding & Existing-Data Backfill Helpers
# ---------------------------------------------------------------------------


async def seed_poc_security_entities(db: AsyncSession) -> dict[str, Any]:
    """Idempotently seed POC Security Groups, Collections, SG<->Collection links, and Mock Users."""
    sg_by_slug: dict[str, SecurityGroup] = {}
    for spec in POC_SECURITY_GROUPS:
        existing = (
            await db.execute(select(SecurityGroup).where(SecurityGroup.slug == spec["slug"]))
        ).scalar_one_or_none()
        if existing is None:
            existing = SecurityGroup(
                slug=spec["slug"],
                name=spec["name"],
                description=spec["description"],
            )
            db.add(existing)
            await db.flush()
        sg_by_slug[spec["slug"]] = existing

    col_by_slug: dict[str, Collection] = {}
    for spec in POC_COLLECTIONS:
        existing = (
            await db.execute(select(Collection).where(Collection.slug == spec["slug"]))
        ).scalar_one_or_none()
        if existing is None:
            existing = Collection(
                slug=spec["slug"],
                name=spec["name"],
                description=spec["description"],
                metadata_schema={},
            )
            db.add(existing)
            await db.flush()
        col_by_slug[spec["slug"]] = existing

        for sg_slug in spec["sg_slugs"]:
            sg = sg_by_slug[sg_slug]
            await db.execute(
                pg_insert(SecurityGroupCollection)
                .values(security_group_id=sg.id, collection_id=existing.id)
                .on_conflict_do_nothing()
            )

    users_seeded = 0
    for u_spec in POC_MOCK_USERS:
        user = (
            await db.execute(select(MockUser).where(MockUser.username == u_spec["username"]))
        ).scalar_one_or_none()
        if user is None:
            user = MockUser(
                username=u_spec["username"],
                display_name=u_spec["display_name"],
                email=u_spec["email"],
                role_label=u_spec["role_label"],
                is_admin=u_spec["is_admin"],
            )
            db.add(user)
            await db.flush()
        users_seeded += 1

        for sg_slug in u_spec["sg_slugs"]:
            sg = sg_by_slug[sg_slug]
            await db.execute(
                pg_insert(MockUserSecurityGroup)
                .values(mock_user_id=user.id, security_group_id=sg.id)
                .on_conflict_do_nothing()
            )

    await db.commit()
    return {
        "security_groups": len(sg_by_slug),
        "collections": len(col_by_slug),
        "mock_users": users_seeded,
        "collection_slug_to_id": {slug: col.id for slug, col in col_by_slug.items()},
    }


async def backfill_postgres_poc_assignments(
    db: AsyncSession,
    *,
    chunk_size: int = 5000,
) -> dict[str, Any]:
    """Idempotently map all unassigned Postgres emails & documents to POC Collections in fast chunks."""
    started = time.perf_counter()
    col_rows = (await db.execute(select(Collection.slug, Collection.id))).all()
    col_map: dict[str, UUID] = {r.slug: r.id for r in col_rows}
    if not col_map:
        raise RuntimeError("No collections exist in PostgreSQL. Seed security entities first.")

    # 1. Documents without any collection assignment
    assigned_doc_subq = select(DocumentCollection.document_id).distinct()
    unassigned_docs = (
        await db.execute(
            select(Document.id, Document.source, Document.title).where(
                Document.id.not_in(assigned_doc_subq)
            )
        )
    ).all()

    doc_links: list[dict[str, Any]] = []
    for row in unassigned_docs:
        for slug in deterministic_poc_doc_collections(row.source, row.title):
            cid = col_map.get(slug)
            if cid:
                doc_links.append({"document_id": row.id, "collection_id": cid, "custom_metadata": {}})
    if doc_links:
        await db.execute(pg_insert(DocumentCollection).values(doc_links).on_conflict_do_nothing())
        await db.commit()

    # 2. Emails without any collection assignment (keyset pagination across 80k+ rows)
    emails_mapped = 0
    links_inserted = 0
    last_id: UUID | None = None

    while True:
        # Left anti-join is much faster than NOT IN on 80k-500k rows
        q = (
            select(Email.id, Email.mailbox, Email.source_system, Email.folder)
            .outerjoin(EmailCollection, EmailCollection.email_id == Email.id)
            .where(EmailCollection.email_id.is_(None))
            .order_by(Email.id.asc())
            .limit(chunk_size)
        )
        if last_id is not None:
            q = q.where(Email.id > last_id)

        rows = (await db.execute(q)).all()
        if not rows:
            break
        last_id = rows[-1].id

        batch_links: list[dict[str, Any]] = []
        for r in rows:
            slugs = deterministic_poc_email_collections(r.mailbox, r.source_system, r.folder)
            for slug in slugs:
                cid = col_map.get(slug)
                if cid:
                    batch_links.append(
                        {"email_id": r.id, "collection_id": cid, "custom_metadata": {}}
                    )
        if batch_links:
            await db.execute(
                pg_insert(EmailCollection).values(batch_links).on_conflict_do_nothing()
            )
            await db.commit()
            links_inserted += len(batch_links)
        emails_mapped += len(rows)

    return {
        "emails_mapped": emails_mapped,
        "email_collection_links_created": links_inserted,
        "docs_mapped": len(unassigned_docs),
        "doc_collection_links_created": len(doc_links),
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
    }
