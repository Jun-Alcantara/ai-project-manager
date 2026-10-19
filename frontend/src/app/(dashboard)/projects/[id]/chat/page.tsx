"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Button, TextArea, TextField, Spinner } from "@heroui/react";
import {
  PaperAirplaneIcon,
  SparklesIcon,
  PlusIcon,
  ChevronDownIcon,
  HashtagIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type ChatSession,
  type ChatMessage,
  type Agent,
  type KanbanBoard,
} from "@/lib/api";
import {
  BoardPicker,
  rememberedBoardIn,
  writeLastChatBoard,
} from "@/components/chat/board-picker";
import {
  TypingDots,
  isAwaitingFirstToken,
  renderMessages,
} from "@/components/chat/message-parts";
import { useChatStream } from "@/components/chat/use-chat-stream";

function EmptyState({ hasBoard }: { hasBoard: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16">
      <div className="rounded-full bg-surface-secondary p-4">
        <SparklesIcon aria-hidden="true" className="size-8 text-muted" />
      </div>
      <p className="text-sm font-medium text-foreground">
        {hasBoard ? "Start a conversation" : "Pick a board first"}
      </p>
      <p className="text-sm text-muted">
        {hasBoard
          ? "Ask anything about this board. The AI will explore its repositories to answer."
          : "Each chat works inside one board and reads that board's repositories."}
      </p>
    </div>
  );
}

/** A project with no boards has nowhere for a chat to run. */
function NoBoardsState({ projectId }: { projectId: string }) {
  const router = useRouter();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      <div className="rounded-full bg-surface-secondary p-4">
        <SparklesIcon aria-hidden="true" className="size-8 text-muted" />
      </div>
      <p className="text-sm font-medium text-foreground">
        This project has no boards yet
      </p>
      <p className="max-w-sm text-sm text-muted">
        A chat runs inside a board and reads the repositories linked to it.
        Create a board first.
      </p>
      <Button
        variant="primary"
        onPress={() => router.push(`/projects/${projectId}/kanban`)}
      >
        Go to boards
      </Button>
    </div>
  );
}

export default function ProjectChatPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [boards, setBoards] = useState<KanbanBoard[] | null>(null);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  // Which board `sessions` was loaded for. Loading is "not for this board
  // yet", so a board switch never shows the old board's list.
  const [sessionsFor, setSessionsFor] = useState<string | null>(null);
  // Sessions whose board was deleted. Kept so their history stays readable;
  // they can't take new messages because the AI has no folder to read.
  const [orphanSessions, setOrphanSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const isLoadingSessions = boardId !== null && sessionsFor !== boardId;
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    "project-assistant",
  );
  const [agentDropdownOpen, setAgentDropdownOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const {
    messages,
    setMessages,
    isSending: isStreaming,
    send,
  } = useChatStream({
    projectId,
    onTitle: (sessionId, title) =>
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title } : s)),
      ),
    onDone: (sessionId) =>
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, updatedAt: new Date().toISOString() }
            : s,
        ),
      ),
  });

  // The composer is blocked both while a reply streams and while a new session
  // is being created, since neither can accept a message.
  const isSending = isStreaming || isCreatingSession;

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ??
    orphanSessions.find((s) => s.id === activeSessionId) ??
    null;
  // A chat from a deleted board: readable, but nothing to answer from.
  const isOrphanSession = activeSession !== null && activeSession.boardId === null;
  const activeAgent =
    agents.find((a) => a.id === activeSession?.agentId) ?? null;
  const isSlackSession = activeSession?.source === "slack";
  const isSlackEnded = activeSession?.slackSessionEnded === true;

  const boardName = (id: string | null) =>
    (id && boards?.find((b) => b.id === id)?.name) || null;

  useEffect(() => {
    let cancelled = false;
    api.projects
      .listKanbanBoards(projectId)
      .then((list) => {
        if (cancelled) return;
        setBoards(list);
        setBoardsError(null);
        // The remembered board if it still exists; a single board needs no
        // asking. Otherwise the user picks.
        setBoardId(
          rememberedBoardIn(projectId, list) ??
            (list.length === 1 ? list[0].id : null),
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBoardsError(
          err instanceof Error ? err.message : "Failed to load boards",
        );
        setBoards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (!boardId) return;
    let cancelled = false;
    api.projects
      .listChatSessions(projectId, boardId)
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      })
      .finally(() => {
        if (!cancelled) setSessionsFor(boardId);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, boardId]);

  useEffect(() => {
    let cancelled = false;
    api.projects
      .listChatSessions(projectId, null)
      .then((list) => {
        if (!cancelled) setOrphanSessions(list);
      })
      .catch(() => {
        if (!cancelled) setOrphanSessions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const pickBoard = useCallback(
    (next: string) => {
      if (next === boardId) return;
      writeLastChatBoard(projectId, next);
      setBoardId(next);
      // The open conversation belongs to the old board.
      setActiveSessionId(null);
      setSessions([]);
      setMessages([]);
    },
    [projectId, boardId, setMessages],
  );

  useEffect(() => {
    api.projects
      .listAgents(projectId)
      .then((list) => {
        setAgents(list);
        if (list.length > 0) {
          setSelectedAgentId((prev) =>
            list.some((a) => a.id === prev) ? prev : list[0].id,
          );
        }
      })
      .catch(() => {
        // ignore
      });
  }, [projectId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  const [sessionError, setSessionError] = useState<string | null>(null);

  const startNewSession = useCallback(async () => {
    if (!boardId) return;
    setIsCreatingSession(true);
    setSessionError(null);
    try {
      const session = await api.projects.createChatSession(
        projectId,
        boardId,
        "New conversation",
        selectedAgentId,
      );
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
      setMessages([]);
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : "Couldn't start a conversation",
      );
    } finally {
      setIsCreatingSession(false);
    }
  }, [projectId, boardId, selectedAgentId, setMessages]);

  const changeAgent = useCallback(
    async (agentId: string) => {
      setSelectedAgentId(agentId);
      setAgentDropdownOpen(false);
      if (!activeSessionId) return;
      // Persist the agent switch for the active conversation, otherwise the
      // backend keeps using the agent the session was created with.
      try {
        await api.projects.updateChatSessionAgent(
          projectId,
          activeSessionId,
          agentId,
        );
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSessionId ? { ...s, agentId } : s,
          ),
        );
      } catch {
        // ignore
      }
    },
    [projectId, activeSessionId],
  );

  const selectSession = useCallback(
    async (sessionId: string) => {
      setActiveSessionId(sessionId);
      try {
        const session = await api.projects.getChatSession(
          projectId,
          sessionId,
        );
        if (session?.agentId) {
          setSelectedAgentId(session.agentId);
        }
        setMessages(
          session.messages.map((m: ChatMessage) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            metadata: m.metadata
              ? {
                  slackUserId: m.metadata.slackUserId,
                  slackUserName: m.metadata.slackUserName,
                  slackMessageTs: m.metadata.slackMessageTs,
                }
              : null,
            toolCalls: (m.metadata?.toolCalls ?? []).map((tc) => ({
              ...tc,
              output: "",
            })),
          })),
        );
      } catch {
        setMessages([]);
      }
    },
    [projectId, setMessages],
  );

  const handleSend = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed || isSending || !activeSessionId) return;
    setInput("");
    send(activeSessionId, trimmed);
  }, [input, isSending, activeSessionId, send]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderSessionButton = (session: ChatSession) => (
    <button
      key={session.id}
      onClick={() => selectSession(session.id)}
      className={`flex w-full items-center gap-1.5 truncate rounded-lg px-2 py-1.5 text-left text-sm transition-colors ${
        session.id === activeSessionId
          ? "bg-surface-secondary font-medium text-foreground"
          : "text-muted hover:bg-surface-secondary hover:text-foreground"
      }`}
    >
      {session.source === "slack" && (
        <HashtagIcon className="size-3.5 shrink-0 text-accent" />
      )}
      <span className="truncate">{session.title}</span>
      {session.slackSessionEnded && (
        <span className="ml-auto shrink-0 rounded bg-warning/15 px-1 py-0.5 text-[10px] font-medium text-warning">
          Ended
        </span>
      )}
    </button>
  );

  if (boards === null) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner size="sm" />
      </div>
    );
  }

  if (boards.length === 0) {
    return boardsError ? (
      <div className="flex h-full items-center justify-center px-4">
        <p className="text-sm text-danger">{boardsError}</p>
      </div>
    ) : (
      <NoBoardsState projectId={projectId} />
    );
  }

  return (
    <div className="flex h-full">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-border md:flex">
        <div className="flex flex-col gap-2 p-3">
          <BoardPicker
            boards={boards}
            value={boardId}
            onChange={pickBoard}
            isDisabled={isSending}
          />
          <Button
            variant="ghost"
            className="justify-start gap-2 text-sm"
            onPress={startNewSession}
            isDisabled={!boardId || isCreatingSession}
            fullWidth
          >
            <PlusIcon aria-hidden="true" className="size-4" />
            New chat
          </Button>
          {sessionError && (
            <p className="text-xs text-danger">{sessionError}</p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {isLoadingSessions && (
            <div className="flex justify-center py-4">
              <Spinner size="sm" />
            </div>
          )}

          {!isLoadingSessions && sessions.map(renderSessionButton)}

          {!boardId && (
            <p className="px-2 text-xs text-muted">
              Pick a board to see its conversations
            </p>
          )}
          {boardId && !isLoadingSessions && sessions.length === 0 && (
            <p className="px-2 text-xs text-muted">
              No conversations on this board yet
            </p>
          )}

          {orphanSessions.length > 0 && (
            <div className="mt-4">
              <p
                className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted"
                title="Their board was deleted. You can read them, but not reply."
              >
                Chats from deleted boards
              </p>
              {orphanSessions.map(renderSessionButton)}
            </div>
          )}
        </div>
      </aside>

      <div className="flex flex-1 flex-col overflow-hidden">
        {activeSessionId && activeAgent && (
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
            {isSlackSession ? (
              <HashtagIcon aria-hidden="true" className="size-4 text-[#4A154B]" />
            ) : (
              <SparklesIcon aria-hidden="true" className="size-4 text-accent" />
            )}
            <span className="text-sm font-medium text-foreground">
              {activeAgent.name}
            </span>
            {boardName(activeSession?.boardId ?? null) && (
              <span
                className="shrink-0 rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted"
                title="The board whose repositories this chat reads"
              >
                {boardName(activeSession?.boardId ?? null)}
              </span>
            )}
            <span className="truncate text-xs text-muted">
              {activeAgent.description}
            </span>
            {isSlackSession && (
              <span className="rounded bg-[#4A154B]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#4A154B]">
                Slack
              </span>
            )}
            {isSlackEnded && (
              <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                Ended
              </span>
            )}
          </div>
        )}
        <div
          ref={scrollRef}
          className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
        >
          {messages.length === 0 ? (
            <EmptyState hasBoard={!!boardId} />
          ) : (
            renderMessages(messages)
          )}
          {isSending && isAwaitingFirstToken(messages) && <TypingDots />}
        </div>

        <div className="shrink-0 border-t border-border p-4">
          {isOrphanSession ? (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-surface-secondary/50 px-4 py-3">
              <span className="text-sm text-muted">
                This chat&apos;s board was deleted, so the AI has no
                repositories to read. You can read it, but not reply. Start a
                new chat on another board instead.
              </span>
            </div>
          ) : isSlackSession && activeSessionId ? (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-surface-secondary/50 px-4 py-3">
              <HashtagIcon className="size-4 text-muted" />
              <span className="text-sm text-muted">
                {isSlackEnded
                  ? "This Slack conversation has ended. A new @mention in Slack will start a fresh conversation."
                  : "This conversation is from Slack. Reply in the Slack channel to continue."}
              </span>
            </div>
          ) : (
            <div className={`rounded-lg ${isSending ? "p-[2px] gradient-border-active" : ""}`}>
              <div className={`flex items-end gap-2 ${isSending ? "rounded-[6px] bg-background" : ""}`}>
                <TextField
                  value={input}
                  onChange={setInput}
                  className="flex-1"
                  isDisabled={isSending || !boardId}
                >
                  <TextArea
                    placeholder={
                      !boardId
                        ? "Pick a board to start chatting"
                        : activeSessionId
                          ? "Type a message... (Enter to send, Ctrl+Enter for new line)"
                          : "Create a new conversation to start chatting"
                    }
                    onKeyDown={handleKeyDown}
                    className="resize-none border border-border"
                    disabled={!boardId || !activeSessionId || isSending}
                    rows={2}
                  />
                </TextField>
                <Button
                  variant="primary"
                  isIconOnly
                  onPress={handleSend}
                  isDisabled={
                    !input.trim() || isSending || !activeSessionId || !boardId
                  }
                  aria-label="Send message"
                >
                  <PaperAirplaneIcon aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </div>
          )}
          {agents.length > 0 && (
            <div className="relative mt-2">
              <button
                onClick={() => setAgentDropdownOpen(!agentDropdownOpen)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:text-foreground transition-colors"
              >
                {agents.find((a) => a.id === selectedAgentId)?.name || "Agent"}
                <ChevronDownIcon
                  aria-hidden="true"
                  className={`size-3 transition-transform ${agentDropdownOpen ? "rotate-180" : ""}`}
                />
              </button>
              {agentDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setAgentDropdownOpen(false)}
                  />
                  <div className="absolute bottom-full left-0 z-20 mb-1 min-w-[140px] rounded-md border border-border bg-background py-1 shadow-lg">
                    {agents.map((agent) => (
                      <button
                        key={agent.id}
                        onClick={() => {
                          void changeAgent(agent.id);
                        }}
                        className={`block w-full px-3 py-1.5 text-left text-xs transition-colors ${
                          agent.id === selectedAgentId
                            ? "bg-surface-secondary text-foreground font-medium"
                            : "text-muted hover:bg-surface-secondary hover:text-foreground"
                        }`}
                      >
                        {agent.name}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
