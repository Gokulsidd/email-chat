import { getHttpClient } from "@/services/http/client-pool";

export interface HardwareBreakdownItem {
  readonly id: "vespa" | "ollama" | "api" | "postgres" | "frontend" | string;
  readonly label: string;
  readonly container: string;
  readonly ram_bytes: number;
  readonly vram_bytes: number;
  readonly disk_bytes: number;
  readonly cpu_pct: number;
  readonly status: string;
}

export interface VespaDaemonMetric {
  readonly name: string;
  readonly label: string;
  readonly role: string;
  readonly status: string;
  readonly rss_bytes: number;
  readonly virt_bytes: number;
  readonly cpu_cores_pct: number;
  readonly cpu_util_pct: number;
  readonly heap_free_bytes: number | null;
}

export interface VespaSchemaMetric {
  readonly schema: string;
  readonly active_docs: number;
  readonly ready_docs: number;
  readonly total_docs: number;
  readonly allocated_ram_bytes: number;
  readonly disk_bytes: number;
  readonly wal_bytes: number;
  readonly docs_matched_rate: number;
  readonly tensor_spec: string;
  readonly paged_fields: readonly string[];
}

export interface VespaThreadpoolMetric {
  readonly name: string;
  readonly active_threads: number;
  readonly max_threads: number;
  readonly queue_max: number;
  readonly queue_capacity: number;
}

export interface VespaGcMetric {
  readonly collector: string;
  readonly avg_ms: number;
  readonly max_ms: number;
}

export interface OllamaLoadedModel {
  readonly name: string;
  readonly size_bytes: number;
  readonly vram_bytes: number;
  readonly ram_offload_bytes: number;
  readonly gpu_pct: number;
  readonly cpu_pct: number;
  readonly parameter_size: string;
  readonly quantization: string;
  readonly family: string;
  readonly context_length: number;
  readonly runner: string;
  readonly expires_at: string | null;
}

export interface OllamaInstalledModel {
  readonly name: string;
  readonly size_bytes: number;
  readonly family: string;
  readonly parameter_size: string;
  readonly quantization: string;
  readonly is_loaded: boolean;
  readonly is_active_config: boolean;
}

export interface PostgresIndexMetric {
  readonly index_name: string;
  readonly size_bytes: number;
  readonly idx_scans: number;
}

export interface PostgresTableMetric {
  readonly table_name: string;
  readonly total_bytes: number;
  readonly heap_bytes: number;
  readonly toast_bytes: number;
  readonly index_bytes: number;
  readonly live_rows: number;
  readonly dead_rows: number;
  readonly seq_scans: number;
  readonly idx_scans: number;
  readonly indexes: readonly PostgresIndexMetric[];
}

export interface VolumeEntryMetric {
  readonly name: string;
  readonly kind: "directory" | "file" | string;
  readonly size_bytes: number;
  readonly file_count: number;
}

export interface ApiVolumeMetric {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly exists: boolean;
  readonly used_bytes: number;
  readonly fs_total_bytes: number;
  readonly fs_free_bytes: number;
  readonly entries: readonly VolumeEntryMetric[];
}

export interface CapacityProjectionTier {
  readonly emails: number;
  readonly vespa_index_ram_bytes: number;
  readonly total_ram_estimate_bytes: number;
  readonly vespa_disk_bytes: number;
  readonly postgres_disk_bytes: number;
}

export interface HardwareUsageSnapshot {
  readonly collected_at: string;
  readonly collection_ms: number;
  readonly host_vm: {
    readonly cpu_cores: number;
    readonly cpu_model: string;
    readonly load_1m: number;
    readonly load_5m: number;
    readonly load_15m: number;
    readonly ram_total_bytes: number;
    readonly ram_used_bytes: number;
    readonly ram_available_bytes: number;
    readonly ram_cached_bytes: number;
    readonly ram_utilization_pct: number;
    readonly swap_total_bytes: number;
    readonly swap_used_bytes: number;
    readonly uptime_seconds: number;
  };
  readonly summary: {
    readonly project_ram_bytes: number;
    readonly project_vram_bytes: number;
    readonly project_disk_bytes: number;
    readonly ram_share_of_vm_pct: number;
    readonly healthy_services: number;
    readonly total_services: number;
    readonly breakdown: readonly HardwareBreakdownItem[];
  };
  readonly services: {
    readonly vespa: {
      readonly status: string;
      readonly container: string;
      readonly latency_ms: number;
      readonly total_rss_bytes: number;
      readonly total_virt_bytes: number;
      readonly total_cpu_pct: number;
      readonly total_disk_bytes: number;
      readonly total_wal_bytes: number;
      readonly guardrails: {
        readonly max_memory_utilization_pct?: number;
        readonly max_disk_utilization_pct?: number;
        readonly proton_memory_pct?: number;
        readonly proton_disk_pct?: number;
        readonly feeding_blocked?: boolean;
        readonly nodes_above_limit?: number;
      };
      readonly daemons: readonly VespaDaemonMetric[];
      readonly schemas: readonly VespaSchemaMetric[];
      readonly threadpools: readonly VespaThreadpoolMetric[];
      readonly gc: readonly VespaGcMetric[];
      readonly query_stats: {
        readonly qps?: number;
        readonly avg_latency_ms?: number;
        readonly p95_latency_ms?: number;
        readonly feed_ops_rate?: number;
      };
    };
    readonly ollama: {
      readonly status: string;
      readonly base_url: string;
      readonly configured_model: string;
      readonly latency_ms: number;
      readonly total_vram_bytes: number;
      readonly total_ram_offload_bytes: number;
      readonly total_loaded_bytes: number;
      readonly gpu_offload_pct: number;
      readonly total_disk_models_bytes: number;
      readonly loaded_models: readonly OllamaLoadedModel[];
      readonly installed_models: readonly OllamaInstalledModel[];
    };
    readonly postgres: {
      readonly status: string;
      readonly container: string;
      readonly latency_ms: number;
      readonly database_name: string;
      readonly db_size_bytes: number;
      readonly server_version: string;
      readonly memory_config: {
        readonly shared_buffers?: string;
        readonly work_mem?: string;
        readonly effective_cache_size?: string;
        readonly maintenance_work_mem?: string;
        readonly max_connections?: number;
      };
      readonly activity: {
        readonly active_connections?: number;
        readonly idle_connections?: number;
        readonly total_connections?: number;
        readonly cache_hit_ratio_pct?: number;
        readonly blks_hit?: number;
        readonly blks_read?: number;
        readonly xact_commit?: number;
        readonly xact_rollback?: number;
        readonly temp_bytes?: number;
      };
      readonly tables: readonly PostgresTableMetric[];
    };
    readonly api: {
      readonly status: string;
      readonly container: string;
      readonly pid: number;
      readonly python_version: string;
      readonly rss_bytes: number;
      readonly vms_bytes: number;
      readonly peak_rss_bytes: number;
      readonly threads: number;
      readonly open_fds: number;
      readonly cpu_user_sec: number;
      readonly cpu_sys_sec: number;
      readonly uptime_seconds: number;
      readonly subsystems: {
        readonly query_embedder: {
          readonly model: string;
          readonly dims: number;
          readonly loaded: boolean;
          readonly cache_entries: number;
          readonly cache_maxsize: number;
        };
        readonly cross_encoder: {
          readonly model: string;
          readonly loaded: boolean;
        };
        readonly log_ring_buffer: {
          readonly entries: number;
          readonly capacity: number;
        };
        readonly sync_worker: {
          readonly state: string;
          readonly concurrency: number;
          readonly total_synced_session: number;
        };
      };
      readonly volumes: readonly ApiVolumeMetric[];
    };
    readonly frontend: {
      readonly status: string;
      readonly container: string;
      readonly latency_ms: number;
      readonly node_version: string;
      readonly uptime_seconds: number;
      readonly memory: {
        readonly rss_bytes: number;
        readonly heap_used_bytes: number;
        readonly heap_total_bytes: number;
        readonly external_bytes: number;
        readonly array_buffers_bytes: number;
      };
      readonly cpu: {
        readonly user_ms: number;
        readonly system_ms: number;
      };
    };
  };
  readonly capacity_projections: {
    readonly observed_vespa_emails: number;
    readonly observed_postgres_emails: number;
    readonly vespa_ram_bytes_per_email: number;
    readonly vespa_disk_bytes_per_email: number;
    readonly postgres_disk_bytes_per_email: number;
    readonly tiers: readonly CapacityProjectionTier[];
  };
}

export async function fetchHardwareUsage(): Promise<HardwareUsageSnapshot> {
  const client = getHttpClient();
  const { data } = await client.get<HardwareUsageSnapshot>("/api/v1/monitor/hardware");
  return data;
}
