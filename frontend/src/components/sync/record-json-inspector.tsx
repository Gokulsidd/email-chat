"use client";

import { useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Database,
  RefreshCw,
  Server,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSampleStorageRecord } from "@/hooks/use-sync-manager";
import { copyTextSafely } from "@/lib/security-utils";
import { cn } from "@/lib/utils";
import type { SampleRecordKind } from "@/services/domains/sync.api";

const RECORD_KINDS: readonly { id: SampleRecordKind; label: string }[] = [
  { id: "email_attachment", label: "Email + Attachment" },
  { id: "email_enron", label: "Enron Email" },
  { id: "document", label: "Enterprise Doc" },
];

export function RecordJsonInspector() {
  const [kind, setKind] = useState<SampleRecordKind>("email_attachment");
  const [offset, setOffset] = useState(0);
  const [copiedPane, setCopiedPane] = useState<"pg" | "vespa" | null>(null);

  const sampleQuery = useSampleStorageRecord(kind, offset);
  const data = sampleQuery.data;

  const pgJsonText = data ? JSON.stringify(data.postgres_json, null, 2) : "";
  const vespaJsonText = data ? JSON.stringify(data.vespa_json, null, 2) : "";

  const handleCopy = async (pane: "pg" | "vespa", text: string) => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedPane(pane);
      setTimeout(() => setCopiedPane(null), 1600);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-border bg-surface p-4 sm:p-5">
      {/* Section Header & Sample Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">
              Live Single-Record Storage Structure (PostgreSQL JSON vs Vespa Document)
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Inspect 1 real record side-by-side to see exactly what PostgreSQL stores vs the exact
            denormalized JSON payload sent to Vespa (plus Vespa&apos;s derived 768d vector &amp;
            BM25 index).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
            {RECORD_KINDS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setKind(item.id);
                  setOffset(0);
                }}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                  kind === item.id
                    ? "bg-surface-elevated text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setOffset((n) => (n + 1) % 10)}
            disabled={sampleQuery.isFetching}
            className="h-7 gap-1 text-xs"
          >
            <RefreshCw className={cn("h-3 w-3", sampleQuery.isFetching && "animate-spin")} />
            Next Sample
          </Button>
        </div>
      </div>

      {sampleQuery.isPending ? (
        <div className="rounded-lg border border-border bg-background/50 px-4 py-8 text-center text-xs text-muted-foreground">
          Loading real stored record from PostgreSQL &amp; Vespa...
        </div>
      ) : sampleQuery.isError || !data ? (
        <div className="rounded-lg border border-border bg-background/50 px-4 py-6 text-center text-xs text-muted-foreground">
          Could not load sample record for this type yet.
        </div>
      ) : (
        <>
          {/* Active Record Title & Field Transformation Map */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{data.label}</span>
                <code className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  id: {data.record_id}
                </code>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge tone={data.vespa_synced ? "success" : "warning"}>
                  {data.vespa_synced ? "vespa_synced = true" : "vespa_synced = false"}
                </Badge>
                {data.vespa_live_verified ? (
                  <Badge tone="neutral" className="font-mono">
                    Live in Vespa ✓
                  </Badge>
                ) : null}
              </div>
            </div>

            {/* Field-by-field Transformation Mapping Chips */}
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {data.field_mappings.map((m) => (
                <div
                  key={`${m.pg}-${m.vespa}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0 truncate font-mono text-[10px] text-secondary-foreground">
                    <span>{m.pg}</span>
                    <ArrowRight className="mx-1 inline h-2.5 w-2.5 text-muted-foreground" />
                    <span className="text-foreground">{m.vespa}</span>
                  </div>
                  <span className="shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                    {m.tier}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Side-by-Side Raw JSON Panes */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Left: PostgreSQL Stored Row */}
            <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background/70">
              <div className="flex items-center justify-between border-b border-border bg-surface px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Database className="h-3.5 w-3.5 text-muted-foreground" />
                  1. Stored in PostgreSQL (Normalized Tables)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy("pg", pgJsonText)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
                >
                  {copiedPane === "pg" ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-[420px] overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-secondary-foreground">
                {pgJsonText}
              </pre>
            </div>

            {/* Right: Vespa Feed Payload + Derived Vector Spec */}
            <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background/70">
              <div className="flex items-center justify-between border-b border-border bg-surface px-3 py-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Server className="h-3.5 w-3.5 text-muted-foreground" />
                  2. Sent to Vespa (Flat Search Doc + 768d Vector)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy("vespa", vespaJsonText)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
                >
                  {copiedPane === "vespa" ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-[420px] overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-secondary-foreground">
                {vespaJsonText}
              </pre>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
