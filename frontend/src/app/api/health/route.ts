import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();

  return NextResponse.json(
    {
      status: "ok",
      service: "vespa-poc-frontend",
      timestampUtc: new Date().toISOString(),
      runtime: {
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime() * 10) / 10,
        memory: {
          rssBytes: mem.rss,
          heapUsedBytes: mem.heapUsed,
          heapTotalBytes: mem.heapTotal,
          externalBytes: mem.external,
          arrayBuffersBytes: mem.arrayBuffers,
        },
        cpu: {
          userMs: Math.round((cpu.user / 1000) * 100) / 100,
          systemMs: Math.round((cpu.system / 1000) * 100) / 100,
        },
      },
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
