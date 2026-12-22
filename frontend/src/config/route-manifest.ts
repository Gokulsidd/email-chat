export interface RouteManifestEntry {
  readonly path: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly icon: "sparkles" | "tasks" | "search" | "refresh" | "cpu" | "plug" | "activity";
  readonly phase: string;
  readonly ready: boolean;
  readonly requiresTaskOs?: boolean;
}

/** Single source of truth for route navigation, shell visibility, and phase status. */
export const ROUTE_MANIFEST: readonly RouteManifestEntry[] = Object.freeze([
  {
    path: "/",
    label: "Agentic Chat",
    shortLabel: "Chat",
    description: "Gemini-style Agentic AI RAG workspace with hybrid citations & trace",
    icon: "sparkles",
    phase: "UI Phase 2",
    ready: true,
  },
  {
    path: "/tasks",
    label: "Task Dashboard",
    shortLabel: "Tasks",
    description: "Executive AI Task Management analytics, SLA radar, queues & email handoffs",
    icon: "tasks",
    phase: "Task OS",
    ready: true,
    requiresTaskOs: true,
  },
  {
    path: "/explorer",
    label: "Search Explorer",
    shortLabel: "Explorer",
    description: "Compare Vespa BM25, Semantic HNSW, and Hybrid RRF + Golden Eval",
    icon: "search",
    phase: "UI Phase 3",
    ready: true,
  },
  {
    path: "/sync",
    label: "Sync Manager",
    shortLabel: "Sync",
    description: "Control PostgreSQL -> Vespa embedding sync, batch ingest, and parity",
    icon: "refresh",
    phase: "UI Phase 3b",
    ready: true,
  },
  {
    path: "/hardware",
    label: "Hardware Usage",
    shortLabel: "Hardware",
    description: "Live nested CPU, RAM, GPU VRAM, disk, daemon, and index telemetry",
    icon: "cpu",
    phase: "UI Phase 3c",
    ready: true,
  },
  {
    path: "/connectors",
    label: "Connectors & Upload",
    shortLabel: "Connectors",
    description: "Manage OneDrive, Outlook, Exchange, Laserfiche & Enron ingestion",
    icon: "plug",
    phase: "UI Phase 4",
    ready: true,
  },
  {
    path: "/monitor",
    label: "Observability",
    shortLabel: "Monitor",
    description: "Live FastAPI HTTP metrics, request traces, and structured logs",
    icon: "activity",
    phase: "UI Phase 5",
    ready: true,
  },
]);

export function findRouteEntry(pathname: string): RouteManifestEntry | undefined {
  if (pathname === "/") {
    return ROUTE_MANIFEST[0];
  }
  return ROUTE_MANIFEST.find((r) => r.path !== "/" && pathname.startsWith(r.path));
}
