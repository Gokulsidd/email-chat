import { create } from "zustand";
import { devtools } from "zustand/middleware";

import type { SearchMode } from "@/config/constants";
import type {
  AgentTraceStep,
  RagChatResult,
  RagCitation,
  UiBlockPayload,
} from "@/services/adapters/types";
import { useSecurityStore } from "@/store/security-store";

export interface ChatMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: string;
  readonly mode?: SearchMode;
  readonly providerUsed?: string;
  readonly modelUsed?: string;
  readonly totalLatencyMs?: number;
  readonly citations?: readonly RagCitation[];
  readonly agentTrace?: readonly AgentTraceStep[];
  readonly uiBlocks?: readonly UiBlockPayload[];
  readonly isStreaming?: boolean;
  readonly liveStatus?: string | null;
  readonly stoppedByUser?: boolean;
  readonly error?: {
    readonly message: string;
    readonly requestId?: string;
    readonly retryQuestion: string;
  };
}

export interface ChatSession {
  readonly id: string;
  readonly ownerUsername: string;
  readonly title: string;
  readonly createdAt: string;
  readonly messages: readonly ChatMessage[];
}

export const EMPTY_MESSAGES: readonly ChatMessage[] = Object.freeze([]);

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `chat-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

interface ChatState {
  sessions: readonly ChatSession[];
  activeSessionId: string | null;
  selectedCitation: RagCitation | null;
  createSession: (ownerUsername?: string) => string;
  selectSession: (id: string) => void;
  deleteSession: (id: string) => void;
  resetForUserSwitch: (nextUsername: string) => void;
  appendUserMessage: (content: string, mode: SearchMode) => string;
  appendAssistantResult: (sessionId: string, result: RagChatResult, mode: SearchMode) => void;
  startAssistantStream: (sessionId: string, mode: SearchMode) => string;
  updateStreamStatus: (sessionId: string, messageId: string, label: string) => void;
  appendStreamTrace: (sessionId: string, messageId: string, step: AgentTraceStep) => void;
  setStreamCitations: (
    sessionId: string,
    messageId: string,
    citations: readonly RagCitation[]
  ) => void;
  appendStreamUiBlock: (sessionId: string, messageId: string, block: UiBlockPayload) => void;
  appendStreamToken: (sessionId: string, messageId: string, delta: string) => void;
  finalizeAssistantStream: (sessionId: string, messageId: string, result: RagChatResult) => void;
  abortAssistantStream: (sessionId: string, messageId: string, elapsedMs: number) => void;
  failAssistantStream: (
    sessionId: string,
    messageId: string,
    retryQuestion: string,
    message: string,
    requestId?: string
  ) => void;
  appendErrorMessage: (
    sessionId: string,
    retryQuestion: string,
    message: string,
    requestId?: string
  ) => void;
  openCitation: (citation: RagCitation) => void;
  closeCitation: () => void;
}

export const useChatStore = create<ChatState>()(
  devtools(
    (set, get) => ({
      sessions: Object.freeze([]),
      activeSessionId: null,
      selectedCitation: null,

      createSession: (ownerUsername) => {
        const id = newId();
        const owner = ownerUsername || useSecurityStore.getState().activeMockUser || "priya";
        const session: ChatSession = {
          id,
          ownerUsername: owner,
          title: "New chat",
          createdAt: new Date().toISOString(),
          messages: Object.freeze([]),
        };
        set(
          (s) => ({
            sessions: Object.freeze([session, ...s.sessions]),
            activeSessionId: id,
            selectedCitation: null,
          }),
          false,
          "chat/createSession"
        );
        return id;
      },

      selectSession: (id) =>
        set({ activeSessionId: id, selectedCitation: null }, false, "chat/selectSession"),

      deleteSession: (id) =>
        set(
          (s) => {
            const next = s.sessions.filter((sess) => sess.id !== id);
            const activeOwner = useSecurityStore.getState().activeMockUser;
            const ownedNext = next.filter((sess) => sess.ownerUsername === activeOwner);
            const nextActive =
              s.activeSessionId === id ? (ownedNext[0]?.id ?? null) : s.activeSessionId;
            return {
              sessions: Object.freeze(next),
              activeSessionId: nextActive,
              selectedCitation: s.activeSessionId === id ? null : s.selectedCitation,
            };
          },
          false,
          "chat/deleteSession"
        ),

      resetForUserSwitch: (nextUsername) =>
        set(
          (s) => {
            const owned = s.sessions.filter((sess) => sess.ownerUsername === nextUsername);
            return {
              activeSessionId: owned[0]?.id ?? null,
              selectedCitation: null,
            };
          },
          false,
          "chat/resetForUserSwitch"
        ),

      appendUserMessage: (content, mode) => {
        const owner = useSecurityStore.getState().activeMockUser || "priya";
        const state = get();
        let sessionId = state.activeSessionId;
        const activeSess = state.sessions.find((sess) => sess.id === sessionId);
        if (!sessionId || !activeSess || activeSess.ownerUsername !== owner) {
          sessionId = get().createSession(owner);
        }
        const msg: ChatMessage = {
          id: newId(),
          role: "user",
          content,
          mode,
          createdAt: new Date().toISOString(),
        };
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) => {
                if (sess.id !== sessionId) return sess;
                const isFirst = sess.messages.length === 0;
                const nextTitle = isFirst
                  ? content.trim().slice(0, 48) + (content.trim().length > 48 ? "…" : "")
                  : sess.title;
                return {
                  ...sess,
                  title: nextTitle,
                  messages: Object.freeze([...sess.messages, msg]),
                };
              })
            ),
          }),
          false,
          "chat/appendUserMessage"
        );
        return sessionId;
      },

      appendAssistantResult: (sessionId, result, mode) => {
        const msg: ChatMessage = {
          id: newId(),
          role: "assistant",
          content: result.answer,
          mode,
          createdAt: new Date().toISOString(),
          providerUsed: result.providerUsed,
          modelUsed: result.modelUsed,
          totalLatencyMs: result.totalLatencyMs,
          citations: result.citations,
          agentTrace: result.agentTrace,
          uiBlocks: result.uiBlocks ?? Object.freeze([]),
        };
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id === sessionId
                  ? { ...sess, messages: Object.freeze([...sess.messages, msg]) }
                  : sess
              )
            ),
          }),
          false,
          "chat/appendAssistantResult"
        );
      },

      startAssistantStream: (sessionId, mode) => {
        const messageId = newId();
        const msg: ChatMessage = {
          id: messageId,
          role: "assistant",
          content: "",
          mode,
          createdAt: new Date().toISOString(),
          citations: Object.freeze([]),
          agentTrace: Object.freeze([]),
          uiBlocks: Object.freeze([]),
          isStreaming: true,
          liveStatus: `Initializing agent (${mode.toUpperCase()})...`,
        };
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id === sessionId
                  ? { ...sess, messages: Object.freeze([...sess.messages, msg]) }
                  : sess
              )
            ),
          }),
          false,
          "chat/startAssistantStream"
        );
        return messageId;
      },

      updateStreamStatus: (sessionId, messageId, label) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId ? { ...m, liveStatus: label } : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/updateStreamStatus"
        );
      },

      appendStreamTrace: (sessionId, messageId, step) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId
                            ? {
                                ...m,
                                agentTrace: Object.freeze([...(m.agentTrace ?? []), step]),
                              }
                            : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/appendStreamTrace"
        );
      },

      setStreamCitations: (sessionId, messageId, citations) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId
                            ? { ...m, citations: Object.freeze([...citations]) }
                            : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/setStreamCitations"
        );
      },

      appendStreamUiBlock: (sessionId, messageId, block) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) => {
                          if (m.id !== messageId) return m;
                          const prev = m.uiBlocks ?? [];
                          if (prev.some((b) => b.id === block.id)) return m;
                          return { ...m, uiBlocks: Object.freeze([...prev, block]) };
                        })
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/appendStreamUiBlock"
        );
      },

      appendStreamToken: (sessionId, messageId, delta) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId ? { ...m, content: m.content + delta } : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/appendStreamToken"
        );
      },

      finalizeAssistantStream: (sessionId, messageId, result) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId
                            ? {
                                ...m,
                                content: result.answer || m.content,
                                providerUsed: result.providerUsed,
                                modelUsed: result.modelUsed,
                                totalLatencyMs: result.totalLatencyMs,
                                citations: result.citations,
                                agentTrace: result.agentTrace,
                                uiBlocks:
                                  result.uiBlocks && result.uiBlocks.length > 0
                                    ? Object.freeze([...result.uiBlocks])
                                    : m.uiBlocks,
                                isStreaming: false,
                                liveStatus: null,
                              }
                            : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/finalizeAssistantStream"
        );
      },

      abortAssistantStream: (sessionId, messageId, elapsedMs) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId
                            ? {
                                ...m,
                                isStreaming: false,
                                liveStatus: null,
                                stoppedByUser: true,
                                totalLatencyMs: elapsedMs,
                              }
                            : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/abortAssistantStream"
        );
      },

      failAssistantStream: (sessionId, messageId, retryQuestion, message, requestId) => {
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id !== sessionId
                  ? sess
                  : {
                      ...sess,
                      messages: Object.freeze(
                        sess.messages.map((m) =>
                          m.id === messageId
                            ? {
                                ...m,
                                isStreaming: false,
                                liveStatus: null,
                                error: { message, requestId, retryQuestion },
                              }
                            : m
                        )
                      ),
                    }
              )
            ),
          }),
          false,
          "chat/failAssistantStream"
        );
      },

      appendErrorMessage: (sessionId, retryQuestion, message, requestId) => {
        const msg: ChatMessage = {
          id: newId(),
          role: "assistant",
          content: "",
          createdAt: new Date().toISOString(),
          error: { message, requestId, retryQuestion },
        };
        set(
          (s) => ({
            sessions: Object.freeze(
              s.sessions.map((sess) =>
                sess.id === sessionId
                  ? { ...sess, messages: Object.freeze([...sess.messages, msg]) }
                  : sess
              )
            ),
          }),
          false,
          "chat/appendErrorMessage"
        );
      },

      openCitation: (citation) =>
        set({ selectedCitation: citation }, false, "chat/openCitation"),

      closeCitation: () =>
        set({ selectedCitation: null }, false, "chat/closeCitation"),
    }),
    {
      name: "vespa-chat-store",
      enabled: process.env.NODE_ENV === "development",
    }
  )
);

