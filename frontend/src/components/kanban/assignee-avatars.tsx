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
    <div
      className={`flex items-center ${className}`}
      title={assignees.map(fullName).join(", ")}
    >
      {shown.map((person, index) => (
        <Avatar
          key={`${person.firstName}-${person.lastName}-${index}`}
          size="sm"
          // The ring is what keeps two overlapping circles readable as two.
          // It is painted in the card's own background so it reads as a gap
          // rather than a border.
          className={`size-5 shrink-0 text-[10px] ring-2 ring-surface ${
            index > 0 ? "-ml-1.5" : ""
          }`}
        >
          <Avatar.Fallback>{initials(person)}</Avatar.Fallback>
        </Avatar>
      ))}
      {hidden > 0 && (
        <span className="-ml-1.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-default text-[10px] text-muted ring-2 ring-surface">
          +{hidden}
        </span>
      )}
    </div>
  );
}
