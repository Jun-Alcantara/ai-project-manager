"use client";

import { Button } from "@heroui/react";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { useEffect, useRef } from "react";
import type { KanbanComment, ProjectMember } from "@/lib/api";
import {
  KanbanCommentComposer,
  type ComposerValue,
} from "@/components/kanban/comment-composer";
import {
  CommentAvatar,
  KanbanCommentRow,
} from "@/components/kanban/comment-row";

/**
 * One conversation, on its own: the comment that started it, and everything
 * said since, listed the way the card's own column lists comments.
 *
 * It takes over the comments column rather than nesting inside it. Replies
 * indented under their parent worked while there were two of them and stopped
 * working at ten — this gives a conversation the whole width, and gives the
 * card's column back to the comments that started conversations.
 *
 * Only the header is fixed. The comment that opened the thread scrolls away
 * with the rest of it: on a long conversation a pinned copy ate the top of the
 * column without earning it, and the header already names who started it.
 */
export function KanbanCommentThread({
  parent,
  replies,
  currentUserId,
  isProjectOwner,
  members,
  submitting,
  error,
  onClose,
  onDelete,
  onEdit,
  onReply,
  onResolve,
  thinking,
}: {
  parent: KanbanComment;
  replies: KanbanComment[];
  currentUserId: string;
  isProjectOwner: boolean;
  members: ProjectMember[];
  submitting: boolean;
  /** Why the last reply did not send, shown above the composer. */
  error: string | null;
  onClose: () => void;
  onDelete: (commentId: string) => Promise<void>;
  onEdit: (commentId: string, value: ComposerValue) => Promise<void>;
  onReply: (value: ComposerValue) => void;
  /** Settles an open question from this thread and folds it into the ticket. */
  onResolve: (commentId: string) => Promise<void>;
  /**
   * The "an answer is coming" strip, when an AI run is bound for *this*
   * thread. Passed in rather than decided here: which thread a run is
   * answering into is board state, and the thread only needs to know where to
   * put it.
   */
  thinking?: React.ReactNode;
}) {
  const endRef = useRef<HTMLDivElement>(null);

  // Opening a thread should land on its newest reply, and a reply you just
  // wrote should not leave you scrolled above it.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [replies.length]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          isIconOnly
          aria-label="Back to all comments"
          onPress={onClose}
        >
          <ArrowLeftIcon
            aria-hidden="true"
            className="size-4 text-muted hover:text-foreground"
          />
        </Button>
        {parent.kind === "open_question" ? (
          <span className="text-xs text-muted">
            {parent.resolvedAt ? "Settled question" : "Open question"}
          </span>
        ) : (
          <>
            <span className="text-xs text-muted">Thread by</span>
            <CommentAvatar comment={parent} />
            <span className="text-xs font-medium text-foreground">
              {parent.user
                ? `${parent.user.firstName} ${parent.user.lastName}`.trim()
                : "AI Agent"}
            </span>
          </>
        )}
      </div>

      {/* `pb-3` for the same reason the card's own list has it: the last
          reply must not end flush against the rule above the composer. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {/* The comment the thread hangs off, drawn as the ordinary comment it
            is. What separates it from the answers is the ruled count below,
            which is also where the count lives now — in the header it sat
            miles from the replies it was counting. */}
        <div>
          <KanbanCommentRow
            comment={parent}
            currentUserId={currentUserId}
            isProjectOwner={isProjectOwner}
            members={members}
            onDelete={onDelete}
            onEdit={onEdit}
            // The thread view is where a question is actually settled: the
            // argument that decides it is on screen, which is not true of the
            // collapsed row in the card's list.
            onResolve={replies.length > 0 ? onResolve : undefined}
            startExpanded
          />
        </div>

        {/* ───── 8 replies ───── : the divider and the count in one, so the
            line that separates the opening comment from the answers is the
            same line that says how many there are. */}
        <div className="my-3 flex items-center gap-3">
          <span className="h-px flex-1 bg-border" />
          <span className="shrink-0 text-[11px] text-muted">
            {replies.length === 0
              ? "No replies yet"
              : `${replies.length} ${replies.length === 1 ? "reply" : "replies"}`}
          </span>
          <span className="h-px flex-1 bg-border" />
        </div>

        {replies.length > 0 && (
          <div className="flex flex-col gap-3">
            {replies.map((reply) => (
              <KanbanCommentRow
                key={reply.id}
                comment={reply}
                currentUserId={currentUserId}
                isProjectOwner={isProjectOwner}
                members={members}
                onDelete={onDelete}
                onEdit={onEdit}
              />
            ))}
          </div>
        )}
        {/* Under the last reply, where the answer itself will appear. */}
        {thinking}
        <div ref={endRef} />
      </div>

      {/* Matches the card's own composer: negative margins cancel the
          column's padding so the rule runs edge to edge, then the padding goes
          back on. */}
      <div className="-mx-4 shrink-0 border-t border-border px-4 pt-3 md:-mx-6 md:px-6">
        {error && (
          <p className="mb-2 rounded-lg border border-danger/40 bg-danger/10 p-2 text-[11px] text-danger">
            {error}
          </p>
        )}
        <KanbanCommentComposer
          // Keyed by thread so opening a different one builds a fresh editor
          // rather than reusing this one's document, which BlockNote only
          // reads on mount.
          key={parent.id}
          members={members}
          currentUserId={currentUserId}
          submitting={submitting}
          autoFocus
          onSubmit={onReply}
        />
      </div>
    </div>
  );
}
