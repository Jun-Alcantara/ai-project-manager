"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Button, Input, TextField } from "@heroui/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  PaperAirplaneIcon,
  CpuChipIcon,
  ChevronRightIcon,
  WrenchScrewdriverIcon,
  ExclamationTriangleIcon,
  LightBulbIcon,
} from "@heroicons/react/24/outline";
import { api } from "@/lib/api";
import { uuid } from "@/lib/uuid";

type RunEventKind = "meta" | "event" | "stderr" | "error" | "done";

type RunEvent = {
  kind: RunEventKind;
  data: Record<string, unknown>;
};

type ContentBlock = {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
};

type Turn = {
  id: string;
  role: "user" | "assistant";
  content?: string;
  events: RunEvent[];
};

function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="max-h-64 overflow-auto rounded bg-[#1e1e1e] p-2 text-[11px] leading-relaxed text-[#d4d4d4] whitespace-pre-wrap break-words font-mono">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function contentToString(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) =>
        typeof c === "string"
          ? c
          : typeof (c as { text?: string }).text === "string"
            ? (c as { text: string }).text
            : JSON.stringify(c),
      )
      .join("\n");
  }
  return JSON.stringify(content, null, 2);
}

function MetaCard({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="my-1 rounded-md border border-border bg-surface px-3 py-2 text-xs">
      <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
        <CpuChipIcon aria-hidden="true" className="size-3.5" />
        Claude Code process started
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted">
        {Object.entries(data).map(([k, v]) => (
          <div key={k} className="contents">
            <span className="text-foreground">{k}</span>
            <span className="break-all">{String(v)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SystemInitCard({ data }: { data: Record<string, unknown> }) {
  const [expanded, setExpanded] = useState(false);
  const tools = (data.tools as string[]) ?? [];
  return (
    <div className="my-1 rounded-md border border-border bg-surface text-xs">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-secondary/50"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-3 shrink-0 text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-medium text-foreground">
          session init
        </code>
        <span className="truncate text-muted">
          {String(data.model ?? "")} · {tools.length} tools
        </span>
      </button>
      {expanded && (
        <div className="border-t border-border px-2.5 py-2">
          <JsonBlock value={data} />
        </div>
      )}
    </div>
  );
}

function ThinkingCard({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="my-1 rounded-md border border-border bg-surface text-xs">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-secondary/50"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-3 shrink-0 text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <LightBulbIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
        <span className="text-muted">Thinking</span>
      </button>
      {expanded && (
        <div className="border-t border-border px-2.5 py-2 text-[11px] italic text-muted whitespace-pre-wrap break-words">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolUseCard({
  block,
  result,
}: {
  block: ContentBlock;
  result?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="my-1 rounded-md border border-border bg-surface text-xs">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-secondary/50"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-3 shrink-0 text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <WrenchScrewdriverIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
        <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-medium text-foreground">
          {block.name ?? "tool"}
        </code>
        <span className="truncate text-muted">
          {block.input ? Object.values(block.input).slice(0, 2).join(", ") : ""}
        </span>
      </button>
      {expanded && (
        <div className="space-y-2 border-t border-border px-2.5 py-2">
          <div>
            <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">
              Input
            </p>
            <JsonBlock value={block.input ?? {}} />
          </div>
          {result != null && (
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">
                Result
              </p>
              <pre className="max-h-64 overflow-auto rounded bg-surface-secondary p-2 text-[11px] whitespace-pre-wrap break-words font-mono text-muted">
                {result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GenericEventCard({ event }: { event: RunEvent }) {
  const [expanded, setExpanded] = useState(false);
  const type =
    (event.data.type as string) ??
    (event.kind === "stderr" ? "stderr" : event.kind);
  return (
    <div className="my-1 rounded-md border border-border bg-surface text-xs">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-surface-secondary/50"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={`size-3 shrink-0 text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-medium text-foreground">
          {type}
        </code>
      </button>
      {expanded && (
        <div className="border-t border-border px-2.5 py-2">
          <JsonBlock value={event.data} />
        </div>
      )}
    </div>
  );
}

function StderrCard({ text }: { text: string }) {
  return (
    <div className="my-1 rounded-md border border-warning/40 bg-warning/5 px-2.5 py-1.5 text-[11px] font-mono text-muted whitespace-pre-wrap break-words">
      <span className="mr-1 font-medium text-warning">stderr</span>
      {text}
    </div>
  );
}

function ErrorCard({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="my-1 rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-xs">
      <div className="mb-0.5 flex items-center gap-1.5 font-medium text-danger">
        <ExclamationTriangleIcon aria-hidden="true" className="size-3.5" />
        Error
      </div>
      <p className="text-muted">{String(data.message ?? "Unknown error")}</p>
      {data.hint != null && (
        <p className="mt-1 text-[11px] text-muted">{String(data.hint)}</p>
      )}
    </div>
  );
}

function ResultCard({ data }: { data: Record<string, unknown> }) {
  const isError = Boolean(data.is_error);
  const cost = data.total_cost_usd as number | undefined;
  const durationMs = data.duration_ms as number | undefined;
  const usage = data.usage as
    | { input_tokens?: number; output_tokens?: number }
    | undefined;

  return (
    <div className="my-1 rounded-md border border-border bg-surface px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
        <span className={isError ? "font-medium text-danger" : "font-medium text-success"}>
          {isError ? "error" : "success"}
        </span>
        {durationMs != null && (
          <span className="text-muted">{(durationMs / 1000).toFixed(1)}s</span>
        )}
        {data.num_turns != null && (
          <span className="text-muted">turns={String(data.num_turns)}</span>
        )}
        {usage && (
          <span className="text-muted">
            tokens={usage.input_tokens ?? 0}in/{usage.output_tokens ?? 0}out
          </span>
        )}
        {cost != null && (
          <span className="text-muted">${cost.toFixed(4)}</span>
        )}
      </div>
    </div>
  );
}

function DoneCard({ data }: { data: Record<string, unknown> }) {
  const exitCode = Number(data.exitCode ?? 0);
  const ok = exitCode === 0 && !data.timedOut;
  const elapsed = (Number(data.elapsedMs ?? 0) / 1000).toFixed(1);
  return (
    <div className="my-1 rounded-md border border-border bg-surface px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
        <span className={ok ? "font-medium text-success" : "font-medium text-danger"}>
          {data.timedOut ? "timed out" : ok ? "process done" : "process failed"}
        </span>
        <span className="text-muted">exit={exitCode}</span>
        <span className="text-muted">{elapsed}s</span>
        <span className="text-muted">events={String(data.eventCount ?? 0)}</span>
      </div>
      {data.stderr != null && (
        <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-surface-secondary p-2 text-[11px] whitespace-pre-wrap break-words font-mono text-muted">
          {String(data.stderr)}
        </pre>
      )}
    </div>
  );
}

function MarkdownText({ content }: { content: string }) {
  if (!content.trim()) return null;
  return (
    <div className="my-1 text-foreground leading-relaxed text-sm [&_p]:my-2 [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal [&_li]:my-0.5 [&_h1]:text-base [&_h2]:text-base [&_h3]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:p-3 [&_pre]:text-[13px] [&_pre]:font-mono [&_pre]:bg-[#1e1e1e] [&_pre]:text-[#d4d4d4] [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-surface-secondary [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[13px] [&_:not(pre)>code]:font-mono">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

function AssistantTurn({ turn }: { turn: Turn }) {
  const toolResults = new Map<string, string>();
  for (const ev of turn.events) {
    if (ev.kind !== "event") continue;
    if (ev.data.type === "user") {
      const msg = ev.data.message as { content?: ContentBlock[] } | undefined;
      const blocks = Array.isArray(msg?.content) ? msg!.content : [];
      for (const b of blocks) {
        if (b.type === "tool_result" && b.tool_use_id) {
          toolResults.set(b.tool_use_id, contentToString(b.content));
        }
      }
    }
  }

  const rendered: React.ReactNode[] = [];
  turn.events.forEach((ev, i) => {
    if (ev.kind === "meta") {
      rendered.push(<MetaCard key={`m${i}`} data={ev.data} />);
      return;
    }
    if (ev.kind === "stderr") {
      rendered.push(<StderrCard key={`e${i}`} text={String(ev.data.text ?? "")} />);
      return;
    }
    if (ev.kind === "error") {
      rendered.push(<ErrorCard key={`err${i}`} data={ev.data} />);
      return;
    }
    if (ev.kind === "done") {
      rendered.push(<DoneCard key={`d${i}`} data={ev.data} />);
      return;
    }

    const type = ev.data.type as string | undefined;
    if (type === "system") {
      rendered.push(<SystemInitCard key={`s${i}`} data={ev.data} />);
      return;
    }
    if (type === "result") {
      rendered.push(<ResultCard key={`r${i}`} data={ev.data} />);
      return;
    }
    if (type === "assistant") {
      const msg = ev.data.message as { content?: ContentBlock[] } | undefined;
      const blocks = Array.isArray(msg?.content) ? msg!.content : [];
      blocks.forEach((b, j) => {
        if (b.type === "thinking" && b.thinking) {
          rendered.push(<ThinkingCard key={`t${i}-${j}`} text={b.thinking} />);
        } else if (b.type === "text" && b.text) {
          rendered.push(<MarkdownText key={`tx${i}-${j}`} content={b.text} />);
        } else if (b.type === "tool_use") {
          rendered.push(
            <ToolUseCard
              key={`tu${i}-${j}`}
              block={b}
              result={b.id ? toolResults.get(b.id) : undefined}
            />,
          );
        }
      });
      return;
    }
    if (type === "user") {
      return;
    }
    rendered.push(<GenericEventCard key={`g${i}`} event={ev} />);
  });

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-[95%] rounded-lg bg-surface-secondary px-4 py-3 text-sm text-foreground">
        {rendered}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16">
      <div className="rounded-full bg-surface-secondary p-4">
        <CpuChipIcon aria-hidden="true" className="size-8 text-muted" />
      </div>
      <p className="text-sm font-medium text-foreground">Run Claude Code directly</p>
      <p className="max-w-sm text-center text-sm text-muted">
        Send a prompt straight to the Claude Code CLI in this project&apos;s
        workspace. The full event stream — thinking, tools, text, and process
        info — is shown below.
      </p>
    </div>
  );
}

export default function ProjectClaudeCodePage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns, isSending]);

  const handleSend = useCallback(() => {
    const trimmed = input.trim();
    if (!trimmed || isSending) return;

    const userTurn: Turn = {
      id: uuid(),
      role: "user",
      content: trimmed,
      events: [],
    };
    const assistantId = uuid();

    setTurns((prev) => [
      ...prev,
      userTurn,
      { id: assistantId, role: "assistant", content: "", events: [] },
    ]);
    setInput("");
    setIsSending(true);

    const url = api.projects.getClaudeCodeStreamUrl(projectId, trimmed);
    const eventSource = new EventSource(url);

    const updateAssistant = (updater: (t: Turn) => Turn) => {
      setTurns((prev) =>
        prev.map((t) => (t.id === assistantId ? updater(t) : t)),
      );
    };

    eventSource.onmessage = (event) => {
      try {
        const runEvent = JSON.parse(event.data) as RunEvent;
        updateAssistant((t) => ({
          ...t,
          events: [...t.events, runEvent],
        }));
      } catch {
        // ignore parse errors
      }
    };

    eventSource.addEventListener("done", () => {
      eventSource.close();
      setIsSending(false);
    });

    eventSource.addEventListener("error", (event) => {
      eventSource.close();
      setIsSending(false);
      try {
        const data = JSON.parse((event as MessageEvent).data);
        updateAssistant((t) => ({
          ...t,
          events: [
            ...t.events,
            { kind: "error", data: { message: data.message } },
          ],
        }));
      } catch {
        // connection closed
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      setIsSending(false);
    };
  }, [input, isSending, projectId]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {turns.length === 0 ? (
          <EmptyState />
        ) : (
          turns.map((turn) =>
            turn.role === "user" ? (
              <div key={turn.id} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-accent px-4 py-2.5 text-sm text-accent-foreground">
                  {turn.content}
                </div>
              </div>
            ) : (
              <AssistantTurn key={turn.id} turn={turn} />
            ),
          )
        )}
        {isSending &&
          turns.length > 0 &&
          turns[turns.length - 1]?.role === "assistant" &&
          turns[turns.length - 1]?.events.length === 0 && (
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
        <div className="flex items-end gap-2">
          <TextField
            value={input}
            onChange={setInput}
            className="flex-1"
            isDisabled={isSending}
          >
            <Input
              placeholder="Send a prompt to Claude Code..."
              onKeyDown={handleKeyDown}
              className="border border-border"
            />
          </TextField>
          <Button
            variant="primary"
            isIconOnly
            onPress={handleSend}
            isDisabled={!input.trim() || isSending}
            aria-label="Send prompt"
          >
            <PaperAirplaneIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
