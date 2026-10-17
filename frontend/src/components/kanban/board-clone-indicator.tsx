"use client";

import { Chip, Spinner } from "@heroui/react";
import { ExclamationCircleIcon } from "@heroicons/react/24/outline";
import type { BoardCloneHandle } from "@/hooks/use-board-clone";

interface BoardCloneIndicatorProps {
  clone: BoardCloneHandle;
  /** Opens the repositories modal, where the detail and the controls are. */
  onOpen: () => void;
}

/**
 * A small chip beside the board title, shown only while the board's clone
 * runs or after it failed. Every other state shows nothing: a cloned board
 * is the normal case and needs no badge.
 */
export function BoardCloneIndicator({ clone, onOpen }: BoardCloneIndicatorProps) {
  const status = clone.state?.status;
  const isRunning = status === "running" || clone.isStarting;
  if (!isRunning && status !== "failed") return null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      aria-label={
        isRunning
          ? "Repositories are cloning. Open board repositories."
          : "The repository clone failed. Open board repositories."
      }
    >
      {isRunning ? (
        <Chip color="accent" size="sm" variant="soft" className="gap-1.5">
          <Spinner size="sm" className="size-3" />
          Cloning
        </Chip>
      ) : (
        <Chip color="danger" size="sm" variant="soft" className="gap-1">
          <ExclamationCircleIcon aria-hidden="true" className="size-3.5" />
          Clone failed
        </Chip>
      )}
    </button>
  );
}
