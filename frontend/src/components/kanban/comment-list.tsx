"use client";

import { Button } from "@heroui/react";
import { TrashIcon } from "@heroicons/react/24/outline";
import type { KanbanComment, KanbanTaskDocumentSummary } from "@/lib/api";
import { KanbanDocumentChip } from "./document-chip";

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const seconds = Math.floor((now - then) / 1000);

  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

function getInitials(comment: KanbanComment): string {
  if (!comment.user) return "AI";
  const first = comment.user.firstName?.[0] ?? "";
  const last = comment.user.lastName?.[0] ?? "";
  return (first + last).toUpperCase() || "?";
}

function Avatar({ initials, isAI }: { initials: string; isAI: boolean }) {
  return (
    <span
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
        isAI
          ? "bg-accent/20 text-accent"
          : "bg-foreground/10 text-foreground"
      }`}
    >
      {initials}
    </span>
  );
}

export function KanbanCommentList({
  projectId,
  comments,
  unlinkedDocuments = [],
  currentUserId,
  onDelete,
  onDeleteDocument,
}: {
  projectId: string;
  comments: KanbanComment[];
  /**
   * Documents whose announcing comment was deleted. Surfaced so a document can
   * never end up in the database with nothing in the UI able to reach it.
   */
  unlinkedDocuments?: KanbanTaskDocumentSummary[];
  currentUserId: string;
  onDelete: (commentId: string) => void;
  onDeleteDocument?: (documentId: string) => void;
}) {
  const unlinked =
    unlinkedDocuments.length > 0 ? (
      <div className="mb-3 rounded-lg border border-dashed border-border p-3">
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
          Unlinked context
        </p>
        <div className="flex flex-wrap gap-1.5">
          {unlinkedDocuments.map((document) => (
            <KanbanDocumentChip
              key={document.id}
              projectId={projectId}
              document={document}
              onDelete={onDeleteDocument}
            />
          ))}
        </div>
      </div>
    ) : null;

  if (comments.length === 0) {
    return (
      <>
        {unlinked}
        <p className="py-4 text-center text-xs text-muted">No comments yet.</p>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {unlinked}
      {comments.map((comment) => (
        <div key={comment.id} className="group flex gap-2.5 rounded-lg border border-border bg-surface p-3">
          <Avatar
            initials={getInitials(comment)}
            isAI={!comment.userId}
          />
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2">
              {comment.user ? (
                <span className="text-xs font-medium text-foreground">
                  {comment.user.firstName} {comment.user.lastName}
                </span>
              ) : (
                <span className="text-xs font-medium text-accent">AI Agent</span>
              )}
              <span className="text-[11px] text-muted">{timeAgo(comment.createdAt)}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
              {comment.content}
            </p>
            {comment.documents?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {comment.documents.map((document) => (
                  <KanbanDocumentChip
                    key={document.id}
                    projectId={projectId}
                    document={document}
                    onDelete={onDeleteDocument}
                  />
                ))}
              </div>
            )}
          </div>
          {comment.userId && comment.userId === currentUserId && (
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              aria-label="Delete comment"
              className="opacity-0 transition-opacity group-hover:opacity-100"
              onPress={() => onDelete(comment.id)}
            >
              <TrashIcon aria-hidden="true" className="size-3.5 text-muted hover:text-danger" />
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
