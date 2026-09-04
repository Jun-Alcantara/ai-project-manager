"use client";

import { Avatar } from "@heroui/react";

/** Just enough of a person to draw them. Any assignee shape satisfies it. */
export interface AssigneeLike {
  firstName: string;
  lastName: string;
}

/** First initial of each name. Uppercased, because a card is not the place for "jd". */
export function initials(person: AssigneeLike): string {
  return `${person.firstName.charAt(0)}${person.lastName.charAt(0)}`.toUpperCase();
}

export function fullName(person: AssigneeLike): string {
  return `${person.firstName} ${person.lastName}`;
}

/**
 * A row of assignee initials, overlapping, with a "+N" once there are more
 * than `max`.
 *
 * The cap is about width, not information: a card is ~250px and a task with
 * eight people on it would otherwise push the reference and counters off the
 * end. Everyone is still named in the `title`, so a hover answers "who?"
 * without opening the ticket — which is the whole point of putting them here.
 */
export function AssigneeAvatars({
  assignees,
  max = 3,
  className = "",
}: {
  assignees: AssigneeLike[];
  max?: number;
  className?: string;
}) {
  if (assignees.length === 0) return null;

  const shown = assignees.slice(0, max);
  const hidden = assignees.length - shown.length;

  return (
    // Spaced rather than stacked. The overlapping-avatar look needs room for
    // each circle's leading edge to stay visible, and at 20px with a 2px ring
    // there isn't any — the second initial simply covered the first.
    <div
      className={`flex items-center gap-1 ${className}`}
      title={assignees.map(fullName).join(", ")}
    >
      {shown.map((person, index) => (
        <Avatar
          key={`${person.firstName}-${person.lastName}-${index}`}
          size="sm"
          className="size-5 shrink-0 text-[10px]"
        >
          <Avatar.Fallback>{initials(person)}</Avatar.Fallback>
        </Avatar>
      ))}
      {hidden > 0 && (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-default text-[10px] text-muted">
          +{hidden}
        </span>
      )}
    </div>
  );
}
