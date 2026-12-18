import { encodeSafePathSegment } from "@/lib/security-utils";
import { adaptEmailDetail, adaptEmailStats } from "@/services/adapters/monitor-adapter";
import type { EmailDetailRecord, EmailStatsSummary } from "@/services/adapters/types";
import { getHttpClient } from "@/services/http/client-pool";

export const emailsApi = {
  async getStats(signal?: AbortSignal): Promise<EmailStatsSummary> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/emails/stats", {
      signal,
    });
    return adaptEmailStats(data);
  },

  async getDetail(emailId: string, signal?: AbortSignal): Promise<EmailDetailRecord> {
    const client = getHttpClient();
    const safeId = encodeSafePathSegment(emailId);
    const { data } = await client.get<Record<string, unknown>>(`/api/v1/emails/${safeId}`, {
      signal,
    });
    return adaptEmailDetail(data);
  },
};
