import { getHttpClient } from "@/services/http/client-pool";

export interface CollectionBrief {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly emailCount: number;
  readonly docCount: number;
}

export interface SecurityGroupItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly externalId: string | null;
  readonly description: string;
  readonly collections: readonly CollectionBrief[];
  readonly emailCount: number;
  readonly docCount: number;
}

export interface MockUserItem {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  readonly roleLabel: string;
  readonly isAdmin: boolean;
  readonly securityGroupSlugs: readonly string[];
  readonly securityGroupNames: readonly string[];
}

export interface SecurityMeData {
  readonly authMode: string;
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  readonly roleLabel: string;
  readonly isAdmin: boolean;
  readonly authorizedSecurityGroups: readonly SecurityGroupItem[];
  readonly totalAccessibleEmails: number;
  readonly totalAccessibleDocuments: number;
}

function adaptCollection(raw: Record<string, unknown>): CollectionBrief {
  return {
    id: String(raw.id ?? ""),
    slug: String(raw.slug ?? ""),
    name: String(raw.name ?? ""),
    description: String(raw.description ?? ""),
    emailCount: Number(raw.email_count ?? 0),
    docCount: Number(raw.doc_count ?? 0),
  };
}

function adaptSecurityGroup(raw: Record<string, unknown>): SecurityGroupItem {
  const rawCols = Array.isArray(raw.collections) ? raw.collections : [];
  return {
    id: String(raw.id ?? ""),
    slug: String(raw.slug ?? ""),
    name: String(raw.name ?? ""),
    externalId: raw.external_id ? String(raw.external_id) : null,
    description: String(raw.description ?? ""),
    collections: rawCols.map((c) => adaptCollection((c ?? {}) as Record<string, unknown>)),
    emailCount: Number(raw.email_count ?? 0),
    docCount: Number(raw.doc_count ?? 0),
  };
}

export const securityApi = {
  async listMockUsers(signal?: AbortSignal): Promise<MockUserItem[]> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>[]>("/api/v1/security/mock-users", {
      signal,
    });
    const list = Array.isArray(data) ? data : [];
    return list.map((u) => ({
      id: String(u.id ?? ""),
      username: String(u.username ?? ""),
      displayName: String(u.display_name ?? ""),
      email: String(u.email ?? ""),
      roleLabel: String(u.role_label ?? ""),
      isAdmin: Boolean(u.is_admin),
      securityGroupSlugs: Array.isArray(u.security_group_slugs)
        ? u.security_group_slugs.map(String)
        : [],
      securityGroupNames: Array.isArray(u.security_group_names)
        ? u.security_group_names.map(String)
        : [],
    }));
  },

  async getMe(mockUserId?: string, signal?: AbortSignal): Promise<SecurityMeData> {
    const client = getHttpClient();
    const { data } = await client.get<Record<string, unknown>>("/api/v1/security/me", {
      headers: mockUserId ? { "X-Mock-User-Id": mockUserId } : undefined,
      signal,
    });
    const rawSgs = Array.isArray(data.authorized_security_groups)
      ? data.authorized_security_groups
      : [];
    return {
      authMode: String(data.auth_mode ?? "mock"),
      userId: String(data.user_id ?? ""),
      username: String(data.username ?? ""),
      displayName: String(data.display_name ?? ""),
      email: String(data.email ?? ""),
      roleLabel: String(data.role_label ?? ""),
      isAdmin: Boolean(data.is_admin),
      authorizedSecurityGroups: rawSgs.map((sg) =>
        adaptSecurityGroup((sg ?? {}) as Record<string, unknown>)
      ),
      totalAccessibleEmails: Number(data.total_accessible_emails ?? 0),
      totalAccessibleDocuments: Number(data.total_accessible_documents ?? 0),
    };
  },
};
