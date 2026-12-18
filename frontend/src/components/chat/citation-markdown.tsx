"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import type { RagCitation } from "@/services/adapters/types";

interface CitationMarkdownProps {
  content: string;
  citations: readonly RagCitation[];
  onSelectCitation: (citation: RagCitation) => void;
}

const CITATION_RE = /(\[C\d+\])/g;

function renderTextWithCitations(
  text: string,
  citationMap: Map<string, RagCitation>,
  onSelect: (citation: RagCitation) => void
): React.ReactNode {
  const parts = text.split(CITATION_RE);
  if (parts.length === 1) return text;

  return parts.map((part, idx) => {
    const match = /^\[(C\d+)\]$/.exec(part);
    if (!match) return <React.Fragment key={idx}>{part}</React.Fragment>;

    const id = match[1];
    const citation = citationMap.get(id);
    if (!citation) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded border border-border bg-surface-elevated px-1 py-px font-mono text-[10.5px] text-muted-foreground"
        >
          {id}
        </span>
      );
    }

    return (
      <button
        key={idx}
        type="button"
        onClick={() => onSelect(citation)}
        title={`Inspect ${id}: ${citation.title}`}
        className="mx-0.5 inline-flex items-center rounded border border-border-strong bg-surface-elevated px-1.5 py-px font-mono text-[10.5px] font-medium text-foreground transition-colors hover:border-foreground/50 hover:bg-surface-hover cursor-pointer"
      >
        {id}
      </button>
    );
  });
}

function hydrateChildren(
  children: React.ReactNode,
  citationMap: Map<string, RagCitation>,
  onSelect: (citation: RagCitation) => void
): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === "string") {
      return renderTextWithCitations(child, citationMap, onSelect);
    }
    return child;
  });
}

export function CitationMarkdown({
  content,
  citations,
  onSelectCitation,
}: CitationMarkdownProps) {
  const citationMap = new Map<string, RagCitation>();
  for (const c of citations) {
    citationMap.set(c.citationId, c);
  }

  return (
    <div className="space-y-2.5 text-[14px] leading-[1.65] text-foreground">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => (
            <p className="text-foreground">
              {hydrateChildren(children, citationMap, onSelectCitation)}
            </p>
          ),
          li: ({ children }) => (
            <li className="text-secondary-foreground">
              {hydrateChildren(children, citationMap, onSelectCitation)}
            </li>
          ),
          ul: ({ children }) => (
            <ul className="list-disc space-y-1.5 pl-5">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>
          ),
          h1: ({ children }) => (
            <h1 className="pt-1 text-base font-semibold text-foreground">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="pt-1 text-sm font-semibold text-foreground">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="pt-0.5 text-sm font-medium text-foreground">{children}</h3>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          code: ({ children }) => (
            <code className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 font-mono text-[12px] text-foreground">
              {children}
            </code>
          ),
          pre: ({ children }) => (
            <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-foreground">
              {children}
            </pre>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-border bg-surface px-3 py-1.5 font-medium text-foreground">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/60 px-3 py-1.5 text-secondary-foreground">
              {children}
            </td>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
