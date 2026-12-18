"use client";

import { WifiOff } from "lucide-react";

import { useNetworkStatus } from "@/hooks/use-network-status";

export function NetworkStatusBanner() {
  const isOnline = useNetworkStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-xs font-medium text-amber-300"
    >
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      You are offline. Requests to the FastAPI & Vespa backend will resume once reconnected.
    </div>
  );
}
