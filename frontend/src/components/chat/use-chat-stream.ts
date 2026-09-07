"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { uuid } from "@/lib/uuid";
import type { Message } from "./types";

/**
 * Owns the SSE conversation with `GET /api/projects/:id/chat/stream`.
 *
 * The stream interleaves four event shapes — `tool_call`, `tool_progress`,
 * `title` and plain `content` deltas — and the assistant's reply is split into
 * separate messages at every tool boundary: text accumulates into the current
 * text segment until a tool call arrives, which closes that segment and opens a
 * tool line, and the next `content` delta starts a fresh segment after it.
 *
 * Shared by the full chat page and the floating chat widget so the two never
 * drift on stream handling.
 */
export function useChatStream({
  projectId,
  onTitle,
  onDone,
}: {
  projectId: string;
  onTitle?: (sessionId: string, title: string) => void;
  onDone?: (sessionId: string) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isSending, setIsSending] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);

  // Callbacks live in refs so `send` stays stable across renders even when the
  // caller passes inline arrow functions.
  const onTitleRef = useRef(onTitle);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onTitleRef.current = onTitle;
    onDoneRef.current = onDone;
  });

  // Navigating away (or closing the widget's project) mid-stream would
  // otherwise leave the EventSource open and retrying forever.
  useEffect(() => {
    return () => {
      sourceRef.current?.close();
      sourceRef.current = null;
    };
  }, []);

  const send = useCallback(
    (
      sessionId: string,
      text: string,
      pageContext?: { path: string; taskId?: string | null },
    ) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      const userMsg: Message = { id: uuid(), role: "user", content: trimmed };
      setMessages((prev) => [...prev, userMsg]);
      setIsSending(true);

      let currentTextMsgId: string | null = null;
      let fullContent = "";
      const createdMsgIds: string[] = [];
      const toolMsgQueue: string[] = [];
      let lastProgressToolName: string | null = null;

      const startTextSegment = () => {
        const id = uuid();
        currentTextMsgId = id;
        fullContent = "";
        createdMsgIds.push(id);
        setMessages((prev) => [
          ...prev,
          { id, role: "assistant", content: "", toolCalls: [] },
        ]);
      };

      const markToolDone = (doneId: string) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === doneId && m.toolCalls?.[0]?.status === "running"
              ? { ...m, toolCalls: [{ ...m.toolCalls[0], status: "success" }] }
              : m,
          ),
        );
      };

      const flushToolQueue = () => {
        while (toolMsgQueue.length > 0) {
          markToolDone(toolMsgQueue.shift()!);
        }
      };

      const addErrorToLastMsg = (errorText: string) => {
        const lastId = createdMsgIds[createdMsgIds.length - 1];
        setMessages((prev) =>
          prev.map((m) =>
            m.id === lastId
              ? {
                  ...m,
                  content: m.content ? m.content + "\n\n" + errorText : errorText,
                }
              : m,
          ),
        );
      };

      startTextSegment();

      const url = api.projects.getChatStreamUrl(
        projectId,
        sessionId,
        trimmed,
        pageContext,
      );
      const eventSource = new EventSource(url);
      sourceRef.current?.close();
      sourceRef.current = eventSource;

      const finish = () => {
        eventSource.close();
        if (sourceRef.current === eventSource) sourceRef.current = null;
        flushToolQueue();
        setIsSending(false);
      };

      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          if (data.tool_call) {
            currentTextMsgId = null;
            fullContent = "";

            const toolMsgId = uuid();
            createdMsgIds.push(toolMsgId);
            toolMsgQueue.push(toolMsgId);
            setMessages((prev) => [
              ...prev,
              {
                id: toolMsgId,
                role: "assistant",
                content: "",
                toolCalls: [
                  {
                    name: data.tool_call.name,
                    input: data.tool_call.input,
                    output: "",
                    status: "running" as const,
                  },
                ],
              },
            ]);
          } else if (data.tool_progress) {
            const { toolName, content } = data.tool_progress as {
              toolName: string;
              content: string;
            };

            // Progress arriving for a different tool means the previous one
            // finished — the stream has no explicit tool_end event.
            if (
              lastProgressToolName &&
              lastProgressToolName !== toolName &&
              toolMsgQueue.length > 0
            ) {
              markToolDone(toolMsgQueue.shift()!);
            }
            lastProgressToolName = toolName;

            const current = toolMsgQueue[0];
            if (current) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === current && m.toolCalls?.[0]
                    ? {
                        ...m,
                        toolCalls: [
                          {
                            ...m.toolCalls[0],
                            output: m.toolCalls[0].output + content,
                          },
                        ],
                      }
                    : m,
                ),
              );
            }
          } else if (data.title) {
            onTitleRef.current?.(sessionId, data.title);
          } else if (data.content) {
            if (!currentTextMsgId) {
              flushToolQueue();
              startTextSegment();
            }
            fullContent += data.content;
            setMessages((prev) =>
              prev.map((m) =>
                currentTextMsgId && m.id === currentTextMsgId
                  ? { ...m, content: fullContent }
                  : m,
              ),
            );
          }
        } catch {
          // ignore parse errors
        }
      };

      eventSource.addEventListener("done", () => {
        finish();
        onDoneRef.current?.(sessionId);
      });

      eventSource.addEventListener("error", (event) => {
        finish();
        try {
          const data = JSON.parse((event as MessageEvent).data);
          addErrorToLastMsg(`Error: ${data.message || "Stream failed"}`);
        } catch {
          addErrorToLastMsg("Error: Failed to get response");
        }
      });

      eventSource.onerror = () => {
        finish();
      };
    },
    [projectId],
  );

  return { messages, setMessages, isSending, send };
}
