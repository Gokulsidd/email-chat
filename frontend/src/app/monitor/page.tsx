import { PhasePlaceholder } from "@/components/shared/phase-placeholder";

export default function MonitorPage() {
  return (
    <PhasePlaceholder
      phase="UI Phase 5"
      title="Backend Observability & Structured Logs"
      description="Live FastAPI HTTP metrics, per-route latency breakdown, Postgres & Vespa dependency probes, and filterable X-Request-ID log console."
      plannedItems={[
        "KPI cards: uptime, total requests, error rate %, average latency",
        "Per-route latency & status table (/api/v1/monitor/metrics)",
        "Live log stream filterable by level, logger name, and X-Request-ID (/api/v1/monitor/logs)",
      ]}
    />
  );
}
