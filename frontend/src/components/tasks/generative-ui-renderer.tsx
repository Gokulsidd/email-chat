"use client";

import { ActionApprovalCard } from "@/components/tasks/action-approval-card";
import { AnalyticsDashboardBlock } from "@/components/tasks/analytics-dashboard-block";
import { BulkTriageBlock } from "@/components/tasks/bulk-triage-block";
import { DraftReplyCard } from "@/components/tasks/draft-reply-card";
import { TaskDetailCard, TaskTableBlock } from "@/components/tasks/task-table-block";
import type { UiBlockPayload } from "@/services/adapters/types";

interface GenerativeUiRendererProps {
  blocks: readonly UiBlockPayload[];
  onAskFollowUp: (prompt: string) => void;
}

export function GenerativeUiRenderer({ blocks, onAskFollowUp }: GenerativeUiRendererProps) {
  if (!blocks || blocks.length === 0) return null;

  return (
    <div className="space-y-3 pt-1">
      {blocks.map((block) => {
        switch (block.type) {
          case "analytics_dashboard":
            return (
              <AnalyticsDashboardBlock
                key={block.id}
                title={block.title}
                data={block.data}
                onAskFollowUp={onAskFollowUp}
              />
            );
          case "task_table":
            return (
              <TaskTableBlock
                key={block.id}
                title={block.title}
                data={block.data}
                onAskFollowUp={onAskFollowUp}
              />
            );
          case "task_detail_card":
            return (
              <TaskDetailCard
                key={block.id}
                data={block.data}
                onAskFollowUp={onAskFollowUp}
              />
            );
          case "action_approval":
            return <ActionApprovalCard key={block.id} data={block.data} />;
          case "bulk_triage":
            return <BulkTriageBlock key={block.id} data={block.data} />;
          case "draft_reply":
            return <DraftReplyCard key={block.id} data={block.data} />;
          default:
            return null;
        }
      })}
    </div>
  );
}
