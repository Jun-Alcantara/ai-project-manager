"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import {
  MagnifyingGlassIcon,
  DocumentTextIcon,
  FolderIcon,
  ClipboardIcon,
  HashtagIcon,
  ArrowsRightLeftIcon,
  GlobeAltIcon,
} from "@heroicons/react/24/outline";
import type { Message, ToolCall } from "./types";

/**
 * Rendering pieces shared by the full chat page and the floating chat widget.
 * Both consume the same SSE stream shape, so they render messages identically —
 * only the surrounding chrome differs.
 */

export function ToolIcon({ name }: { name: string }) {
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

export function getToolLabel(
  name: string,
  input: Record<string, unknown>,
): string {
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

export function ToolCallLine({ toolCall }: { toolCall: ToolCall }) {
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

export function CodeBlock({
  language,
  code,
}: {
  language?: string;
  code: string;
}) {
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

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children))
    return children.map((c) => (typeof c === "string" ? c : "")).join("");
  return "";
}

export function AIContent({ content }: { content: string }) {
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

export function MessageBubble({ message }: { message: Message }) {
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
            <span className="text-[10px] text-accent-foreground/50">
              from Slack
            </span>
          </div>
        )}
        {isUser ? message.content : <AIContent content={message.content} />}
      </div>
    </div>
  );
}

/** The three-dot "assistant is thinking" placeholder. */
export function TypingDots() {
  return (
    <div className="flex justify-start">
      <div className="rounded-lg bg-surface-secondary px-4 py-3">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 animate-pulse rounded-full bg-muted" />
          <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.2s]" />
          <span className="h-2 w-2 animate-pulse rounded-full bg-muted [animation-delay:0.4s]" />
        </div>
      </div>
    </div>
  );
}

/**
 * Flattens a message list into the render order both surfaces use: every tool
 * call on an assistant message becomes its own line above the bubble.
 */
export function renderMessages(messages: Message[]): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (const msg of messages) {
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      for (const tc of msg.toolCalls) {
        out.push(
          <ToolCallLine key={`tool-${msg.id}-${tc.name}`} toolCall={tc} />,
        );
      }
    }
    out.push(<MessageBubble key={msg.id} message={msg} />);
  }
  return out;
}

/** True when the last message is an empty assistant shell awaiting its first token. */
export function isAwaitingFirstToken(messages: Message[]): boolean {
  const last = messages[messages.length - 1];
  return (
    messages.length > 0 &&
    last?.role === "assistant" &&
    !last?.toolCalls?.length &&
    last?.content === ""
  );
}
