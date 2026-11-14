"use client";

import { useEffect, useRef } from "react";
import { Button, Spinner } from "@heroui/react";
import { ArrowDownTrayIcon, StopIcon } from "@heroicons/react/24/outline";
import {
  CloneLogBody,
  CloneStatusBadge,
  CloneStatusIcon,
} from "@/components/clone-progress";
import type { BoardCloneHandle } from "@/hooks/use-board-clone";

interface BoardCloneSectionProps {
  clone: BoardCloneHandle;
  /** The project owner (or a Super Admin): may start and cancel. */
  canControl: boolean;
  /** Whether the board's saved list links any repositories. */
  hasRepositories: boolean;
  /** Unsaved edits: a clone uses the saved list, so it waits for the save. */
  isDirty: boolean;
}

function formatTime(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

/**
 * The board's own clone, inside the repositories modal: one row per
 * repository with its status, the live git output while it runs, and the
 * error when one failed. Owners get Clone / Re-clone and Cancel.
 */
export function BoardCloneSection({
  clone,
  canControl,
  hasRepositories,
  isDirty,
}: BoardCloneSectionProps) {
  const { state, loading, error, logs, isStarting } = clone;
  const status = state?.status ?? "none";
  const isRunning = status === "running";
  const repos = state?.repos ?? [];

  const logRefs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    for (const el of Object.values(logRefs.current)) {
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  const clonedCount = repos.filter((r) => r.status === "cloned").length;
  const finishedAt = formatTime(state?.endTime ?? null);

  const summary = isStarting
    ? "Starting a clone of the saved repositories..."
    : isRunning
      ? "Cloning repositories..."
      : status === "completed"
        ? `All repositories cloned${finishedAt ? ` · ${finishedAt}` : ""}.`
        : status === "failed"
          ? `Clone failed: ${clonedCount} of ${repos.length} repositories cloned.`
          : status === "cancelled"
            ? "The clone was cancelled."
            : hasRepositories
              ? "Not cloned yet."
              : "Link a repository to clone it.";

  const startLabel = status === "none" ? "Clone now" : "Re-clone";
  const startDisabled = !hasRepositories || isDirty || isStarting;

  const handleStart = () => {
    // The hook keeps the error for display; nothing else to do with it here.
    void clone.start().catch(() => {});
  };
  const handleCancel = () => {
    void clone.cancel().catch(() => {});
  };

  return (
    <section
      aria-label="Workspace clone"
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
            Workspace clone
          </p>
          <p className="mt-1 text-sm text-foreground" aria-live="polite">
            {loading && !state ? "Loading clone status..." : summary}
          </p>
          {canControl && isDirty && !isRunning && hasRepositories && (
            <p className="mt-0.5 text-xs text-muted">
              Save your changes first. Saving a new list starts a clone.
            </p>
          )}
        </div>
        {canControl && (
          <div className="flex shrink-0 gap-2">
            {isRunning ? (
              <Button
                variant="danger-soft"
                size="sm"
                className="gap-1.5"
                onPress={handleCancel}
              >
                <StopIcon aria-hidden="true" className="size-4" />
                Cancel
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                className="gap-1.5"
                isDisabled={startDisabled || (loading && !state)}
                onPress={handleStart}
              >
                <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
                {startLabel}
              </Button>
            )}
          </div>
        )}
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      {isStarting && repos.length === 0 && (
        <div className="flex items-center justify-center py-2">
          <Spinner size="sm" />
        </div>
      )}

      {repos.length > 0 && (
        <ul className="flex flex-col gap-2">
          {repos.map((repo) => {
            const lines = logs[repo.folder] ?? [];
            const showLog =
              (repo.status === "failed" &&
                (Boolean(repo.error) || lines.length > 0)) ||
              (isRunning && (lines.length > 0 || repo.status === "cloning"));
            return (
              <li
                key={repo.folder}
                className="overflow-hidden rounded-md border border-border"
              >
                <div className="flex items-center gap-2 bg-surface-secondary/50 px-3 py-2">
                  <CloneStatusIcon status={repo.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {repo.fullName}
                    </p>
                    <p className="truncate font-mono text-xs text-muted">
                      {repo.folder}/
                      {repo.branch ? ` · ${repo.branch}` : ""}
                    </p>
                  </div>
                  <CloneStatusBadge status={repo.status} />
                </div>
                {showLog && (
                  <div
                    ref={(el) => {
                      logRefs.current[repo.folder] = el;
                    }}
                    className="max-h-40 overflow-auto border-t border-border bg-surface-secondary/30 p-3"
                  >
                    <CloneLogBody
                      status={repo.status}
                      log={lines}
                      error={repo.error}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
