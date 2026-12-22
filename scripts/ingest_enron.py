"""CLI utility for incremental Enron CSV -> PostgreSQL ingestion and chunked Vespa sync.

Examples (inside the running API container):
    # Ingest 20,000 more emails into Postgres AND sync in 1,000-email Vespa batches:
    docker compose exec api python scripts/ingest_enron.py --limit 20000 --chunk-size 500 --sync --sync-batch-size 1000

    # Sync only (process any remaining unsynced emails in Postgres):
    docker compose exec api python scripts/ingest_enron.py --sync-only --sync-batch-size 1000 --concurrency 8
"""

import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import AsyncSessionLocal, engine, init_db
from app.services.email_sync import sync_emails_to_vespa
from app.services.enron import ingest_enron_incremental
from app.services.vespa import vespa_client


async def run(args: argparse.Namespace) -> None:
    await init_db()
    await vespa_client.start()
    try:
        output: dict = {}
        async with AsyncSessionLocal() as db:
            if not args.sync_only:
                col_slugs = (
                    [c.strip() for c in args.collection_slugs.split(",") if c.strip()]
                    if args.collection_slugs
                    else None
                )
                ingest_result = await ingest_enron_incremental(
                    db=db,
                    csv_path=args.csv_path,
                    limit=args.limit,
                    chunk_size=args.chunk_size,
                    reset=args.reset,
                    collection_slugs=col_slugs,
                    auto_assign_collections=not args.no_auto_assign_collections,
                )
                cp = ingest_result["checkpoint"]
                output["ingest"] = {
                    "start_row": ingest_result["start_row"],
                    "end_row": ingest_result["end_row"],
                    "rows_read": ingest_result["rows_read"],
                    "ingested_count": ingest_result["ingested_count"],
                    "skipped_count": ingest_result["skipped_count"],
                    "attachments_extracted": ingest_result["attachments_extracted"],
                    "eof_reached": ingest_result["eof_reached"],
                    "duration_ms": ingest_result["duration_ms"],
                    "checkpoint_last_row": cp.last_row_index,
                    "checkpoint_total_ingested": cp.total_ingested,
                    "checkpoint_total_attachments": cp.total_attachments,
                }
                print("[ingest] " + json.dumps(output["ingest"]), flush=True)

            if args.sync or args.sync_only:
                total_to_sync = args.sync_limit or (args.limit if not args.sync_only else 1_000_000)
                batch_size = max(1, args.sync_batch_size)
                synced_total = 0
                failed_total = 0
                duration_total_ms = 0.0
                batches = 0
                remaining = 0

                while synced_total + failed_total < total_to_sync:
                    this_batch = min(batch_size, total_to_sync - (synced_total + failed_total))
                    res = await sync_emails_to_vespa(
                        db=db,
                        limit=this_batch,
                        concurrency=args.concurrency,
                    )
                    batches += 1
                    synced_total += res["synced_count"]
                    failed_total += res["failed_count"]
                    duration_total_ms += res["duration_ms"]
                    remaining = res["remaining_unsynced"]
                    print(
                        f"[vespa-sync] batch={batches} synced={res['synced_count']} "
                        f"failed={res['failed_count']} cumulative_synced={synced_total} "
                        f"remaining={remaining} batch_ms={res['duration_ms']}",
                        flush=True,
                    )
                    if remaining == 0 or (res["synced_count"] == 0 and res["failed_count"] == 0):
                        break

                output["vespa_sync"] = {
                    "batches": batches,
                    "synced_count": synced_total,
                    "failed_count": failed_total,
                    "remaining_unsynced": remaining,
                    "duration_ms": round(duration_total_ms, 2),
                }

        print(json.dumps(output, indent=2), flush=True)
    finally:
        await vespa_client.close()
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Incremental Enron CSV -> Postgres -> Vespa loader")
    parser.add_argument("--csv-path", default=None, help="Override ENRON_CSV_PATH")
    parser.add_argument("--limit", type=int, default=2000, help="Rows to ingest in this incremental run")
    parser.add_argument("--chunk-size", type=int, default=500, help="Postgres commit batch size")
    parser.add_argument("--reset", action="store_true", help="Reset checkpoint to row 0")
    parser.add_argument("--sync", action="store_true", help="Sync unsynced Postgres emails to Vespa after ingest")
    parser.add_argument("--sync-only", action="store_true", help="Skip CSV ingest and only sync unsynced Postgres emails")
    parser.add_argument("--sync-limit", type=int, default=None, help="Max total emails to sync to Vespa")
    parser.add_argument("--sync-batch-size", type=int, default=1000, help="Emails per Vespa sync commit batch")
    parser.add_argument("--concurrency", type=int, default=8, help="Concurrent Vespa HTTP workers")
    parser.add_argument(
        "--collection-slugs",
        default=None,
        help="Optional comma-separated Collection slugs/UUIDs to assign every ingested row to.",
    )
    parser.add_argument(
        "--no-auto-assign-collections",
        action="store_true",
        help="Disable POC deterministic mailbox -> collection routing during ingest.",
    )
    args = parser.parse_args()
    asyncio.run(run(args))


if __name__ == "__main__":
    main()
