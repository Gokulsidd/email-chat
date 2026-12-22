import { getHttpClient } from "@/services/http/client-pool";

export type TaskStatus =
  | "unassigned"
  | "open"
  | "in_progress"
  | "waiting_confirmation"
  | "completed";

export type TaskPriority = "low" | "medium" | "high" | "critical";
export type SlaStatus = "on_track" | "at_risk" | "breached" | "completed";

export interface RosterMember {
  username: string;
  name: string;
  email: string;
  team: string;
  department: string;
  role: string;
}

export interface TaskCapabilities {
  enabled: boolean;
  total_tasks: number;
  departments: string[];
  teams: string[];
  statuses: TaskStatus[];
  priorities: TaskPriority[];
  roster: RosterMember[];
}

export interface TaskSummary {
  id: string;
  task_key: string;
  parent_task_id: string | null;
  title: string;
  description: string;
  ai_handoff_summary: string | null;
  department: string;
  team: string;
  owner_username: string;
  owner_name: string;
  owner_email: string;
  assignee_username: string | null;
  assignee_name: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  sla_status: SlaStatus;
  is_overdue: boolean;
  overdue_days: number;
  aging_bucket: string | null;
  dwell_hours: number;
  tags: string[];
  client_org: string;
  sender_name: string;
  sender_email: string;
  email_subject: string;
  email_preview: string;
  attachment_count: number;
  subtask_count: number;
  subtask_completed_count: number;
  linked_doc_count: number;
  activity_count: number;
  due_at: string | null;
  created_at: string;
  updated_at: string;
  semantic_score: number | null;
}

export interface TaskEmailMessage {
  id: string;
  sender_name: string;
  sender_email: string;
  to: string[];
  cc: string[];
  sent_at: string;
  body: string;
  direction: "inbound" | "outbound";
}

export interface TaskEmailAttachment {
  filename: string;
  content_type: string;
  size_bytes: number;
  summary: string;
}

export interface TaskEmailDetail {
  id: string;
  thread_key: string;
  external_message_id: string;
  client_org: string;
  sender_name: string;
  sender_email: string;
  recipients_to: string[];
  recipients_cc: string[];
  subject: string;
  body: string;
  thread_messages: TaskEmailMessage[];
  attachments: TaskEmailAttachment[];
  received_at: string;
}

export interface TaskActivityItem {
  id: string;
  action_type: string;
  actor_username: string;
  actor_name: string;
  from_state: Record<string, unknown>;
  to_state: Record<string, unknown>;
  note: string;
  dwell_minutes: number | null;
  ai_assisted: boolean;
  created_at: string;
}

export interface TaskLinkedDocItem {
  id: string;
  document_id: string;
  document_title: string;
  document_source: string;
  link_reason: string;
  linked_by: string;
  created_at: string;
}

export interface TaskDetail extends TaskSummary {
  task_email: TaskEmailDetail | null;
  subtasks: TaskSummary[];
  activities: TaskActivityItem[];
  linked_documents: TaskLinkedDocItem[];
}

export interface TaskListResponse {
  total: number;
  items: TaskSummary[];
}

export interface AnalyticsKpis {
  total_tasks: number;
  my_open_tasks: number;
  all_open_tasks: number;
  unassigned_tasks: number;
  waiting_confirmation_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  sla_breached_tasks: number;
}

export interface NamedCount {
  name: string;
  value: number;
  percentage: number;
  key?: string | null;
}

export interface OpenClosedPoint {
  date: string;
  open: number;
  completed: number;
}

export interface DepartmentBreakdownPoint {
  department: string;
  unassigned: number;
  open: number;
  in_progress: number;
  waiting_confirmation: number;
  completed: number;
  total: number;
}

export interface TaskAnalyticsResponse {
  active_user: string;
  active_user_name: string;
  date_window_days: number | null;
  kpis: AnalyticsKpis;
  by_status: NamedCount[];
  by_team: NamedCount[];
  overdue_by_age: NamedCount[];
  open_vs_closed: OpenClosedPoint[];
  by_department: DepartmentBreakdownPoint[];
  by_priority: NamedCount[];
  ai_insights: string[];
}

export interface ProposalData {
  id: string;
  proposal_type:
    | "update"
    | "handoff"
    | "bulk_triage"
    | "create_subtasks"
    | "link_document"
    | "reply"
    | "escalate";
  status: "pending" | "approved" | "rejected";
  requested_by: string;
  summary: string;
  payload: Record<string, unknown>;
  executed_result: Record<string, unknown> | null;
  created_at: string;
  resolved_at: string | null;
}

export interface ProposalConfirmResult {
  proposal: ProposalData;
  affected_tasks: TaskSummary[];
  message: string;
}

export interface LinkableDocument {
  document_id: string;
  title: string;
  source: string;
  excerpt: string;
}

export interface TaskListQuery {
  status?: string;
  priority?: string;
  department?: string;
  team?: string;
  assignee?: string;
  mine_only?: boolean;
  overdue_only?: boolean;
  aging_bucket?: string;
  search?: string;
  date_window_days?: number;
  limit?: number;
}

export interface TaskUpdatePayload {
  title?: string;
  description?: string;
  department?: string;
  team?: string;
  assignee_username?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_at?: string;
  comment?: string;
  ai_handoff_summary?: string;
}

export const tasksApi = {
  async capabilities(signal?: AbortSignal): Promise<TaskCapabilities> {
    const client = getHttpClient();
    const { data } = await client.get<TaskCapabilities>("/api/v1/tasks/capabilities", { signal });
    return data;
  },

  async analytics(
    params: { date_window_days?: number; department?: string; team?: string } = {},
    signal?: AbortSignal
  ): Promise<TaskAnalyticsResponse> {
    const client = getHttpClient();
    const { data } = await client.get<TaskAnalyticsResponse>("/api/v1/tasks/analytics", {
      params,
      signal,
    });
    return data;
  },

  async list(params: TaskListQuery = {}, signal?: AbortSignal): Promise<TaskListResponse> {
    const client = getHttpClient();
    const { data } = await client.get<TaskListResponse>("/api/v1/tasks", { params, signal });
    return data;
  },

  async detail(taskRef: string, signal?: AbortSignal): Promise<TaskDetail> {
    const client = getHttpClient();
    const { data } = await client.get<TaskDetail>(
      `/api/v1/tasks/${encodeURIComponent(taskRef)}`,
      { signal }
    );
    return data;
  },

  async update(taskRef: string, payload: TaskUpdatePayload): Promise<TaskDetail> {
    const client = getHttpClient();
    const { data } = await client.patch<TaskDetail>(
      `/api/v1/tasks/${encodeURIComponent(taskRef)}`,
      payload
    );
    return data;
  },

  async createSubtask(
    taskRef: string,
    payload: {
      title: string;
      description?: string;
      team: string;
      assignee_username?: string;
      priority?: TaskPriority;
    }
  ): Promise<TaskDetail> {
    const client = getHttpClient();
    const { data } = await client.post<TaskDetail>(
      `/api/v1/tasks/${encodeURIComponent(taskRef)}/subtasks`,
      payload
    );
    return data;
  },

  async searchLinkableDocs(q = "", signal?: AbortSignal): Promise<LinkableDocument[]> {
    const client = getHttpClient();
    const { data } = await client.get<{ items: LinkableDocument[] }>(
      "/api/v1/tasks/documents/linkable",
      { params: { q }, signal }
    );
    return data.items ?? [];
  },

  async linkDocument(
    taskRef: string,
    payload: {
      document_id: string;
      document_title?: string;
      document_source?: string;
      link_reason?: string;
    }
  ): Promise<TaskDetail> {
    const client = getHttpClient();
    const { data } = await client.post<TaskDetail>(
      `/api/v1/tasks/${encodeURIComponent(taskRef)}/link-document`,
      payload
    );
    return data;
  },

  async sendReply(
    taskRef: string,
    payload: {
      to?: string[];
      cc?: string[];
      subject?: string;
      body: string;
      linked_doc_titles?: string[];
      next_status?: TaskStatus;
    }
  ): Promise<TaskDetail> {
    const client = getHttpClient();
    const { data } = await client.post<TaskDetail>(
      `/api/v1/tasks/${encodeURIComponent(taskRef)}/reply`,
      payload
    );
    return data;
  },

  async confirmProposal(
    proposalId: string,
    overrides: Record<string, unknown> = {}
  ): Promise<ProposalConfirmResult> {
    const client = getHttpClient();
    const { data } = await client.post<ProposalConfirmResult>(
      `/api/v1/tasks/proposals/${encodeURIComponent(proposalId)}/confirm`,
      { overrides }
    );
    return data;
  },

  async rejectProposal(proposalId: string): Promise<ProposalData> {
    const client = getHttpClient();
    const { data } = await client.post<ProposalData>(
      `/api/v1/tasks/proposals/${encodeURIComponent(proposalId)}/reject`
    );
    return data;
  },
};
