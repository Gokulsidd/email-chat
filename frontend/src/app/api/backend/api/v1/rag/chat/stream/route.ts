import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INTERNAL_API_URL = (process.env.INTERNAL_API_URL || "http://127.0.0.1:8000").replace(
  /\/+$/,
  ""
);

/**
 * Zero-buffer streaming SSE proxy to FastAPI `/api/v1/rag/chat/stream`.
 * Takes precedence over `next.config.mjs` rewrites so Server-Sent Events
 * flush immediately token-by-token and propagate client AbortSignal.
 */
export async function POST(request: NextRequest) {
  const bodyText = await request.text();

  let upstream: Response;
  try {
    upstream = await fetch(`${INTERNAL_API_URL}/api/v1/rag/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(request.headers.get("x-request-id")
          ? { "X-Request-ID": request.headers.get("x-request-id")! }
          : {}),
        ...(request.headers.get("x-mock-user-id")
          ? { "X-Mock-User-Id": request.headers.get("x-mock-user-id")! }
          : {}),
        ...(request.headers.get("x-security-groups") !== null
          ? { "X-Security-Groups": request.headers.get("x-security-groups")! }
          : {}),
        ...(request.headers.get("authorization")
          ? { Authorization: request.headers.get("authorization")! }
          : {}),
      },
      body: bodyText,
      signal: request.signal,
      cache: "no-store",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to reach backend stream.";
    return new Response(JSON.stringify({ detail: message }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!upstream.ok || !upstream.body) {
    const errBody = await upstream.text().catch(() => "");
    return new Response(errBody || JSON.stringify({ detail: `Upstream HTTP ${upstream.status}` }), {
      status: upstream.status || 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
