"""CLI runner for the 12-case Golden RAG & Vespa Search Evaluation Suite."""

import asyncio
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.eval_suite import run_golden_evaluation
from app.services.vespa import vespa_client


async def _main() -> int:
    await vespa_client.start()
    try:
        report = await run_golden_evaluation(modes=["bm25", "semantic", "hybrid"], use_reranker=True)
    finally:
        await vespa_client.close()

    print(
        f"\n=== Golden Search Evaluation ({report['embedding_model']} {report['vector_dimensions']}d "
        f"{report['vector_cell_type']} + {report['reranker_model']}) ==="
    )
    for mode, stats in report["summary"].items():
        print(
            f"  {mode.upper():8s} | Pass: {stats['passed']:2d}/{stats['total']} ({stats['recall_at_5_pct']:5.1f}%) "
            f"| MRR: {stats['mrr']:.4f} | Avg: {stats['avg_latency_ms']:6.1f} ms | p95: {stats['p95_latency_ms']:6.1f} ms"
        )
    print("\n--- Hybrid Case-by-Case ---")
    for row in report["cases"]["hybrid"]:
        status = "PASS" if row["passed"] else "FAIL"
        print(
            f"  [{status}] {row['case_id']} ({row['category']}): rank={row['rank_found']} "
            f"({row['latency_ms']} ms) top={row['top_hit']}"
        )
    if "--json" in sys.argv:
        print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_main()))
