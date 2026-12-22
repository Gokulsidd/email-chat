"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";

import { useSecurityMe } from "@/hooks/use-security";
import { cn, formatNumber } from "@/lib/utils";
import { useSecurityStore } from "@/store/security-store";

interface SecurityGroupSelectorProps {
  align?: "left" | "right";
  className?: string;
}

export function SecurityGroupSelector({
  align = "right",
  className,
}: SecurityGroupSelectorProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const meQuery = useSecurityMe();
  const selectedSgSlugs = useSecurityStore((s) => s.selectedSgSlugs);
  const toggleSgSlug = useSecurityStore((s) => s.toggleSgSlug);
  const selectAllSgs = useSecurityStore((s) => s.selectAllSgs);
  const clearAllSgs = useSecurityStore((s) => s.clearAllSgs);

  const authorizedGroups = useMemo(
    () => meQuery.data?.authorizedSecurityGroups ?? [],
    [meQuery.data]
  );
  const authorizedSlugs = useMemo(
    () => authorizedGroups.map((g) => g.slug),
    [authorizedGroups]
  );

  const selectedGroups = useMemo(() => {
    const activeSet = new Set(selectedSgSlugs);
    return authorizedGroups.filter((g) => activeSet.has(g.slug));
  }, [authorizedGroups, selectedSgSlugs]);

  const allSelected =
    authorizedGroups.length > 0 && selectedGroups.length === authorizedGroups.length;
  const noneSelected = mounted && !meQuery.isPending && selectedGroups.length === 0;

  const triggerLabel = useMemo(() => {
    if (!mounted || meQuery.isPending) return "SG";
    if (selectedGroups.length === 0) return "Select SG";
    if (allSelected && authorizedGroups.length > 1) {
      return `All SGs (${authorizedGroups.length})`;
    }
    if (selectedGroups.length === 1) return selectedGroups[0].name;
    return `${selectedGroups[0].name} +${selectedGroups.length - 1}`;
  }, [mounted, meQuery.isPending, selectedGroups, allSelected, authorizedGroups.length]);

  return (
    <div ref={containerRef} className={cn("relative inline-flex items-center", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select Security Groups"
        title="Security Group filter"
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors cursor-pointer",
          noneSelected
            ? "border-amber-500/50 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15"
            : "border-border bg-surface text-foreground hover:border-border-strong hover:bg-surface-hover"
        )}
      >
        {noneSelected ? (
          <ShieldAlert className="h-3 w-3 shrink-0 text-amber-400" />
        ) : (
          <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" />
        )}
        <span className="max-w-[140px] truncate font-medium">{triggerLabel}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label="Security Groups"
          className={cn(
            "animate-enter absolute top-full z-50 mt-1 w-60 overflow-hidden rounded-lg border border-border-strong bg-surface-elevated p-1 shadow-xl",
            align === "right" ? "right-0" : "left-0"
          )}
        >
          {/* Compact 1-line All / Clear bar */}
          <div className="mb-0.5 flex items-center justify-between border-b border-border/70 px-1.5 pb-1 pt-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => selectAllSgs(authorizedSlugs)}
              disabled={allSelected || authorizedSlugs.length === 0}
              className="font-medium text-foreground hover:underline disabled:opacity-35 cursor-pointer"
            >
              All groups
            </button>
            <button
              type="button"
              onClick={() => clearAllSgs()}
              disabled={selectedSgSlugs.length === 0}
              className="text-muted-foreground hover:text-foreground disabled:opacity-35 cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {authorizedGroups.map((sg) => {
              const checked = selectedSgSlugs.includes(sg.slug);
              const colTooltip = sg.collections.map((c) => c.name).join(", ");
              return (
                <button
                  key={sg.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  title={colTooltip ? `Collections: ${colTooltip}` : sg.name}
                  onClick={() => toggleSgSlug(sg.slug, authorizedSlugs)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                    checked
                      ? "bg-surface text-foreground"
                      : "text-secondary-foreground hover:bg-surface-hover/70 hover:text-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                      checked
                        ? "border-foreground bg-foreground text-background"
                        : "border-border-strong bg-background"
                    )}
                  >
                    {checked ? <Check className="h-2.5 w-2.5 stroke-[2.5]" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{sg.name}</span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                    {formatNumber(sg.emailCount)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
