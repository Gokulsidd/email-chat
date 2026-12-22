"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-keys";
import {
  securityApi,
  type CollectionBrief,
  type MockUserItem,
  type SecurityMeData,
} from "@/services/domains/security.api";
import { useChatStore } from "@/store/chat-store";
import { useSecurityStore } from "@/store/security-store";

export function useMockUsers() {
  return useQuery<MockUserItem[]>({
    queryKey: queryKeys.security.mockUsers(),
    queryFn: ({ signal }) => securityApi.listMockUsers(signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

export function useSecurityMe() {
  const activeMockUser = useSecurityStore((s) => s.activeMockUser);
  const hydrateClientUser = useSecurityStore((s) => s.hydrateClientUser);
  const syncAuthorizedSgs = useSecurityStore((s) => s.syncAuthorizedSgs);

  useEffect(() => {
    hydrateClientUser();
  }, [hydrateClientUser]);

  const query = useQuery<SecurityMeData>({
    queryKey: queryKeys.security.me(activeMockUser),
    queryFn: ({ signal }) => securityApi.getMe(activeMockUser, signal),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (query.data) {
      const slugs = query.data.authorizedSecurityGroups.map((sg) => sg.slug);
      syncAuthorizedSgs(query.data.username, slugs);
    }
  }, [query.data, syncAuthorizedSgs]);

  return query;
}

/**
 * Returns the deduplicated list of Collections accessible under the currently selected SGs.
 */
export function useAccessibleCollections(): readonly CollectionBrief[] {
  const meQuery = useSecurityMe();
  const selectedSgSlugs = useSecurityStore((s) => s.selectedSgSlugs);

  return useMemo(() => {
    const groups = meQuery.data?.authorizedSecurityGroups ?? [];
    if (groups.length === 0 || selectedSgSlugs.length === 0) return [];
    const activeSet = new Set(selectedSgSlugs);
    const seen = new Map<string, CollectionBrief>();
    for (const sg of groups) {
      if (!activeSet.has(sg.slug)) continue;
      for (const col of sg.collections) {
        if (!seen.has(col.slug)) {
          seen.set(col.slug, col);
        }
      }
    }
    return Array.from(seen.values());
  }, [meQuery.data, selectedSgSlugs]);
}

export function useSwitchMockUser() {
  const queryClient = useQueryClient();
  const setActiveMockUser = useSecurityStore((s) => s.setActiveMockUser);
  const resetForUserSwitch = useChatStore((s) => s.resetForUserSwitch);

  return (username: string) => {
    setActiveMockUser(username);
    resetForUserSwitch(username);
    void queryClient.invalidateQueries({ queryKey: queryKeys.security.all });
    void queryClient.invalidateQueries({ queryKey: queryKeys.emails.all });
    void queryClient.invalidateQueries({ queryKey: queryKeys.connectors.all });
  };
}
