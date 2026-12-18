import { APP_CONFIG, type ConnectorSource } from "@/config/constants";
import { encodeSafePathSegment } from "@/lib/security-utils";
import { adaptConnectorList } from "@/services/adapters/monitor-adapter";
import type { ConnectorStatus } from "@/services/adapters/types";
import { getHttpClient } from "@/services/http/client-pool";

export const connectorsApi = {
  async list(signal?: AbortSignal): Promise<ConnectorStatus[]> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/connectors", {
      signal,
    });
    return adaptConnectorList(data);
  },

  async uploadFile(
    sourceSystem: ConnectorSource,
    file: File,
    options?: { title?: string; syncToVespa?: boolean },
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const client = getHttpClient({ timeout: APP_CONFIG.uploadTimeoutMs });
    const safeSource = encodeSafePathSegment(sourceSystem);
    const formData = new FormData();
    formData.append("file", file);
    if (options?.title) formData.append("title", options.title);
    formData.append("sync_to_vespa", String(options?.syncToVespa ?? true));

    const { data } = await client.post<Record<string, unknown>>(
      `/api/v1/connectors/${safeSource}/upload`,
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
        signal,
      }
    );
    return data;
  },
};
