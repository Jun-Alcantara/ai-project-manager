"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Button, Separator, Spinner } from "@heroui/react";
import { DocumentMagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { api } from "@/lib/api";
import { MarkdownContent } from "@/components/markdown-content";

interface ContextDocLearnerProps {
  docKey: string;
  title: string;
  learnLabel: string;
  learningLabel: string;
  emptyHeading: string;
  emptyDescription: string;
}

export function ContextDocLearner({
  docKey,
  title,
  learnLabel,
  learningLabel,
  emptyHeading,
  emptyDescription,
}: ContextDocLearnerProps) {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const activityEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    api.projects
      .getContextDoc(projectId, docKey)
      .then((doc) => {
        if (active) setContent(doc.content);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, docKey]);

  useEffect(() => {
    return () => esRef.current?.close();
  }, []);

  useEffect(() => {
    activityEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activity]);

  const startLearning = useCallback(() => {
    setScanning(true);
    setError(null);
    setActivity([]);

    const pushActivity = (line: string) =>
      setActivity((prev) => [...prev.slice(-200), line]);

    const url = api.projects.getContextStreamUrl(projectId, docKey);
    const es = new EventSource(url);
    esRef.current = es;

    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.tool_call) {
          const input = data.tool_call.input
            ? JSON.stringify(data.tool_call.input)
            : "";
          pushActivity(`→ ${data.tool_call.name} ${input}`);
        } else if (data.tool_progress) {
          pushActivity(`  … ${data.tool_progress.toolName}`);
        } else if (data.saved) {
          setContent(data.saved.content as string);
        } else if (data.content) {
          pushActivity(String(data.content));
        }
      } catch {
        // ignore malformed events
      }
    };

    es.addEventListener("done", () => {
      es.close();
      esRef.current = null;
      setScanning(false);
    });

    es.addEventListener("error", (evt: MessageEvent) => {
      let message = "The scan failed. Please try again.";
      try {
        if (evt.data) message = JSON.parse(evt.data).message ?? message;
      } catch {
        // ignore
      }
      setError(message);
      es.close();
      esRef.current = null;
      setScanning(false);
    });
  }, [projectId, docKey]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (content && !scanning) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold text-foreground">{title}</h2>
          <Button variant="outline" size="sm" onPress={startLearning}>
            Re-learn
          </Button>
        </div>
        <Separator />
        {error && <p className="text-sm text-danger">{error}</p>}
        <MarkdownContent content={content} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {scanning ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Spinner size="sm" />
            <div>
              <p className="text-sm font-medium text-foreground">
                {learningLabel}
              </p>
              <p className="text-xs text-muted">
                The project assistant is exploring your codebase. This may take
                a minute.
              </p>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-muted">
            {activity.length === 0 ? (
              <p>Starting…</p>
            ) : (
              activity.map((line, i) => (
                <p key={i} className="whitespace-pre-wrap break-words">
                  {line}
                </p>
              ))
            )}
            <div ref={activityEndRef} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
          <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-secondary">
            <DocumentMagnifyingGlassIcon
              aria-hidden="true"
              className="size-6 text-muted"
            />
          </div>
          <h2 className="text-lg font-semibold text-foreground">
            {emptyHeading}
          </h2>
          <p className="mt-1 max-w-md text-sm text-muted">{emptyDescription}</p>
          {error && <p className="mt-3 text-sm text-danger">{error}</p>}
          <Button variant="primary" className="mt-5" onPress={startLearning}>
            {learnLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
