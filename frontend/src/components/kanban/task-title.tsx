"use client";

import { useRef, useState } from "react";

/** Matches @MaxLength(200) on UpdateTaskDto in backend/src/kanban/dto/kanban.dto.ts. */
const MAX_TITLE_LENGTH = 200;

interface EditableTaskTitleProps {
  title: string;
  /** Resolves true when the rename was saved, false when it failed. */
  onRename: (title: string) => Promise<boolean>;
  isDisabled?: boolean;
}

/**
 * The task title in the modal breadcrumb, renamed in place on click.
 *
 * A failure has to be reported here rather than left to the page: the board's
 * error Alert renders behind a 90vh modal, so nobody editing a title would ever
 * see it — the same reason the embed button keeps its own error inside the
 * header.
 */
export function EditableTaskTitle({
  title,
  onRename,
  isDisabled,
}: EditableTaskTitleProps) {
  /** null means "not editing" — an empty string is a legitimate draft. */
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Escape blurs the input on its way out, and blur commits, so the cancel
  // would immediately be undone by a save without this.
  const isCancelling = useRef(false);
  // Disabling a focused input blurs it, which re-enters commit. State is too
  // late to guard with — the closure still sees the old value.
  const isBusy = useRef(false);

  const startEditing = () => {
    if (isDisabled) return;
    isCancelling.current = false;
    setError(null);
    setDraft(title);
  };

  const cancel = () => {
    isCancelling.current = true;
    setError(null);
    setDraft(null);
  };

  const commit = async () => {
    if (draft === null || isBusy.current) return;

    const next = draft.trim();
    // An emptied field reads as "changed my mind", not as a request to save a
    // blank title — the server rejects those anyway (@MinLength(1)).
    if (!next || next === title) {
      setDraft(null);
      return;
    }

    isBusy.current = true;
    setIsSaving(true);
    try {
      if (await onRename(next)) {
        setDraft(null);
        setError(null);
      } else {
        // Stay in edit mode so the typing isn't lost.
        setError("Couldn't rename — try again.");
      }
    } finally {
      isBusy.current = false;
      setIsSaving(false);
    }
  };

  if (draft === null) {
    return (
      <span
        role="button"
        tabIndex={isDisabled ? -1 : 0}
        title={isDisabled ? undefined : "Click to rename"}
        onClick={startEditing}
        // Click is a mouse-only affordance; F2 and Enter are what a keyboard
        // user expects for rename-in-place.
        onKeyDown={(event) => {
          if (event.key === "F2" || event.key === "Enter") {
            event.preventDefault();
            startEditing();
          }
        }}
        className={`truncate rounded text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          isDisabled ? "" : "cursor-text hover:bg-default"
        }`}
      >
        {title}
      </span>
    );
  }

  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {/*
       * Auto-sizing field. The grid puts the input and a hidden copy of its
       * text in the same cell, so the cell — and therefore the input — is
       * exactly as wide as the text, and grows as you type. `max-w-full` caps
       * it at the row width; past that the input scrolls internally.
       *
       * The copy has to match the input's metrics exactly: same padding, same
       * 1px border, same type. Tailwind's preflight sets `font: inherit` on
       * form controls, which is what makes the two agree.
       */}
      <span className="grid min-w-0 max-w-full">
        <span
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 whitespace-pre rounded-md border border-transparent px-2 py-1 text-xs"
        >
          {draft || " "}
        </span>
        <input
          autoFocus
          value={draft}
          maxLength={MAX_TITLE_LENGTH}
          disabled={isSaving}
          aria-label="Task title"
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (!isCancelling.current) void commit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
          }}
          className="col-start-1 row-start-1 w-full min-w-0 rounded-md border border-border bg-transparent px-2 py-1 text-xs text-foreground outline-none focus:border-accent disabled:opacity-60"
        />
      </span>
      {error && (
        <span className="shrink-0 text-[10px] text-danger">{error}</span>
      )}
    </span>
  );
}
