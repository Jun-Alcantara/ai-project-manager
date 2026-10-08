"use client";

import { chipStyle } from "@/lib/tag-color";

/**
 * A tag as it reads everywhere it is shown: on a card, in the attribute row,
 * in the Manage Tags list. One component so a tag cannot look like two
 * different things depending on where you met it.
 */
export function TagChip({
  name,
  color,
  size = "sm",
}: {
  name: string;
  color: string;
  /** `xs` is the card chip, `sm` everywhere a tag is being chosen or edited. */
  size?: "xs" | "sm";
}) {
  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full font-medium leading-none ${
        size === "xs"
          ? "px-1.5 py-[3px] text-[10px]"
          : "px-2 py-[3px] text-[11px]"
      }`}
      style={chipStyle(color)}
    >
      <span className="truncate">{name}</span>
    </span>
  );
}
