"use client";

import { DocumentTextIcon, TrashIcon } from "@heroicons/react/24/outline";
import type { KanbanTaskDocumentSummary } from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * A context document, shown the way a file attachment would be: quiet, one
 * line, and only coloured on hover. A real anchor rather than a scripted
 * window.open, so cmd-click and copy-link behave.
 */
export function KanbanDocumentChip({
  projectId,
  document,
  onDelete,
}: {
  projectId: string;
  document: KanbanTaskDocumentSummary;
  onDelete?: (documentId: string) => void;
}) {
  return (
    <span className="group/chip inline-flex items-center">
      <a
        href={`/projects/${projectId}/documents/${document.id}`}
        target="_blank"
        rel="noopener noreferrer"
        title={`${document.title} — opens in a new tab`}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-default/50 px-2 py-1 text-[11px] text-muted transition-colors hover:border-accent/40 hover:text-foreground"
      >
        <DocumentTextIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{document.title}</span>
        <span className="shrink-0 opacity-60">
          {formatBytes(document.byteSize)}
        </span>
      </a>
      {onDelete && (
        <button
          type="button"
          aria-label={`Delete ${document.title}`}
          onClick={() => onDelete(document.id)}
          className="ml-0.5 rounded p-1 opacity-0 transition-opacity hover:bg-default group-hover/chip:opacity-100"
        >
          <TrashIcon
            aria-hidden="true"
            className="size-3 text-muted hover:text-danger"
          />
        </button>
      )}
    </span>
  );
}
