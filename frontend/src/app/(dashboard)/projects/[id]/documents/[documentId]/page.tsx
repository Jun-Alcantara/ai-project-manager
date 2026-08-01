"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Separator, Spinner } from "@heroui/react";
import {
  ArrowLeftIcon,
  ClockIcon,
  DocumentTextIcon,
} from "@heroicons/react/24/outline";
import { api } from "@/lib/api";
import type {
  KanbanDocumentRevisionSummary,
  KanbanTaskDocument,
} from "@/lib/api";
import { MarkdownContent } from "@/components/markdown-content";

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function authorName(
  author: { firstName: string; lastName: string } | null,
): string {
  if (!author) return "AI Agent";
  return `${author.firstName} ${author.lastName}`.trim() || "Unknown";
}

/**
 * The page an agent's context document is read on. Opened in a new tab from the
 * attachment chip in the task modal, and sitting inside (dashboard) so it
 * inherits the auth guard — a cold-pasted link logs in and lands back here.
 */
export default function DocumentPage() {
  const params = useParams<{ id: string; documentId: string }>();
  const projectId = params.id;
  const documentId = params.documentId;

  const [document, setDocument] = useState<KanbanTaskDocument | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [revisions, setRevisions] = useState<KanbanDocumentRevisionSummary[]>(
    [],
  );
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  // null means "showing the current version".
  const [viewing, setViewing] = useState<{
    version: number;
    title: string;
    content: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Switching documents has to show the spinner again, which the rule can't
    // express — same targeted exception the board page makes when loading a task.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true);
    api.projects
      .getKanbanDocument(projectId, documentId)
      .then((data) => {
        if (cancelled) return;
        setDocument(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Could not load this document",
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, documentId]);

  const toggleHistory = useCallback(async () => {
    if (isHistoryOpen) {
      setIsHistoryOpen(false);
      return;
    }
    setIsHistoryOpen(true);
    if (revisions.length > 0) return;
    try {
      setRevisions(
        await api.projects.listKanbanDocumentRevisions(projectId, documentId),
      );
    } catch {
      // an unreadable history shouldn't take the document down with it
    }
  }, [isHistoryOpen, revisions.length, projectId, documentId]);

  const openRevision = useCallback(
    async (version: number) => {
      try {
        const revision = await api.projects.getKanbanDocumentRevision(
          projectId,
          documentId,
          version,
        );
        setViewing({
          version: revision.version,
          title: revision.title,
          content: revision.content,
        });
      } catch {
        // leave the current version on screen
      }
    },
    [projectId, documentId],
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !document) {
    return (
      <div className="rounded-lg border border-border bg-surface p-8 text-center">
        <p className="text-sm text-foreground">
          {error ?? "Document not found"}
        </p>
        <p className="mt-1 text-xs text-muted">
          It may have been deleted, or belong to another project.
        </p>
      </div>
    );
  }

  const body = viewing?.content ?? document.content;

  return (
    <div>
      <Link
        href={`/projects/${projectId}/kanban/${document.task.boardId}?taskId=${document.taskId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
        {document.task.title}
      </Link>

      <div className="flex items-start gap-2">
        <DocumentTextIcon
          aria-hidden="true"
          className="mt-1 size-5 shrink-0 text-muted"
        />
        <h1 className="text-xl font-semibold text-foreground">
          {viewing?.title ?? document.title}
        </h1>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className={document.author ? undefined : "text-accent"}>
          {authorName(document.author)}
        </span>
        <span>Updated {timeAgo(document.updatedAt)}</span>
        <span>{formatBytes(document.byteSize)}</span>
        {document.version > 1 && (
          <button
            type="button"
            onClick={toggleHistory}
            className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 transition-colors hover:border-accent/40 hover:text-foreground"
          >
            <ClockIcon aria-hidden="true" className="size-3" />v
            {document.version}
          </button>
        )}
      </div>

      {isHistoryOpen && document.version > 1 && (
        <div className="mt-3 rounded-lg border border-border bg-surface p-3">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted">
            Previous versions
          </p>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setViewing(null)}
              className={`flex items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-default ${
                viewing ? "text-muted" : "font-medium text-foreground"
              }`}
            >
              <span>v{document.version}</span>
              <span className="text-muted">current</span>
            </button>
            {revisions.map((revision) => (
              <button
                key={revision.version}
                type="button"
                onClick={() => openRevision(revision.version)}
                className={`flex items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-default ${
                  viewing?.version === revision.version
                    ? "font-medium text-foreground"
                    : "text-muted"
                }`}
              >
                <span>v{revision.version}</span>
                <span>{timeAgo(revision.createdAt)}</span>
                <span className="opacity-60">
                  {formatBytes(revision.byteSize)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {viewing && (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs">
          <span className="text-foreground">
            Viewing v{viewing.version} — this is not the current version.
          </span>
          <button
            type="button"
            onClick={() => setViewing(null)}
            className="text-accent underline"
          >
            Back to current
          </button>
        </div>
      )}

      <Separator className="my-5" />

      <MarkdownContent content={body} />
    </div>
  );
}
