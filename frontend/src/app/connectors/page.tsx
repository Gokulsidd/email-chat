import { PhasePlaceholder } from "@/components/shared/phase-placeholder";

export default function ConnectorsPage() {
  return (
    <PhasePlaceholder
      phase="UI Phase 4"
      title="Enterprise Connectors & Binary Upload Hub"
      description="Manage OneDrive, Outlook, Exchange, Laserfiche, and Enron CSV ingestion pipelines with live PostgreSQL-to-Vespa sync telemetry."
      plannedItems={[
        "Live connector status cards with Postgres vs Vespa sync progress bars",
        "Drag-and-drop PDF, DOCX, XLSX, TXT, CSV, and EML uploader (/api/v1/connectors/{source}/upload)",
        "Incremental Enron batch loader and one-click Vespa HNSW sync controls",
      ]}
    />
  );
}
