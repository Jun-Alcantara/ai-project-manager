"use client";

import { Button } from "@heroui/react";
import { TrashIcon } from "@heroicons/react/24/outline";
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
