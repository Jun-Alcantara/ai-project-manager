"use client";

import {
  Bars3BottomLeftIcon,
  ChatBubbleLeftIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import type { KanbanTask } from "@/lib/api";
import { epicChipClasses } from "@/lib/kanban-epics";

export function KanbanTaskCard({
  title,
  epic = null,
  reference = null,
  hasDescription = false,
  subtaskCount = 0,
  commentCount = 0,
  isDragging = false,
  onClick,
}: {
  title: string;
  /** The epic this card belongs to, or null when it belongs to none. */
  epic?: KanbanTask["epic"];
  /** Human-readable task id (APRAS-001); null on tasks predating references. */
  reference?: string | null;
  hasDescription?: boolean;
  subtaskCount?: number;
  /** Shown only when there is a conversation — zero renders nothing. */
  commentCount?: number;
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
      {epic && (
        <span
          className={`mb-1.5 ${epicChipClasses(epic.color)}`}
          title={epic.name}
        >
          <span className="truncate">{epic.name}</span>
        </span>
      )}
      <p className="text-sm font-medium leading-snug text-foreground">
        {title}
      </p>
      {(reference ||
        hasDescription ||
        subtaskCount > 0 ||
        commentCount > 0) && (
        <div className="mt-2 flex items-center gap-2 text-muted">
          {reference && (
            <span className="font-mono text-[10px] tracking-tight">
              {reference}
            </span>
          )}
          {hasDescription && (
            <Bars3BottomLeftIcon aria-hidden="true" className="size-3.5" />
          )}
          {subtaskCount > 0 && (
            <span className="flex items-center gap-1 text-[11px]">
              <Squares2X2Icon aria-hidden="true" className="size-3.5" />
              {subtaskCount}
            </span>
          )}
          {commentCount > 0 && (
            <span
              className="flex items-center gap-1 text-[11px]"
              title={`${commentCount} comment${commentCount === 1 ? "" : "s"}`}
            >
              <ChatBubbleLeftIcon aria-hidden="true" className="size-3.5" />
              {commentCount}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
