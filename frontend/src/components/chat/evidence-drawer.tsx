"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  FileText,
  Folder,
  Mail,
  Paperclip,
  User,
} from "lucide-react";

import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useEmailDetail } from "@/hooks/use-rag-chat";
import { copyTextSafely } from "@/lib/security-utils";
import { formatUnixDate } from "@/lib/utils";
import type { NormalizedApiError } from "@/services/adapters/response-adapter";
import type { RagCitation } from "@/services/adapters/types";

interface EvidenceDrawerProps {
  citation: RagCitation | null;
  onClose: () => void;
}

export function EvidenceDrawer({ citation, onClose }: EvidenceDrawerProps) {
  const [copied, setCopied] = useState(false);

  const isEmail = citation?.sourceType === "email";
  const emailQuery = useEmailDetail(citation?.documentId ?? null, Boolean(citation && isEmail));

  const dupFolders = Array.isArray(citation?.metadata?.duplicate_folders)
    ? (citation?.metadata?.duplicate_folders as string[])
    : [];

  const handleCopy = async () => {
    if (!citation) return;
    const text = emailQuery.data?.body || citation.contentSnippet;
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <Sheet open={Boolean(citation)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        {citation ? (
          <>
            <SheetHeader>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge tone="accent" className="font-mono">
                  {citation.citationId}
                </Badge>
                <Badge tone="neutral" className="font-mono">
                  {citation.sourceType === "email" ? (
                    <Mail className="h-3 w-3" />
                  ) : (
                    <FileText className="h-3 w-3" />
                  )}
                  {citation.sourceSystem}
                </Badge>
                <Badge tone="success" className="font-mono tabular-nums">
                  score {citation.score.toFixed(4)}
                </Badge>
              </div>
              <SheetTitle>{citation.title}</SheetTitle>
              <SheetDescription className="font-mono">
                ID: {citation.documentId}
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Metadata Block */}
              <div className="space-y-2 rounded-xl border border-border bg-surface p-4 text-xs">
                {citation.sender || emailQuery.data?.sender ? (
                  <div className="flex items-start gap-2">
                    <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <span className="text-muted-foreground">From: </span>
                      <span className="break-all font-mono text-foreground">
                        {emailQuery.data?.sender || citation.sender}
                      </span>
                    </div>
                  </div>
                ) : null}

                {emailQuery.data?.recipientsTo?.length ? (
                  <div className="pl-5.5">
                    <span className="text-muted-foreground">To: </span>
                    <span className="break-all font-mono text-secondary-foreground">
                      {emailQuery.data.recipientsTo.join(", ")}
                    </span>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-5.5 text-muted-foreground">
                  <span>Date: {formatUnixDate(citation.sentAt)}</span>
                  {emailQuery.data?.mailbox ? (
                    <span className="inline-flex items-center gap-1">
                      <Folder className="h-3 w-3" />
                      {emailQuery.data.mailbox}/{emailQuery.data.folder}
                    </span>
                  ) : null}
                </div>

                {dupFolders.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 pl-5.5">
                    <span className="text-[11px] text-muted-foreground">
                      Deduplicated folders:
                    </span>
                    {dupFolders.map((f) => (
                      <span
                        key={f}
                        className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Attachments List */}
              {(emailQuery.data?.attachments?.length || citation.attachmentNames.length > 0) ? (
                <div className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <Paperclip className="h-3.5 w-3.5 text-accent" />
                    Attachments (
                    {emailQuery.data?.attachments?.length || citation.attachmentNames.length})
                  </h3>
                  <div className="space-y-2">
                    {emailQuery.data?.attachments?.length
                      ? emailQuery.data.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="rounded-xl border border-border bg-surface p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-foreground">
                                {att.filename}
                              </span>
                              <Badge tone="neutral" className="shrink-0 font-mono text-[10px]">
                                {att.attachmentKind}
                              </Badge>
                            </div>
                            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                              {att.contentType}
                              {att.sizeBytes ? ` · ${att.sizeBytes} bytes` : ""}
                            </p>
                            {att.extractedText ? (
                              <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-background p-2.5 font-mono text-[11px] text-secondary-foreground">
                                {att.extractedText.slice(0, 1000)}
                              </pre>
                            ) : null}
                          </div>
                        ))
                      : citation.attachmentNames.map((name) => (
                          <div
                            key={name}
                            className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground"
                          >
                            <Paperclip className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span className="truncate">{name}</span>
                          </div>
                        ))}
                  </div>
                </div>
              ) : null}

              {/* Full Body (Fetched from Postgres for Emails, or Snippet for Docs) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {isEmail ? "Full Email Content (PostgreSQL)" : "Retrieved Document Excerpt"}
                  </h3>
                  <Button variant="ghost" size="sm" onClick={handleCopy}>
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </Button>
                </div>

                {isEmail && emailQuery.isLoading ? (
                  <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-4/6" />
                  </div>
                ) : isEmail && emailQuery.isError ? (
                  <ErrorBanner
                    title="Could not load full email body"
                    message={(emailQuery.error as unknown as NormalizedApiError)?.message ?? "Failed to fetch record."}
                    onRetry={() => void emailQuery.refetch()}
                  />
                ) : (
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-secondary-foreground">
                      {emailQuery.data?.body || citation.contentSnippet || "(No body text)"}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

