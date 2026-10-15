"use client";

import { useState, type ReactNode } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { Button, Chip } from "@heroui/react";
import { UserAvatarGroup, fullName } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";
import {
  Bars3BottomLeftIcon,
  ChatBubbleLeftIcon,
  ChevronDownIcon,
  NoSymbolIcon,
  PlusIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import type { TaskRowTask } from "@/lib/api";
import { formatDueDate, todayIso, type TaskGroup } from "@/lib/kanban-view";

// Widths shared by every row so the right-hand cells line up down the whole
// list, and drop out together as the viewport narrows.
const BOARD_CELL = "hidden w-28 shrink-0 truncate md:block";
const REFERENCE_CELL = "hidden w-24 shrink-0 truncate sm:block";
const DUE_CELL = "hidden w-16 shrink-0 text-right md:block";
const ASSIGNEE_CELL = "hidden w-40 shrink-0 items-center gap-2 lg:flex";

function TaskRow({
  task,
  today,
  isDragging,
  boardName,
  actions,
  showMeta = true,
  onOpen,
}: {
  task: TaskRowTask;
  today: string;
  isDragging: boolean;
  /**
   * Which board the card lives on. Undefined on a single board, where every row
   * has the same answer; a card with no name resolved still gets the cell, so
   * the ones beside it stay lined up.
   */
  boardName?: string;
  actions?: ReactNode;
  /**
   * The tags, description mark, subtask count and comment count. Off on the
   * project-wide list, which already spends a cell on the board name and wants
   * the row to carry a title and nothing competing with it. The blocker mark is
   * not part of this — a blocked card says so everywhere.
   */
  showMeta?: boolean;
  onOpen: () => void;
}) {
  const isOverdue = !!task.dueDate && task.dueDate < today;
  const blocker = task.blockedBy;
  // The cross-board rows carry the flag instead of the body, which is the one
  // field they drop and the only thing this row ever asked of it.
  const hasDescription =
    "hasDescription" in task ? task.hasDescription : !!task.description;

  return (
    <div
      onClick={onOpen}
      className={`flex cursor-pointer items-center gap-3 border-t border-border/60 px-3 py-2 transition-colors ${
        isDragging
          ? "rounded-lg border border-accent bg-surface shadow-lg"
          : "bg-surface hover:bg-surface-secondary/50"
      }`}
    >
      {boardName !== undefined && (
        <span className={`${BOARD_CELL} text-[11px] text-muted`}>
          {boardName}
        </span>
      )}

      <span className={`${REFERENCE_CELL} font-mono text-[11px] text-muted`}>
        {task.reference}
      </span>

      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
        {task.title}
      </span>

      {/* A row is one line, so the chips sit beside the title rather than under
          it as they do on a card. Capped at two with a count for the rest: past
          that they crowd out the title, which is what the row is for. */}
      {showMeta && task.tags.length > 0 && (
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          {task.tags.slice(0, 2).map((tag) => (
            <TagChip key={tag.id} name={tag.name} color={tag.color} size="xs" />
          ))}
          {task.tags.length > 2 && (
            <span
              className="text-[10px] text-muted"
              title={task.tags.map((tag) => tag.name).join(", ")}
            >
              +{task.tags.length - 2}
            </span>
          )}
        </span>
      )}

      <div className="flex shrink-0 items-center gap-2 text-muted">
        {blocker && (
          <span
            className="flex items-center gap-1 text-danger"
            title={`Blocked by ${
              blocker.reference ? `${blocker.reference} · ` : ""
            }${blocker.title} (${blocker.columnName})`}
          >
            <NoSymbolIcon aria-hidden="true" className="size-3.5" />
          </span>
        )}
        {showMeta && hasDescription && (
          <Bars3BottomLeftIcon aria-hidden="true" className="size-3.5" />
        )}
        {showMeta && (task.subtaskCount ?? 0) > 0 && (
          <span className="flex items-center gap-1 text-[11px]">
            <Squares2X2Icon aria-hidden="true" className="size-3.5" />
            {task.subtaskCount}
          </span>
        )}
        {showMeta && (task.commentCount ?? 0) > 0 && (
          <span
            className="flex items-center gap-1 text-[11px]"
            title={`${task.commentCount} comment${
              task.commentCount === 1 ? "" : "s"
            }`}
          >
            <ChatBubbleLeftIcon aria-hidden="true" className="size-3.5" />
            {task.commentCount}
          </span>
        )}
      </div>

      <span
        className={`${DUE_CELL} text-xs ${
          isOverdue ? "font-medium text-danger" : "text-muted"
        }`}
        title={task.dueDate ? `Due ${task.dueDate}` : undefined}
      >
        {task.dueDate ? formatDueDate(task.dueDate) : ""}
      </span>

      <div className={ASSIGNEE_CELL}>
        {task.assignees.length > 0 ? (
          <>
            <UserAvatarGroup users={task.assignees} max={3} />
            {/* One person is named; several would not fit the cell, so the
                avatars carry it and their `title` lists everyone. */}
            <span className="truncate text-xs text-muted">
              {task.assignees.length === 1
                ? fullName(task.assignees[0])
                : `${task.assignees.length} assignees`}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted/60">Unassigned</span>
        )}
      </div>

      {/* The row itself is the open-the-card button, so anything interactive
          inside it has to stop the click before it gets there — including a
          popover's own items, which bubble through the React tree even when
          the DOM puts them somewhere else. */}
      {actions && (
        <div className="shrink-0" onClick={(event) => event.stopPropagation()}>
          {actions}
        </div>
      )}
    </div>
  );
}

function GroupBody({
  group,
  today,
  boardNameByTaskId,
  renderRowActions,
  showMeta,
  onOpenTask,
}: {
  group: TaskGroup;
  today: string;
  boardNameByTaskId?: Map<string, string>;
  renderRowActions?: (task: TaskRowTask) => ReactNode;
  showMeta?: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  const rows = group.tasks.map((task, index) => {
    const boardName = boardNameByTaskId
      ? (boardNameByTaskId.get(task.id) ?? "")
      : undefined;
    const actions = renderRowActions?.(task);

    return group.droppableId ? (
      <Draggable key={task.id} draggableId={task.id} index={index}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.draggableProps}
            {...provided.dragHandleProps}
          >
            <TaskRow
              task={task}
              today={today}
              isDragging={snapshot.isDragging}
              boardName={boardName}
              actions={actions}
              showMeta={showMeta}
              onOpen={() => onOpenTask(task.id)}
            />
          </div>
        )}
      </Draggable>
    ) : (
      <TaskRow
        key={task.id}
        task={task}
        today={today}
        isDragging={false}
        boardName={boardName}
        actions={actions}
        showMeta={showMeta}
        onOpen={() => onOpenTask(task.id)}
      />
    );
  });

  const empty = (
    <p className="border-t border-border/60 px-3 py-3 text-xs text-muted">
      No tasks
    </p>
  );

  // Groups that map onto a column are droppable, so a row can be dragged
  // between statuses exactly as a card is on the board — same droppable ids,
  // same handler. The empty placeholder stays inside the droppable so an empty
  // status is still a drop target.
  if (!group.droppableId) {
    return (
      <div>
        {rows}
        {group.tasks.length === 0 && empty}
      </div>
    );
  }

  return (
    <Droppable droppableId={group.droppableId} type="TASK">
      {(provided) => (
        <div ref={provided.innerRef} {...provided.droppableProps}>
          {rows}
          {provided.placeholder}
          {group.tasks.length === 0 && empty}
        </div>
      )}
    </Droppable>
  );
}

/**
 * Tasks as a grouped list.
 *
 * The grouping is done by the caller, which is what lets the same list render
 * one board and the whole project. A group that maps onto a column carries a
 * `droppableId` and its rows drag between statuses — that rendering has to sit
 * inside the board's DragDropContext. A group that doesn't (every cross-board
 * grouping) passes null and its rows are static, so the list needs no drag
 * context at all.
 */
export function KanbanTaskListView({
  groups,
  boardNameByTaskId,
  renderRowActions,
  showMeta = true,
  onOpenTask,
  onAddTask,
}: {
  groups: TaskGroup[];
  /**
   * Which board each card lives on, keyed by task id. Omitted on a single
   * board, where the answer is the same for every row; supplying it adds the
   * leading board cell.
   */
  boardNameByTaskId?: Map<string, string>;
  /** Trailing per-row controls — the kebab on the cross-board list. */
  renderRowActions?: (task: TaskRowTask) => ReactNode;
  /**
   * Tags, description mark, subtask count and comment count. On by default, and
   * the board's own list view leaves it that way; the project-wide list turns it
   * off so a row is a board, a reference and a title. The blocker mark is kept
   * either way.
   */
  showMeta?: boolean;
  onOpenTask: (taskId: string) => void;
  /**
   * Opens the new-task form for a group that maps onto a column. Omitted where
   * no group does, since there is then no column to add into.
   */
  onAddTask?: (columnId: string) => void;
}) {
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    () => new Set(),
  );
  const today = todayIso();

  const toggleGroup = (groupId: string) => {
    setCollapsedGroupIds((previous) => {
      const next = new Set(previous);
      if (!next.delete(groupId)) next.add(groupId);
      return next;
    });
  };

  if (groups.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
        This board has no columns yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-4">
      {groups.map((group) => {
        const isCollapsed = collapsedGroupIds.has(group.id);
        return (
          <section
            key={group.id}
            className="overflow-hidden rounded-xl border border-border bg-surface"
          >
            <header className="flex items-center gap-2 bg-surface-secondary/50 px-3 py-2">
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className={`size-3.5 shrink-0 text-muted transition-transform ${
                    isCollapsed ? "-rotate-90" : ""
                  }`}
                />
                <span className="truncate text-sm font-semibold text-foreground">
                  {group.name}
                </span>
                <Chip color="default" size="sm">
                  {group.tasks.length}
                </Chip>
              </button>
              {group.columnId && onAddTask && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0 gap-1.5 text-muted"
                  onPress={() => onAddTask(group.columnId as string)}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  Add task
                </Button>
              )}
            </header>

            {!isCollapsed && (
              <GroupBody
                group={group}
                today={today}
                boardNameByTaskId={boardNameByTaskId}
                renderRowActions={renderRowActions}
                showMeta={showMeta}
                onOpenTask={onOpenTask}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
