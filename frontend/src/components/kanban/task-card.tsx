"use client";

import { UserAvatarGroup, type UserLike } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";

export function KanbanTaskCard({
  title,
  reference = null,
  openQuestionCount = 0,
  tags = [],
  assignees = [],
  isDragging = false,
  isRecentlyClosed = false,
  onClick,
}: {
  title: string;
  /** Human-readable task id (APRAS-001); null on tasks predating references. */
  reference?: string | null;
  /**
   * Questions on the ticket nobody has settled yet. Zero renders nothing —
   * the marker is there to say the ticket is waiting on an answer, so a card
   * with none should look no different from a card that never had any.
   */
  openQuestionCount?: number;
  /** The card's tags, with their colours. Empty renders nothing. */
  tags?: { id: string; name: string; color: string }[];
  /** Everyone on the task. Empty renders nothing, same as the reference. */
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
      {(reference || openQuestionCount > 0 || assignees.length > 0) && (
        <div className="mt-2 flex items-center gap-2 text-muted">
          {reference && (
            <span className="font-mono text-[10px] tracking-tight">
              {reference}
            </span>
          )}
          {/* The one thing on the card that is a call to act rather than a
              fact about the ticket, so it is the one thing that carries
              colour down here — warning, because the ticket is waiting on
              somebody rather than failing. */}
          {openQuestionCount > 0 && (
            <span
              className="rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
              title={
                openQuestionCount === 1
                  ? "1 question is waiting for an answer"
                  : `${openQuestionCount} questions are waiting for answers`
              }
            >
              {openQuestionCount === 1
                ? "Open question"
                : `${openQuestionCount} open questions`}
            </span>
          )}
          {/* Pushed to the trailing edge: the reference identifies the ticket,
              the people are a separate thing. */}
          <UserAvatarGroup users={assignees} className="ml-auto" />
        </div>
      )}
    </div>
  );
}
