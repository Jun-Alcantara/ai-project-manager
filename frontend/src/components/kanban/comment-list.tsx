"use client";

import { Button } from "@heroui/react";
import { ChevronDownIcon, TrashIcon } from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import { ClaudeIcon } from "@/components/claude-icon";
import type { KanbanComment, KanbanTaskDocumentSummary } from "@/lib/api";
import { MarkdownContent } from "@/components/markdown-content";
import { KanbanDocumentChip } from "./document-chip";

/** Height a collapsed comment is clamped to — roughly six lines of body text. */
const COLLAPSED_MAX_HEIGHT = 132;

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const seconds = Math.floor((now - then) / 1000);

  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

function getInitials(comment: KanbanComment): string {
  if (!comment.user) return "AI";
  const first = comment.user.firstName?.[0] ?? "";
  const last = comment.user.lastName?.[0] ?? "";
  return (first + last).toUpperCase() || "?";
}

function Avatar({ initials, isAI }: { initials: string; isAI: boolean }) {
  return (
    <span
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
        isAI ? "bg-accent/20 text-accent" : "bg-foreground/10 text-foreground"
      }`}
    >
      {initials}
    </span>
  );
}

/**
 * A comment body that clamps itself when it is long enough to bury the comments
 * under it — which agent-written ones usually are.
 */
function CommentBody({ content }: { content: string }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClamped, setIsClamped] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Measured rather than guessed from the text: a short comment can still be
  // tall (an image, a code block), and a long one can be a single wrapped line.
  // Observed too, since images settle on their real height after they load.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () =>
      setIsClamped(body.scrollHeight > COLLAPSED_MAX_HEIGHT + 8);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [content]);

  const isCollapsed = isClamped && !isExpanded;

  return (
    <div>
      <div
        className="relative overflow-hidden"
        style={
          isCollapsed ? { maxHeight: `${COLLAPSED_MAX_HEIGHT}px` } : undefined
        }
      >
        <div
          ref={bodyRef}
          className="break-words [&_>div>*:first-child]:mt-0 [&_>div>*:last-child]:mb-0"
        >
          <MarkdownContent content={content} />
        </div>
        {/* Says "there is more" without the toggle having to carry it alone. */}
        {isCollapsed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent" />
        )}
      </div>
      {isClamped && (
        <button
          type="button"
          className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-foreground"
          onClick={() => setIsExpanded((current) => !current)}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={`size-3 transition-transform ${isExpanded ? "rotate-180" : ""}`}
          />
          {isExpanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

export function KanbanCommentList({
  projectId,
  comments,
  unlinkedDocuments = [],
  currentUserId,
  onDelete,
  onDeleteDocument,
}: {
  projectId: string;
  comments: KanbanComment[];
  /**
   * Documents whose announcing comment was deleted. Surfaced so a document can
   * never end up in the database with nothing in the UI able to reach it.
   */
  unlinkedDocuments?: KanbanTaskDocumentSummary[];
  currentUserId: string;
  onDelete: (commentId: string) => void;
  onDeleteDocument?: (documentId: string) => void;
}) {
  const unlinked =
    unlinkedDocuments.length > 0 ? (
      <div className="mb-3 rounded-lg border border-dashed border-border p-3">
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
          Unlinked context
        </p>
        <div className="flex flex-wrap gap-1.5">
          {unlinkedDocuments.map((document) => (
            <KanbanDocumentChip
              key={document.id}
              projectId={projectId}
              document={document}
              onDelete={onDeleteDocument}
            />
          ))}
        </div>
      </div>
    ) : null;

  if (comments.length === 0) {
    return (
      <>
        {unlinked}
        <p className="py-4 text-center text-xs text-muted">No comments yet.</p>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {unlinked}
      {comments.map((comment) => (
        <div
          key={comment.id}
          className="group flex gap-2.5 rounded-lg border border-border bg-surface p-3"
        >
          <Avatar initials={getInitials(comment)} isAI={!comment.userId} />
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2">
              {comment.user ? (
                <span className="text-xs font-medium text-foreground">
                  {comment.user.firstName} {comment.user.lastName}
                </span>
              ) : (
                <span className="text-xs font-medium text-accent">
                  AI Agent
                </span>
              )}
              {/* Anything with an agent name arrived over MCP, which today is
                  only ever the plugin — so the byline says Claude, and the
                  token it authenticated with stays in the tooltip. */}
              {comment.agentName && (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent"
                  title={`Posted with Claude via "${comment.agentName}"`}
                >
                  <ClaudeIcon className="size-3" />
                  with Claude
                </span>
              )}
              <span className="text-[11px] text-muted">
                {timeAgo(comment.createdAt)}
              </span>
            </div>
            <CommentBody content={comment.content} />
            {comment.documents?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {comment.documents.map((document) => (
                  <KanbanDocumentChip
                    key={document.id}
                    projectId={projectId}
                    document={document}
                    onDelete={onDeleteDocument}
                  />
                ))}
              </div>
            )}
          </div>
          {comment.userId && comment.userId === currentUserId && (
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              aria-label="Delete comment"
              className="opacity-0 transition-opacity group-hover:opacity-100"
              onPress={() => onDelete(comment.id)}
            >
              <TrashIcon
                aria-hidden="true"
                className="size-3.5 text-muted hover:text-danger"
              />
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
