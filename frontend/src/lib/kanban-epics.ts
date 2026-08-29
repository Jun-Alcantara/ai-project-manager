import type { KanbanEpicColor } from "./api";

/**
 * The one place an epic's colour key becomes CSS.
 *
 * Every class is a literal string, because Tailwind builds its stylesheet by
 * reading the source: a class assembled at runtime — `bg-${color}-500` — would
 * simply not exist. That is the whole reason the palette is a closed set rather
 * than a free colour.
 *
 * The values behind these variables live in `globals.css`, next to the other
 * theme tokens, so light and dark follow the app's own toggle rather than the
 * operating system's preference.
 */
export const EPIC_COLOR_CLASSES: Record<
  KanbanEpicColor,
  { chip: string; dot: string }
> = {
  slate: {
    chip: "bg-[var(--epic-slate-bg)] text-[var(--epic-slate-fg)]",
    dot: "bg-[var(--epic-slate)]",
  },
  violet: {
    chip: "bg-[var(--epic-violet-bg)] text-[var(--epic-violet-fg)]",
    dot: "bg-[var(--epic-violet)]",
  },
  blue: {
    chip: "bg-[var(--epic-blue-bg)] text-[var(--epic-blue-fg)]",
    dot: "bg-[var(--epic-blue)]",
  },
  cyan: {
    chip: "bg-[var(--epic-cyan-bg)] text-[var(--epic-cyan-fg)]",
    dot: "bg-[var(--epic-cyan)]",
  },
  green: {
    chip: "bg-[var(--epic-green-bg)] text-[var(--epic-green-fg)]",
    dot: "bg-[var(--epic-green)]",
  },
  amber: {
    chip: "bg-[var(--epic-amber-bg)] text-[var(--epic-amber-fg)]",
    dot: "bg-[var(--epic-amber)]",
  },
  orange: {
    chip: "bg-[var(--epic-orange-bg)] text-[var(--epic-orange-fg)]",
    dot: "bg-[var(--epic-orange)]",
  },
  pink: {
    chip: "bg-[var(--epic-pink-bg)] text-[var(--epic-pink-fg)]",
    dot: "bg-[var(--epic-pink)]",
  },
};

/** Swatch order in the colour picker. Mirrors the backend's `EPIC_COLORS`. */
export const EPIC_COLORS = Object.keys(EPIC_COLOR_CLASSES) as KanbanEpicColor[];

/** What an epic gets when nobody picks — the same default the column carries. */
export const DEFAULT_EPIC_COLOR: KanbanEpicColor = "slate";

/** The chip drawn on a card, a list row, and beside a name in a picker. */
export function epicChipClasses(color: KanbanEpicColor): string {
  return `inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${EPIC_COLOR_CLASSES[color].chip}`;
}
