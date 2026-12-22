export const queryKeys = {
  health: {
    all: ["health"] as const,
    api: () => [...queryKeys.health.all, "api"] as const,
    db: () => [...queryKeys.health.all, "db"] as const,
    vespa: () => [...queryKeys.health.all, "vespa"] as const,
  },
  emails: {
    all: ["emails"] as const,
    stats: () => [...queryKeys.emails.all, "stats"] as const,
    checkpoint: (pipeline = "enron_csv") =>
      [...queryKeys.emails.all, "checkpoint", pipeline] as const,
    list: (filters: Record<string, unknown>) =>
      [...queryKeys.emails.all, "list", filters] as const,
    detail: (id: string) => [...queryKeys.emails.all, "detail", id] as const,
    search: (params: Record<string, unknown>) =>
      [...queryKeys.emails.all, "vespa-search", params] as const,
  },
  connectors: {
    all: ["connectors"] as const,
    list: () => [...queryKeys.connectors.all, "list"] as const,
  },
  monitor: {
    all: ["monitor"] as const,
    metrics: () => [...queryKeys.monitor.all, "metrics"] as const,
    logs: (filters: Record<string, unknown>) =>
      [...queryKeys.monitor.all, "logs", filters] as const,
  },
  security: {
    all: ["security"] as const,
    mockUsers: () => [...queryKeys.security.all, "mock-users"] as const,
    me: (username: string) => [...queryKeys.security.all, "me", username] as const,
  },
  tasks: {
    all: ["tasks"] as const,
    capabilities: () => [...queryKeys.tasks.all, "capabilities"] as const,
    analytics: (user: string, params: Record<string, unknown>) =>
      [...queryKeys.tasks.all, "analytics", user, params] as const,
    list: (user: string, params: Record<string, unknown>) =>
      [...queryKeys.tasks.all, "list", user, params] as const,
    detail: (user: string, taskRef: string) =>
      [...queryKeys.tasks.all, "detail", user, taskRef] as const,
    linkableDocs: (user: string, q: string) =>
      [...queryKeys.tasks.all, "linkable-docs", user, q] as const,
  },
} as const;
