"use client";

import { Bars3BottomLeftIcon } from "@heroicons/react/24/outline";

export function KanbanTaskCard({
  title,
  hasDescription = false,
  isDragging = false,
  onClick,
}: {
  title: string;
  hasDescription?: boolean;
  isDragging?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`group rounded-lg border bg-surface p-3 transition-shadow ${
        isDragging
          ? "rotate-1 border-accent shadow-lg"
          : "border-border shadow-sm hover:border-accent/40"
      } ${onClick ? "cursor-pointer" : ""}`}
    >
      <p className="text-sm font-medium leading-snug text-foreground">
        {title}
      </p>
      {hasDescription && (
        <Bars3BottomLeftIcon
          aria-hidden="true"
          className="mt-2 size-3.5 text-muted"
        />
      )}
    </div>
  );
}
