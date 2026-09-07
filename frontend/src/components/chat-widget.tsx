"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, TextArea, TextField } from "@heroui/react";
import {
  ArrowPathIcon,
  ChatBubbleLeftRightIcon,
  PaperAirplaneIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { api, type ChatMessage } from "@/lib/api";
import {
  TypingDots,
  isAwaitingFirstToken,
  renderMessages,
} from "@/components/chat/message-parts";
import { useChatStream } from "@/components/chat/use-chat-stream";

/**
 * Floating chat head, bottom-right of every project page.
 *
 * It runs the same agent pipeline as the full chat page — same
 * `POST /chat/sessions` then SSE `chat/stream` flow — but its sessions are
 * created with `source: "widget"`, which the backend filters out of
 * `listChatSessions`. So the conversation is real and persisted, it just never
 * shows up in the chat page's history sidebar.
 *
 * The session id is remembered in localStorage per project, so closing and
 * reopening the head (or navigating between project pages) resumes the same
 * thread. It is per-browser rather than per-user because chat_sessions carries
 * no userId; keeping it client-side avoids two people sharing one widget thread.
 */

const WIDGET_AGENT_ID = "project-assistant";

/** Width of the docked panel, and the column the rest of the app gives up. */
const SIDEBAR_WIDTH = "24rem";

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

function storageKey(projectId: string) {
  return `chat-widget-session:${projectId}`;
}

function readStoredSessionId(projectId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(projectId));
  } catch {
    return null;
  }
}

function writeStoredSessionId(projectId: string, sessionId: string | null) {
  try {
    if (sessionId === null) {
      window.localStorage.removeItem(storageKey(projectId));
    } else {
      window.localStorage.setItem(storageKey(projectId), sessionId);
    }
  } catch {
    // Private windows and blocked site data — the widget still works, it just
    // starts a fresh conversation next time.
  }
}

export function ChatWidget({ projectId }: { projectId: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const { messages, setMessages, isSending, send } = useChatStream({
    projectId,
  });

  // Note: the layout mounts this with key={projectId}, so switching projects
  // remounts the widget and resets every piece of state below. Nothing here
  // needs to watch projectId for changes.

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending, isOpen]);

  /**
   * Resolves the session to talk to: the stored one if it still exists on the
   * server, otherwise a fresh hidden session. Returns the id so `handleSend`
   * can use it immediately rather than waiting for a state round-trip.
   */
  const ensureSession = useCallback(async (): Promise<string | null> => {
    if (sessionId) return sessionId;

    setIsPreparing(true);
    setError(null);
    try {
      const stored = readStoredSessionId(projectId);
      if (stored) {
        try {
          const existing = await api.projects.getChatSession(projectId, stored);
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
        } catch {
          // Deleted server-side, or belongs to another project now.
          writeStoredSessionId(projectId, null);
        }
      }

      const session = await api.projects.createChatSession(
        projectId,
        "Quick chat",
        WIDGET_AGENT_ID,
        "widget",
      );
      writeStoredSessionId(projectId, session.id);
      setSessionId(session.id);
      setMessages([]);
      return session.id;
    } catch {
      setError("Couldn't start a conversation. Try again.");
      return null;
    } finally {
      setIsPreparing(false);
    }
  }, [projectId, sessionId, setMessages]);

  const open = useCallback(() => {
    setIsOpen(true);
    void ensureSession();
  }, [ensureSession]);

  const startNewConversation = useCallback(() => {
    if (isSending) return;
    writeStoredSessionId(projectId, null);
    setSessionId(null);
    setMessages([]);
    setError(null);
    setInput("");
  }, [isSending, projectId, setMessages]);

  const handleSend = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || isSending || isPreparing) return;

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
  }, [ensureSession, input, isPreparing, isSending, send]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void handleSend();
    }
  };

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
          onClick={open}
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
    <div
      role="dialog"
      aria-label="Project chat"
      className="fixed inset-y-0 right-0 z-[60] flex w-96 max-w-full flex-col overflow-hidden border-l border-border bg-background shadow-2xl max-md:w-full"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <SparklesIcon aria-hidden="true" className="size-4 text-accent" />
        <span className="flex-1 text-sm font-medium text-foreground">
          Project Assistant
        </span>
        <button
          type="button"
          onClick={startNewConversation}
          disabled={isSending}
          aria-label="Start a new conversation"
          title="New conversation"
          className="rounded-md p-1 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground disabled:opacity-40"
        >
          <ArrowPathIcon aria-hidden="true" className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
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
            <p className="text-sm font-medium text-foreground">
              Ask about this project
            </p>
            <p className="text-xs text-muted">
              This conversation stays here — it won&apos;t appear in your chat
              history.
            </p>
          </div>
        ) : (
          renderMessages(messages)
        )}
        {isSending && isAwaitingFirstToken(messages) && <TypingDots />}
      </div>

      {error && (
        <p className="shrink-0 px-3 pb-2 text-xs text-danger">{error}</p>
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
              isDisabled={isSending}
            >
              <TextArea
                placeholder="Ask anything..."
                onKeyDown={handleKeyDown}
                className="resize-none border border-border text-sm"
                disabled={isSending}
                rows={2}
              />
            </TextField>
            <Button
              variant="primary"
              isIconOnly
              onPress={() => void handleSend()}
              isDisabled={!input.trim() || isSending || isPreparing}
              aria-label="Send message"
            >
              <PaperAirplaneIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
    </TopLayer>
  );
}
