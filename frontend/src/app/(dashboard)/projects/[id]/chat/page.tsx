"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Button, Input, TextField, Spinner } from "@heroui/react";
import {
  PaperAirplaneIcon,
  SparklesIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { api, type ChatSession, type ChatMessage } from "@/lib/api";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16">
      <div className="rounded-full bg-surface-secondary p-4">
        <SparklesIcon aria-hidden="true" className="size-8 text-muted" />
      </div>
      <p className="text-sm font-medium text-foreground">
        Start a conversation
      </p>
      <p className="text-sm text-muted">
        Ask anything about your project. The AI will explore the codebase to
        answer.
      </p>
    </div>
  );
}

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[75%] rounded-lg px-4 py-2.5 text-sm ${
          isUser
            ? "bg-accent text-accent-foreground"
            : "bg-surface-secondary text-foreground"
        }`}
      >
        {message.content}
      </div>
    </div>
  );
}

export default function ProjectChatPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.projects.listChatSessions(projectId).then(setSessions).finally(() => {
      setIsLoadingSessions(false);
    });
  }, [projectId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  const startNewSession = useCallback(async () => {
    setIsSending(true);
    try {
      const session = await api.projects.createChatSession(
        projectId,
        "New conversation",
      );
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
      setMessages([]);
    } catch {
      // ignore
    } finally {
      setIsSending(false);
    }
  }, [projectId]);

  const selectSession = useCallback(
    async (sessionId: string) => {
      setActiveSessionId(sessionId);
      try {
        const session = await api.projects.getChatSession(
          projectId,
          sessionId,
        );
        setMessages(
          session.messages.map((m: ChatMessage) => ({
            id: m.id,
            role: m.role,
            content: m.content,
          })),
        );
      } catch {
        setMessages([]);
      }
    },
    [projectId],
  );

  const handleSend = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed || isSending) return;

    const sessionId = activeSessionId;
    if (!sessionId) return;

    const userMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsSending(true);

    let fullContent = "";
    const assistantMsgId = crypto.randomUUID();

    setMessages((prev) => [
      ...prev,
      { id: assistantMsgId, role: "assistant", content: "" },
    ]);

    const url = api.projects.getChatStreamUrl(projectId, sessionId, trimmed);
    const eventSource = new EventSource(url);

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.content) {
          fullContent += data.content;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content: fullContent } : m,
            ),
          );
        }
      } catch {
        // ignore parse errors
      }
    };

    eventSource.addEventListener("done", () => {
      eventSource.close();
      setIsSending(false);

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId ? { ...s, title: getTitle(trimmed), updatedAt: new Date().toISOString() } : s,
        ),
      );
    });

    eventSource.addEventListener("error", (event) => {
      eventSource.close();
      setIsSending(false);
      try {
        const data = JSON.parse((event as MessageEvent).data);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: `Error: ${data.message || "Stream failed"}` }
              : m,
          ),
        );
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: "Error: Failed to get response" }
              : m,
          ),
        );
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      setIsSending(false);
    };
  }, [input, isSending, activeSessionId, projectId]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex gap-4" style={{ height: "calc(100vh - 160px)" }}>
      <aside className="hidden w-48 shrink-0 flex-col gap-2 overflow-y-auto border-r border-border pr-3 md:flex">
        <Button
          variant="ghost"
          className="justify-start gap-2 text-sm"
          onPress={startNewSession}
          fullWidth
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          New chat
        </Button>

        {isLoadingSessions && (
          <div className="flex justify-center py-4">
            <Spinner size="sm" />
          </div>
        )}

        {sessions.map((session) => (
          <button
            key={session.id}
            onClick={() => selectSession(session.id)}
            className={`truncate rounded-lg px-2 py-1.5 text-left text-sm transition-colors ${
              session.id === activeSessionId
                ? "bg-surface-secondary font-medium text-foreground"
                : "text-muted hover:bg-surface-secondary hover:text-foreground"
            }`}
          >
            {session.title}
          </button>
        ))}

        {!isLoadingSessions && sessions.length === 0 && (
          <p className="px-2 text-xs text-muted">No conversations yet</p>
        )}
      </aside>

      <div className="flex flex-1 flex-col">
        <div
          ref={scrollRef}
          className="flex-1 space-y-4 overflow-y-auto px-1"
        >
          {messages.length === 0 ? (
            <EmptyState />
          ) : (
            messages.map((msg) => (
              <MessageBubble key={msg.id} message={msg} />
            ))
          )}
          {isSending &&
            messages.length > 0 &&
            messages[messages.length - 1]?.role === "assistant" &&
            messages[messages.length - 1]?.content === "" && (
              <div className="flex justify-start">
                <div className="max-w-[75%] rounded-lg bg-surface-secondary px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.2s]" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.4s]" />
                  </div>
                </div>
              </div>
            )}
        </div>

        <div className="mt-4 flex items-end gap-2 border-t border-border pt-4">
          <TextField
            value={input}
            onChange={setInput}
            className="flex-1"
            isDisabled={isSending}
          >
            <Input
              placeholder={
                activeSessionId
                  ? "Type a message..."
                  : "Create a new conversation to start chatting"
              }
              onKeyDown={handleKeyDown}
              className="border border-border"
              disabled={!activeSessionId}
            />
          </TextField>
          <Button
            variant="primary"
            isIconOnly
            onPress={handleSend}
            isDisabled={!input.trim() || isSending || !activeSessionId}
            aria-label="Send message"
          >
            <PaperAirplaneIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function getTitle(message: string): string {
  return message.slice(0, 60) + (message.length > 60 ? "..." : "");
}
