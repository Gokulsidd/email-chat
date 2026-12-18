import Link from "next/link";
import { ArrowLeft, Construction } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface PhasePlaceholderProps {
  phase: string;
  title: string;
  description: string;
  plannedItems: readonly string[];
}

export function PhasePlaceholder({
  phase,
  title,
  description,
  plannedItems,
}: PhasePlaceholderProps) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-14 sm:px-6">
        <div className="space-y-3">
          <Badge tone="accent" className="font-mono">
            <Construction className="h-3 w-3" />
            Scheduled for {phase}
          </Badge>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          <p className="text-sm leading-relaxed text-secondary-foreground">{description}</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Planned Deliverables
          </p>
          <ul className="space-y-2 text-sm text-secondary-foreground">
            {plannedItems.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <Link href="/">
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Agentic Chat
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
