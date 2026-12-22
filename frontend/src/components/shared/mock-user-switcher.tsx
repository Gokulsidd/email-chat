"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import { useMockUsers, useSecurityMe, useSwitchMockUser } from "@/hooks/use-security";
import { cn } from "@/lib/utils";
import { useSecurityStore } from "@/store/security-store";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function MockUserSwitcher() {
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

  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const usersQuery = useMockUsers();
  const meQuery = useSecurityMe();
  const switchUser = useSwitchMockUser();

  const users = usersQuery.data ?? [];
  const currentUser =
    users.find((u) => u.username === activeMockUser) ??
    (meQuery.data
      ? {
          id: meQuery.data.userId,
          username: meQuery.data.username,
          displayName: meQuery.data.displayName,
          email: meQuery.data.email,
          roleLabel: meQuery.data.roleLabel,
          isAdmin: meQuery.data.isAdmin,
          securityGroupSlugs: meQuery.data.authorizedSecurityGroups.map((g) => g.slug),
          securityGroupNames: meQuery.data.authorizedSecurityGroups.map((g) => g.name),
        }
      : null);

  const label = mounted && currentUser ? currentUser.displayName : "User";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Switch user"
        title={currentUser ? `${currentUser.displayName} (${currentUser.roleLabel})` : "Switch user"}
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface px-2 text-xs text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
      >
        <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-surface-elevated font-mono text-[9px] font-semibold text-foreground ring-1 ring-border-strong">
          {mounted && currentUser ? initialsFor(currentUser.displayName) : "··"}
        </span>
        <span className="max-w-[110px] truncate font-medium">{label}</span>
        <ChevronDown className="h-3 w-3 text-muted-foreground" />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="Select user"
          className="animate-enter absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-lg border border-border-strong bg-surface-elevated p-1 shadow-xl"
        >
          {usersQuery.isPending ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">Loading...</p>
          ) : users.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No users available</p>
          ) : (
            users.map((u) => {
              const isSelected = u.username === activeMockUser;
              return (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  title={`${u.roleLabel} · ${u.securityGroupNames.join(", ")}`}
                  onClick={() => {
                    if (!isSelected) {
                      switchUser(u.username);
                    }
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                    isSelected
                      ? "bg-surface text-foreground font-medium"
                      : "text-secondary-foreground hover:bg-surface-hover/70 hover:text-foreground"
                  )}
                >
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-border-strong bg-background font-mono text-[8.5px] font-semibold text-foreground">
                    {initialsFor(u.displayName)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{u.displayName}</span>
                  {isSelected ? (
                    <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
