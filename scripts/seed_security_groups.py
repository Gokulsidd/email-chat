"""POC-ONLY CLI utility: seed Security Groups, Collections, Mock Users, backfill Postgres & patch Vespa ACLs.

Examples (inside the running API container):
    # 1. Seed entities + backfill Postgres mappings only (~3-5 sec for 80k emails):
    docker compose exec api python scripts/seed_security_groups.py

    # 2. Seed + backfill Postgres + fast Vespa Partial Updates (no re-embedding!):
    docker compose exec api python scripts/seed_security_groups.py --sync-vespa-acls --concurrency 24
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import AsyncSessionLocal, engine, init_db
from app.services.security_acls import (
    backfill_all_vespa_acls,
    backfill_postgres_poc_assignments,
    seed_poc_security_entities,
)
from app.services.vespa import vespa_client


async def run(args: argparse.Namespace) -> None:
    await init_db()
    if args.sync_vespa_acls:
        await vespa_client.start()

    try:
        output: dict = {}
        async with AsyncSessionLocal() as db:
            if not args.vespa_only:
                seeded = await seed_poc_security_entities(db)
                output["seeded"] = {
                    "security_groups": seeded["security_groups"],
                    "collections": seeded["collections"],
                    "mock_users": seeded["mock_users"],
                }
                print("[seed] " + json.dumps(output["seeded"]), flush=True)

                pg_res = await backfill_postgres_poc_assignments(db, chunk_size=args.pg_chunk_size)
                output["postgres_backfill"] = pg_res
                print("[postgres-backfill] " + json.dumps(pg_res), flush=True)

            if args.sync_vespa_acls or args.vespa_only:
                def _on_progress(batch: int, updated: int, total: int, nf: int, errs: int) -> None:
                    if batch == 1 or batch % 10 == 0 or updated >= total:
                        print(
                            f"[vespa-partial-update] batch={batch} updated={updated}/{total} not_found={nf} batch_errors={errs}",
                            flush=True,
                        )

                vespa_res = await backfill_all_vespa_acls(
                    db,
                    batch_size=args.vespa_batch_size,
                    concurrency=args.concurrency,
                    progress_cb=_on_progress,
                )
                output["vespa_partial_update"] = vespa_res

        print(json.dumps(output, indent=2), flush=True)
    finally:
        if args.sync_vespa_acls or args.vespa_only:
            await vespa_client.close()
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="POC Security Group & Collection Seeder + Fast Vespa Partial-Update Backfill"
    )
    parser.add_argument(
        "--pg-chunk-size",
        type=int,
        default=5000,
        help="PostgreSQL batch size for mapping unassigned emails",
    )
    parser.add_argument(
        "--sync-vespa-acls",
        action="store_true",
        help="Also run fast Vespa Partial Updates (PUT assign) for all vespa_synced=True rows",
    )
    parser.add_argument(
        "--vespa-only",
        action="store_true",
        help="Skip Postgres seeding/backfill and only push Vespa Partial Updates",
    )
    parser.add_argument(
        "--vespa-batch-size",
        type=int,
        default=1000,
        help="Number of emails per Vespa partial-update batch",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=24,
        help="Concurrent HTTP PUT workers for Vespa partial updates",
    )
    args = parser.parse_args()
    asyncio.run(run(args))


if __name__ == "__main__":
    main()
