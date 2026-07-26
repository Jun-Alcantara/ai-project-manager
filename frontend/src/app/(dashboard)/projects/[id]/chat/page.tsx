"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Button, TextArea, TextField, Spinner } from "@heroui/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import {
  PaperAirplaneIcon,
  SparklesIcon,
  PlusIcon,
  MagnifyingGlassIcon,
  DocumentTextIcon,
  FolderIcon,
  ClipboardIcon,
  ChevronDownIcon,
  HashtagIcon,
  ArrowsRightLeftIcon,
  GlobeAltIcon,
} from "@heroicons/react/24/outline";
import { api, type ChatSession, type ChatMessage, type Agent } from "@/lib/api";
import { uuid } from "@/lib/uuid";

type ToolCall = {
  name: string;
  input: Record<string, unknown>;
  output: string;
  status?: "running" | "success" | "error";
};

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCall[];
  metadata?: {
    slackUserId?: string;
    slackUserName?: string;
    slackMessageTs?: string;
  } | null;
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

function ToolIcon({ name }: { name: string }) {
  switch (name) {
    case "search_code":
      return <MagnifyingGlassIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
    case "read_file":
    case "read_files":
      return <DocumentTextIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
    case "list_directory":
      return <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
    case "list_imports":
      return <ArrowsRightLeftIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
    case "web_fetch":
      return <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
    default:
      return <MagnifyingGlassIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
  }
}

function getToolLabel(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case "search_code":
      return `pattern="${input.pattern}"${input.path ? ` in ${input.path}` : ""}${input.file_types ? ` (${input.file_types})` : ""}`;
    case "read_file":
      return `${input.path}`;
    case "read_files": {
      const files = input.files as Array<{ path: string }> | undefined;
      if (Array.isArray(files) && files.length > 0) {
        return `${files.length} files: ${files.map((f) => f.path).join(", ")}`;
      }
      return `${files?.length ?? 0} files`;
    }
    case "list_imports":
      return `${input.path}`;
    case "web_fetch":
      return `${input.url}`;
    case "list_directory":
      return `${input.path || "/"}`;
    default:
      return Object.values(input).slice(0, 2).join(", ");
  }
}

function ToolCallLine({ toolCall }: { toolCall: ToolCall }) {
  const isRunning = toolCall.status === "running";
  const label = getToolLabel(toolCall.name, toolCall.input);

  return (
    <div className="flex items-center gap-2 py-1 text-xs text-muted">
      <ToolIcon name={toolCall.name} />
      <code className="text-[11px] font-medium">{toolCall.name}</code>
      <span className="truncate">{label}</span>
      {isRunning && (
        <span className="flex items-center gap-0.5 ml-0.5">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted [animation-delay:0.2s]" />
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted [animation-delay:0.4s]" />
        </span>
      )}
    </div>
  );
}

function CodeBlock({ language, code }: { language?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="group relative my-2 rounded-md border border-border overflow-hidden">
      <div className="flex items-center justify-between bg-surface px-3 py-1.5 border-b border-border">
        <span className="text-[11px] text-muted font-mono">
          {language || "text"}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] text-muted hover:text-foreground transition-colors"
        >
          {copied ? (
            <span className="text-[11px]">Copied!</span>
          ) : (
            <>
              <ClipboardIcon aria-hidden="true" className="size-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <Highlight
        theme={themes.vsDark}
        code={code.trimEnd()}
        language={language || "text"}
      >
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className="overflow-x-auto p-3 text-[13px] leading-relaxed"
            style={style}
          >
            <code>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line, key: i })}>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token, key })} />
                  ))}
                </div>
              ))}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
}

function AIContent({ content }: { content: string }) {
  if (!content.trim()) return null;

  return (
    <div className="text-foreground leading-relaxed text-sm [&_p]:my-2 [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal [&_li]:my-0.5 [&_h1]:text-base [&_h2]:text-base [&_h3]:text-sm [&_h4]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h1]:mt-4 [&_h2]:mt-4 [&_h3]:mt-3 [&_h4]:mt-3 [&_hr]:border-border [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_blockquote]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-border [&_th]:bg-surface-secondary [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_td]:text-xs [&_tr]:even:bg-surface/30 [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-surface-secondary [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[13px] [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:before:content-none [&_:not(pre)>code]:after:content-none [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:p-3 [&_pre]:text-[13px] [&_pre]:font-mono [&_pre]:whitespace-pre [&_pre]:bg-[#1e1e1e] [&_pre]:text-[#d4d4d4]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            const codeStr = extractCodeText(children).replace(/\n$/, "");

            if (match) {
              return <CodeBlock language={match[1]} code={codeStr} />;
            }

            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children))
    return children
      .map((c) => (typeof c === "string" ? c : ""))
      .join("");
  return "";
}

function MessageBubble({ message, isSlack }: { message: Message; isSlack?: boolean }) {
  const isUser = message.role === "user";
  const hasContent = message.content.trim().length > 0;
  const slackUserName = message.metadata?.slackUserName;

  if (!hasContent && !isUser) return null;

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-lg px-4 py-2.5 text-sm ${
          isUser
            ? "bg-accent text-accent-foreground whitespace-pre-wrap"
            : "bg-surface-secondary text-foreground"
        }`}
      >
        {isUser && slackUserName && (
          <div className="mb-1 flex items-center gap-1.5">
            <HashtagIcon className="size-3 text-accent-foreground/60" />
            <span className="text-[11px] font-medium text-accent-foreground/70">
              {slackUserName}
            </span>
            <span className="text-[10px] text-accent-foreground/50">from Slack</span>
          </div>
        )}
        {isUser ? (
          message.content
        ) : (
          <AIContent content={message.content} />
        )}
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
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    "project-assistant",
  );
  const [agentDropdownOpen, setAgentDropdownOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeAgent =
    agents.find((a) => a.id === activeSession?.agentId) ?? null;
  const isSlackSession = activeSession?.source === "slack";
  const isSlackEnded = activeSession?.slackSessionEnded === true;

  useEffect(() => {
    api.projects.listChatSessions(projectId).then(setSessions).finally(() => {
      setIsLoadingSessions(false);
    });
  }, [projectId]);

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

  const startNewSession = useCallback(async () => {
    setIsSending(true);
    try {
      const session = await api.projects.createChatSession(
        projectId,
        "New conversation",
        selectedAgentId,
      );
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
      setMessages([]);
    } catch {
      // ignore
    } finally {
      setIsSending(false);
    }
  }, [projectId, selectedAgentId]);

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
    [projectId],
  );

  const handleSend = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed || isSending) return;

    const sessionId = activeSessionId;
    if (!sessionId) return;

    const userMsg: Message = {
      id: uuid(),
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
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

    const flushToolQueue = () => {
      while (toolMsgQueue.length > 0) {
        const doneId = toolMsgQueue.shift()!;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === doneId && m.toolCalls?.[0]?.status === "running"
              ? { ...m, toolCalls: [{ ...m.toolCalls[0], status: "success" }] }
              : m,
          ),
        );
      }
    };

    const addErrorToLastMsg = (errorText: string) => {
      setMessages((prev) =>
        prev.map((m) => {
          const lastId = createdMsgIds[createdMsgIds.length - 1];
          if (m.id === lastId) {
            return {
              ...m,
              content: m.content
                ? m.content + "\n\n" + errorText
                : errorText,
            };
          }
          return m;
        }),
      );
    };

    startTextSegment();

    const url = api.projects.getChatStreamUrl(projectId, sessionId, trimmed);
    const eventSource = new EventSource(url);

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

          if (
            lastProgressToolName &&
            lastProgressToolName !== toolName &&
            toolMsgQueue.length > 0
          ) {
            const doneId = toolMsgQueue.shift()!;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === doneId &&
                m.toolCalls?.[0]?.status === "running"
                  ? {
                      ...m,
                      toolCalls: [{ ...m.toolCalls[0], status: "success" }],
                    }
                  : m,
              ),
            );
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
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId ? { ...s, title: data.title } : s,
            ),
          );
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
      eventSource.close();
      flushToolQueue();
      setIsSending(false);

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, updatedAt: new Date().toISOString() }
            : s,
        ),
      );
    });

    eventSource.addEventListener("error", (event) => {
      eventSource.close();
      flushToolQueue();
      setIsSending(false);
      try {
        const data = JSON.parse((event as MessageEvent).data);
        addErrorToLastMsg(`Error: ${data.message || "Stream failed"}`);
      } catch {
        addErrorToLastMsg("Error: Failed to get response");
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      flushToolQueue();
      setIsSending(false);
    };
  }, [input, isSending, activeSessionId, projectId]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex h-full">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-border md:flex">
        <div className="flex flex-col gap-2 p-3">
          <Button
            variant="ghost"
            className="justify-start gap-2 text-sm"
            onPress={startNewSession}
            fullWidth
          >
            <PlusIcon aria-hidden="true" className="size-4" />
            New chat
          </Button>


        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {isLoadingSessions && (
            <div className="flex justify-center py-4">
              <Spinner size="sm" />
            </div>
          )}

          {sessions.map((session) => (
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
          ))}

          {!isLoadingSessions && sessions.length === 0 && (
            <p className="px-2 text-xs text-muted">No conversations yet</p>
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
            <EmptyState />
          ) : (
            (() => {
              const bubbles: React.ReactNode[] = [];
              for (const msg of messages) {
                if (
                  msg.role === "assistant" &&
                  msg.toolCalls &&
                  msg.toolCalls.length > 0
                ) {
                  for (const tc of msg.toolCalls) {
                    bubbles.push(
                      <ToolCallLine
                        key={`tool-${msg.id}-${tc.name}`}
                        toolCall={tc}
                      />,
                    );
                  }
                }
                bubbles.push(<MessageBubble key={msg.id} message={msg} isSlack={isSlackSession} />);
              }
              return bubbles;
            })()
          )}
          {isSending &&
            messages.length > 0 &&
            messages[messages.length - 1]?.role === "assistant" &&
            !messages[messages.length - 1]?.toolCalls?.length &&
            messages[messages.length - 1]?.content === "" && (
              <div className="flex justify-start">
                <div className="rounded-lg bg-surface-secondary px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.2s]" />
                    <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.4s]" />
                  </div>
                </div>
              </div>
            )}
        </div>

        <div className="shrink-0 border-t border-border p-4">
          {isSlackSession && activeSessionId ? (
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
                  isDisabled={isSending}
                >
                  <TextArea
                    placeholder={
                      activeSessionId
                        ? "Type a message... (Enter to send, Ctrl+Enter for new line)"
                        : "Create a new conversation to start chatting"
                    }
                    onKeyDown={handleKeyDown}
                    className="resize-none border border-border"
                    disabled={!activeSessionId || isSending}
                    rows={2}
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
