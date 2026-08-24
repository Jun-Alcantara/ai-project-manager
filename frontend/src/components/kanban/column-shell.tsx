"use client";

import { Chip } from "@heroui/react";

export function KanbanColumnShell({
  name,
  count,
  actions,
  footer,
  isDraggingOver = false,
  dragHandleProps,
  children,
}: {
  name: string;
  count: number;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  isDraggingOver?: boolean;
  dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  // Deliberately not a scroll container. @hello-pangea/dnd auto-scrolls exactly
  // one element per drag — the closest scrollable to the droppable being dragged
  // over — so an `overflow-y-auto` here claims that slot and the board can never
  // scroll sideways to reveal off-screen columns. (It claimed it without ever
  // scrolling: nothing above gives the column a height, so `max-h-full` resolved
  // against an auto-height ancestor and the body always fit its content. The
  // page scrolls vertically, on the dashboard's `main`, exactly as before.)
  return (
    <div
      className={`flex w-72 shrink-0 flex-col rounded-xl border transition-colors ${
        isDraggingOver
          ? "border-accent/60 bg-accent/5"
          : "border-border bg-surface-secondary/50"
      }`}
    >
      <div
        {...dragHandleProps}
        className="flex items-center gap-2 px-3 pb-1 pt-3"
      >
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          {name}
        </p>
        <Chip color="default" size="sm">
          {count}
        </Chip>
        {actions}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-2">{children}</div>
      {footer && <div className="p-2 pt-0">{footer}</div>}
    </div>
  );
}
