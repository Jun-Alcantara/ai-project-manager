"use client";

import { Button } from "@heroui/react";
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  PencilSquareIcon,
  QuestionMarkCircleIcon,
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

export function timeAgo(dateStr: string): string {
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
 * The opening line of a body, with enough markdown taken off it to read as
 * plain text on one line.
 *
 * Deliberately the first *line* rather than the first N characters: an agent's
 * notes almost always open with a title line, and that is the thing worth
 * showing when the rest is folded away.
 */
function firstLine(markdown: string): string {
  for (const raw of markdown.split("\n")) {
    const line = raw
      // Heading hashes, quote marks, and list bullets of either kind.
      .replace(/^\s*(?:[#>*\-+]+|\d+\.)\s*/, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "[image]")
      // A link keeps the words, loses the URL.
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .trim();
    if (line) return line;
  }
  return "(empty)";
}

/**
 * An agent-written comment has no user row, so it gets the accent badge rather
 * than a person's colour — "AI" is the author, not someone whose initials we
 * failed to load.
 */
export function CommentAvatar({
  comment,
  size = "sm",
}: {
  comment: KanbanComment;
  /** `xs` for the faces in a footer, which sit on one short line. */
  size?: "xs" | "sm";
}) {
  if (!comment.user) {
    return (
      <span
        className={`inline-flex ${size === "xs" ? "size-5 text-[7px]" : "size-6 text-[9px]"} shrink-0 items-center justify-center rounded-full bg-accent/20 font-semibold text-accent`}
      >
        AI
      </span>
    );
  }
  return <UserAvatar user={comment.user} size={size} />;
}

/**
 * A comment body that clamps itself when it is long enough to bury the comments
 * under it — which agent-written ones usually are.
 */
function CommentBody({
  content,
  clamp = true,
}: {
  content: string;
  /**
   * False for a body that was just unfolded from a one-line summary. Clamping
   * it again would mean two clicks to read one comment.
   */
  clamp?: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClamped, setIsClamped] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Measured rather than guessed from the text: a short comment can still be
  // tall (an image, a code block), and a long one can be a single wrapped line.
  // Observed too, since images settle on their real height after they load.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !clamp) return;
    const measure = () =>
      setIsClamped(body.scrollHeight > COLLAPSED_MAX_HEIGHT + 8);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [content, clamp]);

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

/**
 * One comment as it is drawn everywhere — in the card's thread and inside a
 * reply thread alike, where a reply is meant to read exactly like any other
 * comment.
 *
 * It keeps its own editing and delete-confirm state rather than taking it from
 * above. Only one comment can be edited at a time in practice, since only one
 * can hold focus, and the alternative was eight props threaded through two
 * different parents.
 */
export function KanbanCommentRow({
  comment,
  currentUserId,
  isProjectOwner,
  members,
  onDelete,
  onEdit,
  onReply,
  onResolve,
  startExpanded = false,
  footer,
}: {
  comment: KanbanComment;
  currentUserId: string;
  /** Only an owner can take down a comment the AI or an agent left. */
  isProjectOwner: boolean;
  members: ProjectMember[];
  onDelete: (commentId: string) => Promise<void>;
  onEdit: (commentId: string, value: ComposerValue) => Promise<void>;
  /** Given only where replying is possible — a thread opener, never a reply. */
  onReply?: (commentId: string) => void;
  /**
   * Settles an open question from its thread. Given only where resolving is
   * possible — an unresolved question, never a reply or an ordinary comment.
   */
  onResolve?: (commentId: string) => Promise<void>;
  /**
   * Opens folded by default. Set on the comment a thread hangs off: there it
   * is the context for everything below it, so folding it away would leave a
   * screen of answers to a question you cannot read.
   */
  startExpanded?: boolean;
  /**
   * What the footer strip shows instead of "Reply" — the replies summary, on a
   * comment that already has some.
   */
  footer?: React.ReactNode;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isUnfolded, setIsUnfolded] = useState(startExpanded);
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const isAgent = comment.userId === null;
  /**
   * A comment posted through an agent's MCP token. These are notes a coding
   * session left behind — a page of them, usually — so the thread shows the
   * opening line and keeps the rest behind a click. Nothing a person typed by
   * hand is folded away.
   */
  const isFolded = comment.agentName !== null && !isUnfolded;
  const isError = comment.kind === "error";
  const isQuestion = comment.kind === "open_question";
  const isResolved = isQuestion && comment.resolvedAt !== null;
  // Editing is the author's alone, and never applies to an AI or agent
  // comment: what the thread shows has to be what the agent said.
  const canEdit = !isAgent && comment.userId === currentUserId;
  const canDelete = isAgent ? isProjectOwner : comment.userId === currentUserId;

  const handleDelete = async () => {
    setIsSaving(true);
    setDeleteError(null);
    try {
      await onDelete(comment.id);
      setIsConfirming(false);
    } catch (err) {
      // Said plainly rather than swallowed — the old version failed in silence.
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete that comment.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleEdit = async (value: ComposerValue) => {
    setIsSaving(true);
    try {
      await onEdit(comment.id, value);
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResolve = async () => {
    if (!onResolve) return;
    setIsResolving(true);
    setResolveError(null);
    try {
      await onResolve(comment.id);
    } catch (err) {
      // Shown on the card, not as a toast: the usual failure is "this thread
      // hasn't decided anything yet", which is a sentence about *this*
      // question and is useless anywhere else.
      setResolveError(
        err instanceof Error ? err.message : "Could not resolve that question.",
      );
    } finally {
      setIsResolving(false);
    }
  };

  /**
   * A settled question folds to one line.
   *
   * Its decision already lives on the ticket, which is the whole point of
   * resolving it — what is left here is the record of how it got there. Worth
   * keeping, not worth the column it was taking: a spec lands with several of
   * these, and at full height they pushed every real comment off the screen.
   */
  if (isResolved && !isUnfolded) {
    return (
      <button
        type="button"
        onClick={() => setIsUnfolded(true)}
        aria-expanded={false}
        className="group flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <CheckCircleIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-success"
        />
        <span className="shrink-0 text-[11px] font-medium text-success">
          Settled
        </span>
        {/* The question, not the decision: it is what you scan the column for
            when you want to find this thread again. The decision is one click
            away and is the reason to open it. */}
        <span className="min-w-0 flex-1 truncate text-xs text-muted">
          {firstLine(comment.content)}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3 shrink-0 text-muted transition-colors group-hover:text-foreground"
        />
      </button>
    );
  }

  return (
    <div
      className={`group rounded-lg border ${
        isError
          ? "border-danger/40 bg-danger/5"
          : // An unsettled question is the one thing in the thread that is
            // asking something of the reader, so it is the one thing tinted.
            // Once resolved it drops back to an ordinary card — the decision
            // now lives on the ticket, and the thread is just how it got there.
            isQuestion && !isResolved
            ? "border-warning/40 bg-warning/5"
            : "border-border bg-surface"
      }`}
    >
      <div className="p-3">
        {/* The card's header: who wrote it, when, and what you can do to it.
            No rule under it — the gap is the separation — which is what lets
            the body below run the full width of the card instead of being
            indented into a column beside the avatar. A comment is mostly
            body, and that column was costing it a quarter of the width. */}
        <div className="mb-2 flex items-center gap-2">
          {isError ? (
            <ExclamationTriangleIcon
              aria-hidden="true"
              className="size-6 shrink-0 p-0.5 text-danger"
            />
          ) : isQuestion ? (
            isResolved ? (
              <CheckCircleIcon
                aria-hidden="true"
                className="size-6 shrink-0 p-0.5 text-success"
              />
            ) : (
              <QuestionMarkCircleIcon
                aria-hidden="true"
                className="size-6 shrink-0 p-0.5 text-warning"
              />
            )
          ) : (
            <CommentAvatar comment={comment} />
          )}

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {comment.user ? (
              <span className="text-xs font-medium text-foreground">
                {comment.user.firstName} {comment.user.lastName}
              </span>
            ) : isQuestion ? (
              <span
                className={`text-xs font-medium ${
                  isResolved ? "text-success" : "text-warning"
                }`}
              >
                {isResolved ? "Settled" : "Open question"}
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

          {!isEditing && (canEdit || canDelete) && (
            <div className="ml-auto flex shrink-0 gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              {canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  isIconOnly
                  aria-label="Edit comment"
                  onPress={() => {
                    setIsEditing(true);
                    setIsConfirming(false);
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
                    setIsConfirming(true);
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

        {isEditing ? (
          <KanbanCommentComposer
            members={members}
            currentUserId={currentUserId}
            submitting={isSaving}
            autoFocus
            submitLabel="Save"
            // The block tree when there is one; otherwise the editor
            // parses the markdown, which is all an older comment has.
            initialJson={comment.contentJson}
            onSubmit={(value) => void handleEdit(value)}
            onCancel={() => setIsEditing(false)}
          />
        ) : isFolded ? (
          <button
            type="button"
            onClick={() => setIsUnfolded(true)}
            className="flex w-full cursor-pointer items-center gap-1 rounded text-left text-xs text-muted outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{firstLine(comment.content)}</span>
          </button>
        ) : (
          <>
            {/* Unclamped when it was just unfolded — one click to open a
                comment, not two. */}
            <CommentBody
              content={comment.content}
              clamp={comment.agentName === null}
            />
            {comment.agentName !== null && (
              <button
                type="button"
                onClick={() => setIsUnfolded(false)}
                className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-foreground"
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3 rotate-180"
                />
                Collapse
              </button>
            )}
          </>
        )}

        {isConfirming && (
          <DeleteConfirm
            error={deleteError}
            pending={isSaving}
            onConfirm={() => void handleDelete()}
            onCancel={() => {
              setIsConfirming(false);
              setDeleteError(null);
            }}
          />
        )}

        {/* What the thread was taken to have agreed. Kept on the card as well
            as folded into the ticket, so the decision can be read without
            diffing the description against what it used to say. */}
        {isResolved && comment.resolution && (
          <div className="mt-3 rounded-md border border-success/30 bg-success/5 p-2.5">
            <p className="mb-1 text-[11px] font-medium text-success">
              Agreed{comment.resolvedAt && ` ${timeAgo(comment.resolvedAt)}`}
            </p>
            <p className="text-xs leading-relaxed text-foreground">
              {comment.resolution}
            </p>
          </div>
        )}

        {/* The way back to one line. Only a settled question gets this — an
            agent comment has its own Collapse under the body, and nothing else
            here folds at all. */}
        {isResolved && (
          <button
            type="button"
            onClick={() => setIsUnfolded(false)}
            className="mt-2 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-foreground"
          >
            <ChevronDownIcon aria-hidden="true" className="size-3 rotate-180" />
            Collapse
          </button>
        )}

        {/* Always on show, not tucked behind hover like edit and delete: an
            unsettled question is asking to be acted on, and the whole point of
            lifting these out of the description was that they stop being
            invisible. */}
        {!isEditing && isQuestion && !isResolved && onResolve && (
          <div className="mt-3 flex flex-col gap-2">
            {resolveError && (
              <p className="text-[11px] leading-relaxed text-danger">
                {resolveError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                isPending={isResolving}
                isDisabled={isResolving}
                onPress={() => void handleResolve()}
                className="!h-6 text-[11px]"
              >
                <CheckCircleIcon aria-hidden="true" className="size-3.5" />
                {isResolving ? "Reading the thread..." : "Resolve"}
              </Button>
              <span className="text-[11px] text-muted">
                {isResolving
                  ? "Working out what was agreed and writing it into the ticket."
                  : "Settles this from the replies and updates the ticket."}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* The strip along the bottom of the card, and the way into the thread.
          The whole strip is the target rather than the words in it: it is one
          short line at the foot of a wide card, and aiming at "Reply" was
          asking for precision the row does not need. Absent in the thread
          view, where every comment on screen is already the conversation. */}
      {!isEditing && onReply && (
        <button
          type="button"
          onClick={() => {
            onReply(comment.id);
            setIsConfirming(false);
          }}
          className="flex w-full cursor-pointer items-center justify-end rounded-b-lg border-t border-border px-3 py-1.5 text-[11px] font-medium text-muted outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          {footer ?? "Reply"}
        </button>
      )}
    </div>
  );
}
