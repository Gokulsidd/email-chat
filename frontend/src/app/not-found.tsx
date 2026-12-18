import Link from "next/link";

import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24 text-center">
      <p className="font-mono text-xs uppercase tracking-widest text-[var(--accent)]">404</p>
      <h1 className="text-2xl font-semibold text-[var(--text-primary)]">Page not found</h1>
      <p className="text-sm text-[var(--text-secondary)]">
        The workspace route you requested does not exist.
      </p>
      <Link href="/">
        <Button variant="primary">Return to Workspace</Button>
      </Link>
    </div>
  );
}
