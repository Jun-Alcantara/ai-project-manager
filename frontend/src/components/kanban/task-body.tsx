"use client";

import { useCallback, useState } from "react";
import { BlockNoteEditor } from "@/components/kanban/blocknote-editor";

interface TaskBodyProps {
  /** Markdown fallback, used only when there is no stored block document. */
  initialMarkdown: string | null;
  /** The stored block document. Preferred over the markdown when present. */
  initialJson?: unknown[] | null;
  /** Same contract as the editor's: fired on every keystroke while editing. */
  onChange: (markdown: string, json: unknown[]) => void;
  /** Controlled by the caller, which owns the Edit/Done control in the tab row. */
  isEditing: boolean;
  /** Raised when the preview is clicked, so the caller can switch to editing. */
  onRequestEdit: () => void;
  /** Shown in place of the content when the body is empty and not being edited. */
  emptyLabel: string;
}

/**
 * A task body that reads as a document until you ask to edit it.
 *
 * The editor underneath is never unmounted when the mode flips — it holds the
 * unsaved edit, and remounting would rehydrate it from the stale server copy.
 */
export function TaskBody({
  initialMarkdown,
  initialJson,
  onChange,
  isEditing,
  onRequestEdit,
  emptyLabel,
}: TaskBodyProps) {
  // Tracked here rather than read off the props: after an edit the props are
  // the server's copy, which is a save behind what is on screen.
  const [isEmpty, setIsEmpty] = useState(
    !initialJson?.length && !initialMarkdown?.trim(),
  );

  const handleChange = useCallback(
    (markdown: string, json: unknown[]) => {
      setIsEmpty(!markdown.trim());
      onChange(markdown, json);
    },
    [onChange],
  );

  return (
    // The whole preview is the affordance — an Edit button alone makes people
    // hunt for it after clicking the text and getting nothing.
    <div
      className={
        isEditing
          ? undefined
          : "-mx-2 cursor-pointer rounded-lg px-2 transition-colors hover:bg-foreground/[0.04]"
      }
      onClick={isEditing ? undefined : onRequestEdit}
    >
      {/* Hidden rather than unmounted: the editor is the only copy of an
          unsaved edit, and a fresh one would hydrate from the server's. */}
      {isEmpty && !isEditing && (
        <p className="py-6 text-sm text-muted">{emptyLabel}</p>
      )}
      <div className={isEmpty && !isEditing ? "hidden" : undefined}>
        <BlockNoteEditor
          initialMarkdown={initialMarkdown}
          initialJson={initialJson}
          onChange={handleChange}
          editable={isEditing}
        />
      </div>
    </div>
  );
}
