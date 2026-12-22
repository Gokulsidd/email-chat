"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-keys";
import {
  tasksApi,
  type TaskListQuery,
  type TaskPriority,
  type TaskStatus,
  type TaskUpdatePayload,
} from "@/services/domains/tasks.api";
import { useSecurityStore } from "@/store/security-store";

export function useTaskCapabilities() {
  return useQuery({
    queryKey: queryKeys.tasks.capabilities(),
    queryFn: ({ signal }) => tasksApi.capabilities(signal),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useTaskAnalytics(
  params: { date_window_days?: number; department?: string; team?: string } = {},
  enabled = true
) {
  const user = useSecurityStore((s) => s.activeMockUser);
  return useQuery({
    queryKey: queryKeys.tasks.analytics(user, params as Record<string, unknown>),
    queryFn: ({ signal }) => tasksApi.analytics(params, signal),
    enabled,
    staleTime: 10_000,
  });
}

export function useTaskList(params: TaskListQuery = {}, enabled = true) {
  const user = useSecurityStore((s) => s.activeMockUser);
  return useQuery({
    queryKey: queryKeys.tasks.list(user, params as Record<string, unknown>),
    queryFn: ({ signal }) => tasksApi.list(params, signal),
    enabled,
    staleTime: 10_000,
  });
}

export function useTaskDetail(taskRef: string | null, enabled = true) {
  const user = useSecurityStore((s) => s.activeMockUser);
  return useQuery({
    queryKey: queryKeys.tasks.detail(user, taskRef ?? ""),
    queryFn: ({ signal }) => tasksApi.detail(taskRef!, signal),
    enabled: Boolean(taskRef) && enabled,
    staleTime: 5_000,
  });
}

export function useLinkableDocuments(q: string, enabled = true) {
  const user = useSecurityStore((s) => s.activeMockUser);
  return useQuery({
    queryKey: queryKeys.tasks.linkableDocs(user, q),
    queryFn: ({ signal }) => tasksApi.searchLinkableDocs(q, signal),
    enabled,
    staleTime: 20_000,
  });
}

export function useUpdateTaskMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskRef, payload }: { taskRef: string; payload: TaskUpdatePayload }) =>
      tasksApi.update(taskRef, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useCreateSubtaskMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskRef,
      payload,
    }: {
      taskRef: string;
      payload: {
        title: string;
        description?: string;
        team: string;
        assignee_username?: string;
        priority?: TaskPriority;
      };
    }) => tasksApi.createSubtask(taskRef, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useLinkDocumentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskRef,
      payload,
    }: {
      taskRef: string;
      payload: {
        document_id: string;
        document_title?: string;
        document_source?: string;
        link_reason?: string;
      };
    }) => tasksApi.linkDocument(taskRef, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useSendTaskReplyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskRef,
      payload,
    }: {
      taskRef: string;
      payload: {
        to?: string[];
        cc?: string[];
        subject?: string;
        body: string;
        linked_doc_titles?: string[];
        next_status?: TaskStatus;
      };
    }) => tasksApi.sendReply(taskRef, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useConfirmProposalMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      proposalId,
      overrides,
    }: {
      proposalId: string;
      overrides?: Record<string, unknown>;
    }) => tasksApi.confirmProposal(proposalId, overrides ?? {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useRejectProposalMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (proposalId: string) => tasksApi.rejectProposal(proposalId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}
