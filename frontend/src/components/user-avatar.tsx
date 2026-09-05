"use client";

import { Avatar } from "@heroui/react";

/**
 * The one place a person's avatar is defined.
 *
 * Before this, six files each had their own `initials()` and their own circle
 * markup, which is why they had drifted to three different sizes and two
 * different fallback colours. Everything that draws a person now goes through
 * here — if the avatar needs to change, it changes once.
 */

/** Just enough of a person to draw them. Any user-ish shape satisfies it. */
export interface UserLike {
  firstName?: string | null;
  lastName?: string | null;
  /**
   * Hex background, drawn once at sign-up. Optional and nullable: not every
   * endpoint returns it yet, and a user row predating the column has none.
   * A missing colour falls back to the neutral circle rather than to some
   * other person's colour.
   */
  avatarColor?: string | null;
}

/** First initial of each name. Uppercased — a card is not the place for "jd". */
export function initials(person: UserLike | null | undefined): string {
  const first = person?.firstName?.charAt(0) ?? "";
  const last = person?.lastName?.charAt(0) ?? "";
  return (first + last).toUpperCase() || "?";
}

export function fullName(person: UserLike | null | undefined): string {
  return `${person?.firstName ?? ""} ${person?.lastName ?? ""}`.trim();
}

/**
 * Sizes are named rather than passed as classes so the set stays closed. Every
 * caller picking its own `size-*` is how the old avatars ended up inconsistent.
 *
 * The initials are deliberately small relative to the circle — two capitals at
 * the circle's natural font size read as a word rather than a monogram.
 */
const SIZES = {
  xs: "size-5 text-[6px]",
  sm: "size-6 text-[7px]",
  md: "size-8 text-[9px]",
} as const;

export type UserAvatarSize = keyof typeof SIZES;

/**
 * One person's initials on their own colour.
 *
 * `title` defaults to their name, so hovering any avatar anywhere answers
 * "who is this?" without the caller having to remember to wire it up.
 */
export function UserAvatar({
  user,
  size = "xs",
  className = "",
  title,
}: {
  user: UserLike | null | undefined;
  size?: UserAvatarSize;
  className?: string;
  /** Overrides the default name tooltip — pass "" to suppress it. */
  title?: string;
}) {
  const name = fullName(user);
  return (
    <Avatar
      size="sm"
      className={`${SIZES[size]} shrink-0 ${className}`}
      title={title ?? (name || undefined)}
    >
      {/* Inline style, not a class: the colour is a value from the database and
          Tailwind only ships classes it can see in the source. Every palette
          entry clears AA against white, so the text colour is fixed rather
          than computed per background. */}
      <Avatar.Fallback
        style={
          user?.avatarColor
            ? { backgroundColor: user.avatarColor, color: "#fff" }
            : undefined
        }
      >
        {initials(user)}
      </Avatar.Fallback>
    </Avatar>
  );
}

/**
 * A row of people, with a "+N" once there are more than `max`.
 *
 * The cap is about width, not information: a kanban card is ~250px and eight
 * people would push the reference off the end. Everyone is named in the row's
 * `title`, so a hover still answers "who?".
 */
export function UserAvatarGroup({
  users,
  max = 3,
  size = "xs",
  className = "",
}: {
  users: UserLike[];
  max?: number;
  size?: UserAvatarSize;
  className?: string;
}) {
  if (users.length === 0) return null;

  const shown = users.slice(0, max);
  const hidden = users.length - shown.length;

  return (
    // Stacked, which only works because each person has their own colour —
    // an earlier version overlapped identically-coloured circles and the
    // second initial simply read as covering the first. The ring is painted in
    // the surface colour, so it reads as a gap rather than a border.
    <div
      className={`flex items-center ${className}`}
      title={users.map(fullName).join(", ")}
    >
      {shown.map((person, index) => (
        <UserAvatar
          key={`${person.firstName}-${person.lastName}-${index}`}
          user={person}
          size={size}
          className={`ring-2 ring-surface ${index > 0 ? "-ml-1.5" : ""}`}
          // The group's own title covers the whole row; per-avatar tooltips
          // would fight it for the same pointer.
          title=""
        />
      ))}
      {hidden > 0 && (
        <span
          className={`${SIZES[size]} -ml-1.5 flex shrink-0 items-center justify-center rounded-full bg-default text-muted ring-2 ring-surface`}
        >
          +{hidden}
        </span>
      )}
    </div>
  );
}
