"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@heroui/react";
import { BellIcon } from "@heroicons/react/24/outline";
import { api, type AppNotification } from "@/lib/api";
import { useEventStream } from "@/hooks/use-event-stream";

type UserEvent = {
  type: "notification.created";
  notification: AppNotification;
};

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

/**
 * Where a notice points. The board page opens a card from `?taskId=`, and
 * `?commentId=` on top of it opens the thread that comment sits in — so a
 * reply to something you wrote lands on the conversation, not on the card with
 * the answer hidden behind a summary line.
 */
function hrefFor(notification: AppNotification): string {
  const base = `/projects/${notification.projectId}/kanban/${notification.boardId}?taskId=${notification.taskId}`;
  return notification.commentId
    ? `${base}&commentId=${notification.commentId}`
    : base;
}

/**
 * What the actor did, to follow their name: "Jun Alcantara moved your card".
 *
 * The fallback matters — the backend can file a kind this build has never heard
 * of, and a notice that reads a little flatly beats a row with a hole in it.
 */
function headlineFor(notification: AppNotification): string {
  switch (notification.type) {
    case "task_assigned":
      return "assigned you a card";
    case "task_status_changed":
      return "moved your card";
    case "comment_mention":
      return "mentioned you";
    case "comment_reply":
      return "replied to your comment";
    default:
      return "updated a card";
  }
}

/**
 * Raises a desktop notification, but only for someone who has already allowed
 * them. Permission is never requested from here — a prompt that appears
 * because a teammate typed your name is exactly the kind a browser teaches
 * people to dismiss. The button in the panel asks instead.
 */
function raiseBrowserNotification(notification: AppNotification) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (window.Notification.permission !== "granted") return;

  const label = notification.taskReference
    ? `${notification.taskReference} · ${notification.taskTitle}`
    : notification.taskTitle;

  try {
    const shown = new window.Notification(
      `${notification.actorName} ${headlineFor(notification)}`,
      {
        body: `${label}\n${notification.excerpt}`,
        // Replaces rather than stacks when several of the same kind land on one
        // card. Keyed by kind as well, so being given a card and then watching
        // it move are two notices rather than one overwriting the other.
        tag: `${notification.type}-${notification.taskId}`,
      },
    );
    shown.onclick = () => {
      window.focus();
      window.location.href = hrefFor(notification);
    };
  } catch {
    // Some browsers refuse to construct one outside a service worker. The
    // in-app notice is the one that has to work; this is the extra.
  }
}

/**
 * The inbox in the sidebar: an unread count, a panel of recent notices, and a
 * one-click route to the card each one is about.
 */
export function NotificationBell() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [canAskPermission, setCanAskPermission] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, count] = await Promise.all([
        api.notifications.list(),
        api.notifications.unreadCount(),
      ]);
      setNotifications(list);
      setUnread(count.count);
    } catch {
      // A sidebar that can't reach the inbox should stay quiet, not break the
      // page it is pinned to.
    }
  }, []);

  /**
   * Read when the panel opens rather than once on mount: permission can be
   * granted or revoked in browser settings while the tab is sitting here, and
   * this is the only moment the answer is on screen.
   */
  const togglePanel = () => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setCanAskPermission(window.Notification.permission === "default");
    }
    setIsOpen((current) => !current);
  };

  useEventStream<UserEvent>(
    "/api/notifications/stream",
    (event) => {
      if (event.type !== "notification.created") return;
      setNotifications((current) => [
        event.notification,
        ...current.filter((n) => n.id !== event.notification.id),
      ]);
      setUnread((current) => current + 1);
      raiseBrowserNotification(event.notification);
    },
    // Both the first load and the catch-up after a drop: what the inbox shows
    // is exactly what this stream keeps current, so the moment it goes live is
    // the moment to fetch.
    refresh,
  );

  // Click-away, so the panel behaves like the menu it looks like.
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [isOpen]);

  const open = async (notification: AppNotification) => {
    setIsOpen(false);
    if (!notification.readAt) {
      setUnread((current) => Math.max(0, current - 1));
      setNotifications((current) =>
        current.map((n) =>
          n.id === notification.id
            ? { ...n, readAt: new Date().toISOString() }
            : n,
        ),
      );
      void api.notifications.markRead(notification.id).catch(() => {});
    }
    router.push(hrefFor(notification));
  };

  const markAllRead = async () => {
    setUnread(0);
    setNotifications((current) =>
      current.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
    );
    await api.notifications.markAllRead().catch(() => {});
  };

  const askPermission = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    await window.Notification.requestPermission();
    setCanAskPermission(window.Notification.permission === "default");
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label={
          unread > 0 ? `Notifications, ${unread} unread` : "Notifications"
        }
        onClick={togglePanel}
        className="sidebar-row relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
      >
        <BellIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="sidebar-label">Notifications</span>
        {unread > 0 && (
          <span className="sidebar-badge ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute bottom-full left-0 z-30 mb-1 max-h-96 w-80 overflow-hidden rounded-lg border border-border bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-xs font-medium text-foreground">
              Notifications
            </span>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-[11px] text-muted transition-colors hover:text-foreground"
              >
                Mark all read
              </button>
            )}
          </div>

          {canAskPermission && (
            <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-secondary px-3 py-2">
              <p className="text-[11px] text-muted">
                Get a desktop notification when someone mentions you or changes
                one of your cards.
              </p>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => void askPermission()}
                className="!h-6 shrink-0 text-[11px] text-primary"
              >
                Allow
              </Button>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted">
                Nothing yet.
              </p>
            ) : (
              notifications.map((notification) => (
                <button
                  key={notification.id}
                  type="button"
                  onClick={() => void open(notification)}
                  className={`block w-full border-b border-border px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-foreground/[0.06] ${
                    notification.readAt ? "" : "bg-accent/[0.06]"
                  }`}
                >
                  <p className="text-xs text-foreground">
                    <span className="font-medium">
                      {notification.actorName}
                    </span>{" "}
                    {headlineFor(notification)}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-medium text-muted">
                    {notification.taskReference
                      ? `${notification.taskReference} · `
                      : ""}
                    {notification.taskTitle}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-muted">
                    {notification.excerpt}
                  </p>
                  <p className="mt-1 text-[10px] text-muted">
                    {timeAgo(notification.createdAt)}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
