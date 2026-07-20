"use client";

import { Button } from "@heroui/react";
import { TrashIcon } from "@heroicons/react/24/outline";
import { MarkdownContent } from "@/components/markdown-content";
import type { KanbanComment } from "@/lib/api";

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

export function KanbanCommentList({
  comments,
  currentUserId,
  onDelete,
}: {
  comments: KanbanComment[];
  currentUserId: string;
  onDelete: (commentId: string) => void;
}) {
  if (comments.length === 0) {
    return <p className="py-4 text-center text-xs text-muted">No comments yet.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {comments.map((comment) => (
        <div key={comment.id} className="group rounded-lg border border-border bg-surface p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              {comment.user ? (
                <span className="text-xs font-medium text-foreground">
                  {comment.user.firstName} {comment.user.lastName}
                </span>
              ) : (
                <span className="text-xs font-medium text-accent">AI Agent</span>
              )}
              <span className="text-xs text-muted">{timeAgo(comment.createdAt)}</span>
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
          <MarkdownContent content={comment.content} />
        </div>
      ))}
    </div>
  );
}
