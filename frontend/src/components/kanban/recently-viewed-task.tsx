"use client";

/**
 * The way back to the card you just closed.
 *
 * Parked in a fixed corner rather than marked on the card itself: the mark was
 * one more thing to find among the cards, and this is in the same place every
 * time — including when the card is not on screen at all, because its column
 * scrolled, a filter hid it, or the list re-sorted under you.
 *
 * Shared by the board and the project-wide list so the two screens offer the
 * same affordance in the same place, rather than two shortcuts that do the
 * same thing and look like they might not.
 *
 * Renders nothing when there is nothing to go back to, so callers can hand it
 * their state without guarding first. Sits left of the chat button, which is
 * `right-6` and 14 units wide, and under its z-index so the chat panel covers
 * it rather than fighting it.
 */
export function RecentlyViewedTask({
  task,
  onOpen,
}: {
  /** The last card closed, or null while one is open or none has been. */
  task: { id: string; title: string } | null;
  onOpen: (taskId: string) => void;
}) {
  if (!task) return null;

  return (
    <button
      type="button"
      onClick={() => onOpen(task.id)}
      title={`Reopen ${task.title}`}
      className="fixed bottom-6 right-24 z-50 flex max-w-[16rem] flex-col items-start gap-0.5 rounded-xl border border-border bg-surface px-3 py-2 text-left shadow-lg transition-colors hover:border-accent/50 hover:bg-surface-secondary"
    >
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
        Recently viewed
      </span>
      <span className="w-full truncate text-xs font-medium text-foreground">
        {task.title}
      </span>
    </button>
  );
}
