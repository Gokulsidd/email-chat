"use client";

const isDev = process.env.NODE_ENV === "development";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" data-theme="dark">
      <body className="flex min-h-dvh items-center justify-center bg-[#131314] p-6 text-[#e3e3e3]">
        <div className="max-w-md space-y-4 rounded-2xl border border-white/10 bg-[#1e1f20] p-6 text-center">
          <h1 className="text-lg font-semibold">Application Error</h1>
          <p className="text-sm text-[#c4c7c5]">
            {isDev
              ? error.message
              : "A fatal error occurred while rendering the workspace."}
          </p>
          {error.digest ? (
            <p className="font-mono text-xs text-[#8e918f]">Digest: {error.digest}</p>
          ) : null}
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-[#8ab4f8] px-4 py-2 text-sm font-medium text-[#0b1220] cursor-pointer"
          >
            Reload Workspace
          </button>
        </div>
      </body>
    </html>
  );
}
