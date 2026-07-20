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
  return (
    <div
      className={`flex max-h-full w-72 shrink-0 flex-col rounded-xl border transition-colors ${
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
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-2">
        {children}
      </div>
      {footer && <div className="p-2 pt-0">{footer}</div>}
    </div>
  );
}
