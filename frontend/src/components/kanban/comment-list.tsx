"use client";

import type { KanbanComment, ProjectMember } from "@/lib/api";
import type { ComposerValue } from "@/components/kanban/comment-composer";
import {
  CommentAvatar,
  KanbanCommentRow,
} from "@/components/kanban/comment-row";

/** How many faces the summary shows before it gives up and counts instead. */
const MAX_SUMMARY_AVATARS = 3;

/**
 * Splits a flat thread into the top-level comments and the replies under each.
 *
 * The server hands back one flat, time-ordered list and lets the client shape
 * it — which is what keeps the realtime handlers able to patch a single comment
 * by id. Written against `parentCommentId` rather than `depth`, so it already
 * groups whatever depth the server one day allows.
 *
 * A reply whose parent is not in the list is kept rather than dropped: losing
 * somebody's words to a gap in the data is worse than showing them at the top.
 */
export function toThreads(
  comments: KanbanComment[],
): Array<{ comment: KanbanComment; replies: KanbanComment[] }> {
  const present = new Set(comments.map((c) => c.id));
  const repliesByParent = new Map<string, KanbanComment[]>();

  for (const comment of comments) {
    const parentId = comment.parentCommentId;
    if (!parentId || !present.has(parentId)) continue;
    repliesByParent.set(parentId, [
      ...(repliesByParent.get(parentId) ?? []),
      comment,
    ]);
  }

  return comments
    .filter((c) => !c.parentCommentId || !present.has(c.parentCommentId))
    .map((comment) => ({
      comment,
      replies: repliesByParent.get(comment.id) ?? [],
    }));
}

/**
 * What the footer of an answered comment shows: how many replies, and the
 * faces of whoever wrote them.
 *
 * Display only. The whole footer strip is the button — see `KanbanCommentRow`
 * — so this must not be one itself.
 */
function RepliesSummary({ replies }: { replies: KanbanComment[] }) {
  // One face per person, in the order they first replied. A thread is usually
  // two or three people, and repeating the same avatar says nothing.
  const faces: KanbanComment[] = [];
  const seen = new Set<string>();
  for (const reply of replies) {
    const who = reply.userId ?? "ai";
    if (seen.has(who)) continue;
    seen.add(who);
    faces.push(reply);
    if (faces.length === MAX_SUMMARY_AVATARS) break;
  }

  return (
    <span className="flex items-center gap-2">
      {replies.length} {replies.length === 1 ? "reply" : "replies"}
      <span className="flex -space-x-1.5">
        {faces.map((reply) => (
          // The ring is what keeps overlapping faces apart from each other.
          <span key={reply.id} className="rounded-full ring-2 ring-surface">
            <CommentAvatar comment={reply} size="xs" />
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * The card's thread: top-level comments only.
 *
 * Replies live behind the summary line rather than indented under their
 * parent. A card can collect a lot of them, and nesting turned the column into
 * something you had to read around to find the next real comment.
 */
export function KanbanCommentList({
  comments,
  currentUserId,
  isProjectOwner,
  members,
  onDelete,
  onEdit,
  onOpenThread,
  onResolve,
}: {
  comments: KanbanComment[];
  currentUserId: string;
  /** Only an owner can take down a comment the AI or an agent left. */
  isProjectOwner: boolean;
  members: ProjectMember[];
  onDelete: (commentId: string) => Promise<void>;
  onEdit: (commentId: string, value: ComposerValue) => Promise<void>;
  /** Opens the thread under a comment — to read it, or to add to it. */
  onOpenThread: (commentId: string) => void;
  /** Settles an open question from its thread and folds it into the ticket. */
  onResolve: (commentId: string) => Promise<void>;
}) {
  if (comments.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-muted">No comments yet.</p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {toThreads(comments).map(({ comment, replies }) => (
        <KanbanCommentRow
          key={comment.id}
          comment={comment}
          currentUserId={currentUserId}
          isProjectOwner={isProjectOwner}
          members={members}
          onDelete={onDelete}
          onEdit={onEdit}
          onReply={onOpenThread}
          // Only where there is something to read: resolving reads the replies,
          // so a question nobody has answered has nothing to settle it with.
          onResolve={replies.length > 0 ? onResolve : undefined}
          footer={
            replies.length > 0 ? <RepliesSummary replies={replies} /> : null
          }
        />
      ))}
    </div>
  );
}
