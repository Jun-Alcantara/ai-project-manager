"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Button, TextArea, TextField } from "@heroui/react";
import {
  ArrowPathIcon,
  ChatBubbleLeftRightIcon,
  PaperAirplaneIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { api, type ChatMessage, type KanbanBoard } from "@/lib/api";
import {
  TypingDots,
  isAwaitingFirstToken,
  renderMessages,
} from "@/components/chat/message-parts";
import { useChatStream } from "@/components/chat/use-chat-stream";
import {
  BoardPicker,
  rememberedBoardIn,
  writeLastChatBoard,
} from "@/components/chat/board-picker";

/**
 * Floating chat head, bottom-right of every project page.
 *
 * It runs the same agent pipeline as the full chat page — same
 * `POST /chat/sessions` then SSE `chat/stream` flow — but its sessions are
 * created with `source: "widget"`, which the backend filters out of
 * `listChatSessions`. So the conversation is real and persisted, it just never
 * shows up in the chat page's history sidebar.
 *
 * Every session belongs to one board, whose cloned repositories the AI reads.
 * On a board page that is the board in the URL. Elsewhere (the kanban home,
 * documents) the widget asks for a board before anything can be sent.
 *
 * The session id is remembered in localStorage per project and board, so
 * closing and reopening the head (or navigating between pages of the same
 * board) resumes the same thread. It is per-browser rather than per-user
 * because chat_sessions carries no userId; keeping it client-side avoids two
 * people sharing one widget thread.
 */

const WIDGET_AGENT_ID = "project-assistant";

/** Width of the docked panel, and the column the rest of the app gives up. */
const SIDEBAR_WIDTH = "24rem";

/** `/projects/:id/kanban/:boardId` — the only route that names one board. */
const BOARD_ROUTE = /^\/projects\/[^/]+\/kanban\/([^/?#]+)/;

/**
 * Renders the widget as a direct child of <body>, above HeroUI's modals.
 *
 * Two separate things would otherwise bury it behind an open task card:
 *
 *  1. Paint order. HeroUI portals `.modal__backdrop` to <body> at
 *     `position: fixed; z-index: 50`. Left inside the dashboard layout div the
 *     widget could never beat that, whatever z-index it claimed — hence both
 *     the portal and `z-[60]` on the elements inside.
 *  2. Overlay isolation. React Aria's `ariaHideOutside` walks <body>'s children
 *     when a modal opens and stamps `aria-hidden` on everything that is not the
 *     overlay — which would include the whole layout div. The
 *     `data-react-aria-top-layer` attribute is its documented escape hatch (the
 *     same one toasts use) and only works on a body-level node, which is the
 *     other reason this has to be a portal.
 */
function TopLayer({ children }: { children: React.ReactNode }) {
  // Built during the first client render (null on the server) and attached in
  // the effect, so no setState-in-effect render cascade.
  const [container] = useState<HTMLElement | null>(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.setAttribute("data-react-aria-top-layer", "true");
    return el;
  });

  useEffect(() => {
    if (!container) return;
    document.body.appendChild(container);
    return () => {
      container.remove();
    };
  }, [container]);

  if (!container) return null;
  return createPortal(children, container);
}

function storageKey(projectId: string, boardId: string) {
  return `chat-widget-session:${projectId}:${boardId}`;
}

function readStoredSessionId(
  projectId: string,
  boardId: string,
): string | null {
  try {
    return window.localStorage.getItem(storageKey(projectId, boardId));
  } catch {
    return null;
  }
}

function writeStoredSessionId(
  projectId: string,
  boardId: string,
  sessionId: string | null,
) {
  try {
    if (sessionId === null) {
      window.localStorage.removeItem(storageKey(projectId, boardId));
    } else {
      window.localStorage.setItem(storageKey(projectId, boardId), sessionId);
    }
  } catch {
    // Private windows and blocked site data — the widget still works, it just
    // starts a fresh conversation next time.
  }
}

export function ChatWidget({ projectId }: { projectId: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const routeBoardId = pathname.match(BOARD_ROUTE)?.[1] ?? null;

  // Loaded each time the panel opens, so a board made or deleted since shows.
  const [boards, setBoards] = useState<KanbanBoard[] | null>(null);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  // The board picked inside the widget, for pages that do not name one.
  const [pickedBoardId, setPickedBoardId] = useState<string | null>(null);

  // Note: the layout mounts this with key={projectId}, so switching projects
  // remounts the widget and resets every piece of state below. Nothing here
  // needs to watch projectId for changes.

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    api.projects
      .listKanbanBoards(projectId)
      .then((list) => {
        if (cancelled) return;
        setBoards(list);
        setBoardsError(null);
        setPickedBoardId((current) =>
          current && list.some((b) => b.id === current)
            ? current
            : (rememberedBoardIn(projectId, list) ??
              (list.length === 1 ? list[0].id : null)),
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBoardsError(
          err instanceof Error ? err.message : "Couldn't load the boards.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId]);

  const boardId = routeBoardId ?? pickedBoardId;

  const pickBoard = useCallback(
    (next: string) => {
      writeLastChatBoard(projectId, next);
      setPickedBoardId(next);
    },
    [projectId],
  );

  // Reserving the column is done in CSS, not React: --chat-width is what the
  // dashboard shell and HeroUI's modal backdrop both pad against. See the
  // "Chat sidebar" block in globals.css.
  useEffect(() => {
    const root = document.documentElement;
    if (isOpen) {
      root.style.setProperty("--chat-width", SIDEBAR_WIDTH);
    } else {
      root.style.removeProperty("--chat-width");
    }
    return () => {
      root.style.removeProperty("--chat-width");
    };
  }, [isOpen]);

  if (!isOpen) {
    return (
      <TopLayer>
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Open project chat"
          className="fixed bottom-6 right-6 z-[60] flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          <ChatBubbleLeftRightIcon aria-hidden="true" className="size-6" />
        </button>
      </TopLayer>
    );
  }

  return (
    <TopLayer>
      {/* Keyed by board: a session belongs to exactly one board, so moving to
          another board (or picking one) starts that board's own thread and
          closes any stream still running for the old one. */}
      <WidgetPanel
        key={boardId ?? "no-board"}
        projectId={projectId}
        boardId={boardId}
        isRouteBoard={routeBoardId !== null}
        boards={boards}
        boardsError={boardsError}
        onPickBoard={pickBoard}
        onClose={() => setIsOpen(false)}
      />
    </TopLayer>
  );
}

function WidgetPanel({
  projectId,
  boardId,
  isRouteBoard,
  boards,
  boardsError,
  onPickBoard,
  onClose,
}: {
  projectId: string;
  boardId: string | null;
  /** True on a board page: the board comes from the URL and is not picked. */
  isRouteBoard: boolean;
  boards: KanbanBoard[] | null;
  boardsError: string | null;
  onPickBoard: (boardId: string) => void;
  onClose: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const { messages, setMessages, isSending, send } = useChatStream({
    projectId,
  });

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  /**
   * The stored session if it still exists on the server and is bound to this
   * board, otherwise a fresh hidden session.
   */
  const resolveSession = useCallback(async (): Promise<string | null> => {
    if (!boardId) return null;
    setIsPreparing(true);
    setError(null);
    try {
      const stored = readStoredSessionId(projectId, boardId);
      if (stored) {
        try {
          const existing = await api.projects.getChatSession(projectId, stored);
          // A session is fixed to its board. One bound elsewhere (or whose
          // board was deleted) is never reused here.
          if (existing.boardId === boardId) {
            setSessionId(existing.id);
            setMessages(
              existing.messages.map((m: ChatMessage) => ({
                id: m.id,
                role: m.role,
                content: m.content,
                toolCalls: (m.metadata?.toolCalls ?? []).map((tc) => ({
                  ...tc,
                  output: "",
                })),
              })),
            );
            return existing.id;
          }
        } catch {
          // Deleted server-side, or belongs to another project now.
        }
        writeStoredSessionId(projectId, boardId, null);
      }

      const session = await api.projects.createChatSession(
        projectId,
        boardId,
        "Quick chat",
        WIDGET_AGENT_ID,
        "widget",
      );
      writeStoredSessionId(projectId, boardId, session.id);
      setSessionId(session.id);
      setMessages([]);
      return session.id;
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Couldn't start a conversation. Try again.",
      );
      return null;
    } finally {
      setIsPreparing(false);
    }
  }, [projectId, boardId, setMessages]);

  /**
   * The session to talk to. Returns the id so `handleSend` can use it
   * immediately rather than waiting for a state round-trip.
   *
   * One resolution at a time: the open-time call and a quick first send (or
   * React's dev double effect) must not create two sessions.
   */
  const inflight = useRef<Promise<string | null> | null>(null);
  const ensureSession = useCallback((): Promise<string | null> => {
    if (sessionId) return Promise.resolve(sessionId);
    if (inflight.current) return inflight.current;
    const run = resolveSession().finally(() => {
      inflight.current = null;
    });
    inflight.current = run;
    return run;
  }, [sessionId, resolveSession]);

  // Resume (or start) this board's thread as soon as the panel shows it, the
  // same as opening the head used to.
  const ensureRef = useRef(ensureSession);
  useEffect(() => {
    ensureRef.current = ensureSession;
  });
  useEffect(() => {
    void ensureRef.current();
  }, []);

  const startNewConversation = useCallback(() => {
    if (isSending || !boardId) return;
    writeStoredSessionId(projectId, boardId, null);
    setSessionId(null);
    setMessages([]);
    setError(null);
    setInput("");
  }, [isSending, projectId, boardId, setMessages]);

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || isSending || isPreparing || !boardId) return;

    const id = await ensureSession();
    if (!id) return;

    setInput("");
    // Read at send time from the URL rather than from a hook, so it reflects
    // where the user is *now* — they may have opened a card since the panel
    // opened — and so this doesn't need a Suspense boundary for useSearchParams.
    send(id, trimmed, {
      path: window.location.pathname,
      taskId: new URLSearchParams(window.location.search).get("taskId"),
    });
  }, [boardId, ensureSession, input, isPreparing, isSending, send]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const boardName = boards?.find((b) => b.id === boardId)?.name ?? null;
  const noBoards = boards !== null && boards.length === 0;

  return (
    <div
      role="dialog"
      aria-label="Project chat"
      className="fixed inset-y-0 right-0 z-[60] flex w-96 max-w-full flex-col overflow-hidden border-l border-border bg-background shadow-2xl max-md:w-full"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-accent" />
        <span className="shrink-0 text-sm font-medium text-foreground">
          Project Assistant
        </span>
        <div className="flex min-w-0 flex-1 justify-end">
          {isRouteBoard ? (
            boardName && (
              <span
                className="truncate rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted"
                title="The board whose repositories this chat reads"
              >
                {boardName}
              </span>
            )
          ) : (
            // With no board yet, the picker sits in the body instead.
            boardId &&
            boards &&
            boards.length > 0 && (
              <BoardPicker
                boards={boards}
                value={boardId}
                onChange={onPickBoard}
                isDisabled={isSending || isPreparing}
                showLabel={false}
                className="w-40"
              />
            )
          )}
        </div>
        <button
          type="button"
          onClick={startNewConversation}
          disabled={isSending || !boardId}
          aria-label="Start a new conversation"
          title="New conversation"
          className="rounded-md p-1 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-40"
        >
          <ArrowPathIcon aria-hidden="true" className="size-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="rounded-md p-1 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
        >
          <XMarkIcon aria-hidden="true" className="size-4" />
        </button>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <div className="rounded-full bg-surface-secondary p-3">
              <SparklesIcon aria-hidden="true" className="size-6 text-muted" />
            </div>
            {boardId ? (
              <>
                <p className="text-sm font-medium text-foreground">
                  Ask about this board
                </p>
                <p className="text-xs text-muted">
                  The AI reads this board&apos;s repositories. This
                  conversation stays here — it won&apos;t appear in your chat
                  history.
                </p>
              </>
            ) : noBoards ? (
              <>
                <p className="text-sm font-medium text-foreground">
                  No boards yet
                </p>
                <p className="text-xs text-muted">
                  A chat runs inside a board. Create one on the boards page
                  first.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-foreground">
                  Pick a board first
                </p>
                <p className="text-xs text-muted">
                  The AI reads the repositories of the board you pick.
                </p>
                {boards && boards.length > 0 && (
                  <BoardPicker
                    boards={boards}
                    value={null}
                    onChange={onPickBoard}
                    showLabel={false}
                    className="mt-1 w-56"
                  />
                )}
              </>
            )}
          </div>
        ) : (
          renderMessages(messages)
        )}
        {isSending && isAwaitingFirstToken(messages) && <TypingDots />}
      </div>

      {(error || boardsError) && (
        <p className="shrink-0 px-3 pb-2 text-xs text-danger">
          {error ?? boardsError}
        </p>
      )}

      <div className="shrink-0 border-t border-border p-3">
        <div
          className={`rounded-lg ${isSending ? "p-[2px] gradient-border-active" : ""}`}
        >
          <div
            className={`flex items-end gap-2 ${isSending ? "rounded-[6px] bg-background" : ""}`}
          >
            <TextField
              value={input}
              onChange={setInput}
              className="flex-1"
              isDisabled={isSending || !boardId}
            >
              <TextArea
                placeholder={boardId ? "Ask anything..." : "Pick a board first"}
                onKeyDown={handleKeyDown}
                className="resize-none border border-border text-sm"
                disabled={isSending || !boardId}
                rows={2}
              />
            </TextField>
            <Button
              variant="primary"
              isIconOnly
              onPress={() => void handleSend()}
              isDisabled={!input.trim() || isSending || isPreparing || !boardId}
              aria-label="Send message"
            >
              <PaperAirplaneIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
