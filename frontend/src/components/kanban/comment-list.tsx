"use client";

import { Button } from "@heroui/react";
import {
  ChevronDownIcon,
  ExclamationTriangleIcon,
  PencilSquareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useRef, useState } from "react";
import { ClaudeIcon } from "@/components/claude-icon";
import type { KanbanComment, ProjectMember } from "@/lib/api";
import { MarkdownContent } from "@/components/markdown-content";
import {
  KanbanCommentComposer,
  type ComposerValue,
} from "@/components/kanban/comment-composer";
import { UserAvatar } from "@/components/user-avatar";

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

/**
 * An agent-written comment has no user row, so it gets the accent badge rather
 * than a person's colour — "AI" is the author, not someone whose initials we
 * failed to load.
 */
function CommentAvatar({ comment }: { comment: KanbanComment }) {
  if (!comment.user) {
    return (
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[9px] font-semibold text-accent">
        AI
      </span>
    );
  }
  return <UserAvatar user={comment.user} size="sm" />;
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
        // `clip` rather than `hidden`: a hidden box is still a scroll
        // container, so returning focus to something inside it — the image
        // button, after its viewer closes — scrolls the clamped body and
        // leaves the comment showing its middle. A clipped box cannot scroll.
        className="relative overflow-clip"
        style={
          isCollapsed ? { maxHeight: `${COLLAPSED_MAX_HEIGHT}px` } : undefined
        }
      >
        <div
          ref={bodyRef}
          className="break-words [&_>div>*:first-child]:mt-0 [&_>div>*:last-child]:mb-0"
        >
          {/* Images open full size: the column is narrow and a comment is
              clamped, so a screenshot posted in the thread is only ever a
              thumbnail until it is clicked. */}
          <MarkdownContent content={content} zoomableImages />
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

/**
 * Delete asks first, in place rather than in a dialog: the thread is already
 * inside a modal, and stacking a second one over it loses the comment being
 * talked about. Any failure lands here too, next to what it is about.
 */
function DeleteConfirm({
  error,
  pending,
  onConfirm,
  onCancel,
}: {
  error: string | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-2 rounded-md border border-danger/40 bg-danger/10 p-2">
      <p className="text-[11px] text-foreground">
        {error ?? "Delete this comment? This cannot be undone."}
      </p>
      <div className="mt-1.5 flex gap-1.5">
        <Button
          size="sm"
          variant="danger"
          isPending={pending}
          onPress={onConfirm}
          className="!h-6 text-[11px]"
        >
          {error ? "Try again" : "Delete"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onPress={onCancel}
          className="!h-6 text-[11px]"
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function KanbanCommentList({
  comments,
  currentUserId,
  isProjectOwner,
  members,
  onDelete,
  onEdit,
}: {
  comments: KanbanComment[];
  currentUserId: string;
  /** Only an owner can take down a comment the AI or an agent left. */
  isProjectOwner: boolean;
  members: ProjectMember[];
  onDelete: (commentId: string) => Promise<void>;
  onEdit: (commentId: string, value: ComposerValue) => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (comments.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-muted">No comments yet.</p>
    );
  }

  const handleDelete = async (commentId: string) => {
    setSavingId(commentId);
    setDeleteError(null);
    try {
      await onDelete(commentId);
      setConfirmingId(null);
    } catch (err) {
      // Said plainly rather than swallowed — the old version failed in silence.
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete that comment.",
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleEdit = async (commentId: string, value: ComposerValue) => {
    setSavingId(commentId);
    try {
      await onEdit(commentId, value);
      setEditingId(null);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {comments.map((comment) => {
        const isAgent = comment.userId === null;
        const isError = comment.kind === "error";
        // Editing is the author's alone, and never applies to an AI or agent
        // comment: what the thread shows has to be what the agent said.
        const canEdit = !isAgent && comment.userId === currentUserId;
        const canDelete = isAgent
          ? isProjectOwner
          : comment.userId === currentUserId;

        return (
          <div
            key={comment.id}
            className={`group flex gap-2.5 rounded-lg border p-3 ${
              isError
                ? "border-danger/40 bg-danger/5"
                : "border-border bg-surface"
            }`}
          >
            {isError ? (
              <ExclamationTriangleIcon
                aria-hidden="true"
                className="size-6 shrink-0 p-0.5 text-danger"
              />
            ) : (
              <CommentAvatar comment={comment} />
            )}
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                {comment.user ? (
                  <span className="text-xs font-medium text-foreground">
                    {comment.user.firstName} {comment.user.lastName}
                  </span>
                ) : (
                  <span
                    className={`text-xs font-medium ${isError ? "text-danger" : "text-accent"}`}
                  >
                    {isError ? "AI could not answer" : "AI Agent"}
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
                {comment.editedAt && (
                  <span
                    className="text-[11px] text-muted"
                    title={`Edited ${new Date(comment.editedAt).toLocaleString()}`}
                  >
                    · edited {timeAgo(comment.editedAt)}
                  </span>
                )}
              </div>

              {editingId === comment.id ? (
                <KanbanCommentComposer
                  members={members}
                  currentUserId={currentUserId}
                  submitting={savingId === comment.id}
                  autoFocus
                  submitLabel="Save"
                  // The block tree when there is one; otherwise the editor
                  // parses the markdown, which is all an older comment has.
                  initialJson={comment.contentJson}
                  onSubmit={(value) => void handleEdit(comment.id, value)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <CommentBody content={comment.content} />
              )}

              {confirmingId === comment.id && (
                <DeleteConfirm
                  error={deleteError}
                  pending={savingId === comment.id}
                  onConfirm={() => void handleDelete(comment.id)}
                  onCancel={() => {
                    setConfirmingId(null);
                    setDeleteError(null);
                  }}
                />
              )}
            </div>

            {editingId !== comment.id && (canEdit || canDelete) && (
              <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    aria-label="Edit comment"
                    onPress={() => {
                      setEditingId(comment.id);
                      setConfirmingId(null);
                    }}
                  >
                    <PencilSquareIcon
                      aria-hidden="true"
                      className="size-3.5 text-muted hover:text-foreground"
                    />
                  </Button>
                )}
                {canDelete && (
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    aria-label="Delete comment"
                    onPress={() => {
                      setConfirmingId(comment.id);
                      setDeleteError(null);
                    }}
                  >
                    <TrashIcon
                      aria-hidden="true"
                      className="size-3.5 text-muted hover:text-danger"
                    />
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
