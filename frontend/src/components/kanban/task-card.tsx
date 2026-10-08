"use client";

import { useEffect, useState } from "react";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { UserAvatarGroup, type UserLike } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";

/**
 * What the card says while the agent is writing it. Cycled rather than fixed
 * so a run that takes minutes still looks alive — a single line that never
 * changes starts to read as a card that is stuck.
 */
const DRAFTING_LINES = [
  "Reading the project…",
  "Working out what this needs…",
  "Writing the ticket…",
];

export function KanbanTaskCard({
  title,
  reference = null,
  openQuestionCount = 0,
  draftStatus = null,
  draftError = null,
  tags = [],
  assignees = [],
  isDragging = false,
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
  /**
   * `"drafting"` replaces the title with the run — the stored title is the raw
   * note at that point, and the note is what was typed to avoid writing the
   * card by hand. `"failed"` keeps the title and adds the reason underneath.
   */
  draftStatus?: "drafting" | "failed" | null;
  /** Why the draft stopped. Only read when `draftStatus` is `"failed"`. */
  draftError?: string | null;
  /** The card's tags, with their colours. Empty renders nothing. */
  tags?: { id: string; name: string; color: string }[];
  /** Everyone on the task. Empty renders nothing, same as the reference. */
  assignees?: UserLike[];
  isDragging?: boolean;
  onClick?: () => void;
}) {
  const isDrafting = draftStatus === "drafting";
  return (
    <div
      onClick={onClick}
      className={`group rounded-lg border bg-surface p-3 transition-shadow ${
        isDragging
          ? "rotate-1 border-accent shadow-lg"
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
      {/* The run stands in for the title rather than sitting beside it: while
          the agent is writing, the stored title is still the raw note, and
          reading that note back is the thing "Generate" was pressed to
          avoid. */}
      {isDrafting ? (
        <DraftingLine />
      ) : (
        <p className="text-sm font-medium leading-snug text-foreground">
          {title}
        </p>
      )}
      {draftStatus === "failed" && (
        <p className="mt-2 flex items-start gap-1.5 rounded-md bg-danger/10 px-2 py-1.5 text-[11px] leading-snug text-danger">
          <ExclamationTriangleIcon
            aria-hidden="true"
            className="mt-px size-3.5 shrink-0"
          />
          <span>
            {/* The card is still usable — the note is its title — so this
                reports what happened rather than offering a retry. */}
            {draftError || "The assistant could not write this one."}
          </span>
        </p>
      )}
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

/**
 * The shimmering line a card shows while its draft is being written.
 *
 * Its own component so the interval lives and dies with the drafting state:
 * mounted only while `draftStatus` is `drafting`, so there is no timer running
 * behind the hundreds of ordinary cards on a board.
 */
function DraftingLine() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(
      () => setIndex((current) => (current + 1) % DRAFTING_LINES.length),
      4000,
    );
    return () => clearInterval(id);
  }, []);

  return (
    <p
      // Polite rather than assertive: a card quietly filling itself in is not
      // something to interrupt a screen reader mid-sentence for.
      aria-live="polite"
      className="text-shimmer text-sm font-medium leading-snug"
    >
      {DRAFTING_LINES[index]}
    </p>
  );
}
