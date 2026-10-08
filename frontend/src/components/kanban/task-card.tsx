"use client";

import {
  Bars3BottomLeftIcon,
  ChatBubbleLeftIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import { UserAvatarGroup, type UserLike } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";

export function KanbanTaskCard({
  title,
  reference = null,
  hasDescription = false,
  subtaskCount = 0,
  commentCount = 0,
  tags = [],
  assignees = [],
  isDragging = false,
  isRecentlyClosed = false,
  onClick,
}: {
  title: string;
  /** Human-readable task id (APRAS-001); null on tasks predating references. */
  reference?: string | null;
  hasDescription?: boolean;
  subtaskCount?: number;
  /** Shown only when there is a conversation — zero renders nothing. */
  commentCount?: number;
  /** The card's tags, with their colours. Empty renders nothing. */
  tags?: { id: string; name: string; color: string }[];
  /** Everyone on the task. Empty renders nothing, same as the counters. */
  assignees?: UserLike[];
  isDragging?: boolean;
  /**
   * The card the reader just closed. Marked so it can be found again in a
   * column that scrolled, or among cards that all look alike. Only ever one
   * on the board at a time — opening another card moves the mark.
   */
  isRecentlyClosed?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`group rounded-lg border bg-surface p-3 transition-shadow ${
        isDragging
          ? "rotate-1 border-accent shadow-lg"
          : isRecentlyClosed
            ? "border-accent/70 shadow-sm ring-2 ring-accent/30"
            : "border-border shadow-sm hover:border-accent/40"
      } ${onClick ? "cursor-pointer" : ""}`}
    >
      {/* Above the title: the tags say what kind of card this is, and a column
          is scanned for that before any one title is read. */}
      {tags.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1">
          {tags.map((tag) => (
            <TagChip key={tag.id} name={tag.name} color={tag.color} size="xs" />
          ))}
        </div>
      )}
      <p className="text-sm font-medium leading-snug text-foreground">
        {title}
      </p>
      {(reference ||
        hasDescription ||
        subtaskCount > 0 ||
        commentCount > 0 ||
        assignees.length > 0) && (
        <div className="mt-2 flex items-center gap-2 text-muted">
          {reference && (
            <span className="font-mono text-[10px] tracking-tight">
              {reference}
            </span>
          )}
          {hasDescription && (
            <Bars3BottomLeftIcon aria-hidden="true" className="size-3.5" />
          )}
          {subtaskCount > 0 && (
            <span className="flex items-center gap-1 text-[11px]">
              <Squares2X2Icon aria-hidden="true" className="size-3.5" />
              {subtaskCount}
            </span>
          )}
          {commentCount > 0 && (
            <span
              className="flex items-center gap-1 text-[11px]"
              title={`${commentCount} comment${commentCount === 1 ? "" : "s"}`}
            >
              <ChatBubbleLeftIcon aria-hidden="true" className="size-3.5" />
              {commentCount}
            </span>
          )}
          {/* Pushed to the trailing edge: the counters read left-to-right as
              facts about the ticket, the people are a separate thing. */}
          <UserAvatarGroup users={assignees} className="ml-auto" />
        </div>
      )}
    </div>
  );
}
