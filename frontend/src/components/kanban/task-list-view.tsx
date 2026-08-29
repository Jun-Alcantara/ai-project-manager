"use client";

import { useMemo, useState } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { Avatar, Button, Chip } from "@heroui/react";
import {
  Bars3BottomLeftIcon,
  ChatBubbleLeftIcon,
  ChevronDownIcon,
  NoSymbolIcon,
  PlusIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import type { KanbanBoardDetail, KanbanTask } from "@/lib/api";
import { epicChipClasses, EPIC_COLOR_CLASSES } from "@/lib/kanban-epics";
import {
  groupBoardTasks,
  NO_EPIC_GROUP_ID,
  type TaskGroup,
  type TaskGroupBy,
} from "@/lib/kanban-view";

// Widths shared by every row so the right-hand cells line up down the whole
// list, and drop out together as the viewport narrows.
const REFERENCE_CELL = "hidden w-24 shrink-0 truncate sm:block";
const EPIC_CELL = "hidden w-32 shrink-0 xl:block";
const DUE_CELL = "hidden w-16 shrink-0 text-right md:block";
const ASSIGNEE_CELL = "hidden w-40 shrink-0 items-center gap-2 lg:flex";

/** Today in the reader's timezone, as YYYY-MM-DD — comparable to `dueDate`. */
function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * "24 Aug" from YYYY-MM-DD. Built from the parts rather than the epoch so the
 * label can't slide a day in a timezone behind UTC.
 */
function formatDueDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function initials(person: { firstName: string; lastName: string }): string {
  return `${person.firstName.charAt(0)}${person.lastName.charAt(0)}`.toUpperCase();
}

function TaskRow({
  task,
  today,
  statusName,
  showEpic,
  isDragging,
  onOpen,
}: {
  task: KanbanTask;
  today: string;
  /**
   * The task's column, shown only when the rows are not already grouped by it —
   * a row grouped by epic would otherwise say nothing about where it stands.
   */
  statusName: string | null;
  /** Hidden when the group header already names the epic. */
  showEpic: boolean;
  isDragging: boolean;
  onOpen: () => void;
}) {
  const isOverdue = !!task.dueDate && task.dueDate < today;
  const blocker = task.blockedBy;

  return (
    <div
      onClick={onOpen}
      className={`flex cursor-pointer items-center gap-3 border-t border-border/60 px-3 py-2 transition-colors ${
        isDragging
          ? "rounded-lg border border-accent bg-surface shadow-lg"
          : "bg-surface hover:bg-surface-secondary/50"
      }`}
    >
      <span className={`${REFERENCE_CELL} font-mono text-[11px] text-muted`}>
        {task.reference}
      </span>

      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
        {task.title}
      </span>

      {statusName && (
        <span className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted sm:block">
          {statusName}
        </span>
      )}

      {showEpic && (
        <span className={EPIC_CELL}>
          {task.epic && (
            <span
              className={epicChipClasses(task.epic.color)}
              title={task.epic.name}
            >
              <span className="truncate">{task.epic.name}</span>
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
        {!!task.description && (
          <Bars3BottomLeftIcon aria-hidden="true" className="size-3.5" />
        )}
        {(task.subtaskCount ?? 0) > 0 && (
          <span className="flex items-center gap-1 text-[11px]">
            <Squares2X2Icon aria-hidden="true" className="size-3.5" />
            {task.subtaskCount}
          </span>
        )}
        {(task.commentCount ?? 0) > 0 && (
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
        {task.assignee ? (
          <>
            <Avatar size="sm" className="size-5 shrink-0 text-[10px]">
              <Avatar.Fallback>{initials(task.assignee)}</Avatar.Fallback>
            </Avatar>
            <span className="truncate text-xs text-muted">
              {task.assignee.firstName} {task.assignee.lastName}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted/60">Unassigned</span>
        )}
      </div>
    </div>
  );
}

function GroupBody({
  group,
  today,
  statusNames,
  showEpic,
  onOpenTask,
}: {
  group: TaskGroup;
  today: string;
  /** Column names by id, or null when the grouping already is the column. */
  statusNames: Map<string, string> | null;
  showEpic: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  const rows = group.tasks.map((task, index) =>
    group.droppableId ? (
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
              statusName={statusNames?.get(task.columnId) ?? null}
              showEpic={showEpic}
              isDragging={snapshot.isDragging}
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
        statusName={statusNames?.get(task.columnId) ?? null}
        showEpic={showEpic}
        isDragging={false}
        onOpen={() => onOpenTask(task.id)}
      />
    ),
  );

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
 * The board as a grouped list. Rendered inside the board's DragDropContext so
 * dragging works the same way it does between columns.
 */
export function KanbanTaskListView({
  board,
  groupBy,
  onOpenTask,
  onAddTask,
}: {
  board: KanbanBoardDetail;
  groupBy: TaskGroupBy;
  onOpenTask: (taskId: string) => void;
  /** Opens the new-task form for a group that maps onto a column. */
  onAddTask: (columnId: string) => void;
}) {
  const groups = useMemo(
    () => groupBoardTasks(board, groupBy),
    [board, groupBy],
  );
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    () => new Set(),
  );
  const today = todayIso();

  // Whatever the grouping already says is left off the rows: grouped by status
  // every row in a group shares a column, grouped by epic they share an epic.
  const statusNames = useMemo(
    () =>
      groupBy === "status"
        ? null
        : new Map(board.columns.map((column) => [column.id, column.name])),
    [board.columns, groupBy],
  );
  const showEpic = groupBy !== "epic";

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
                {group.color && (
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${
                      EPIC_COLOR_CLASSES[group.color].dot
                    }`}
                  />
                )}
                <span
                  className={`truncate text-sm font-semibold ${
                    group.id === NO_EPIC_GROUP_ID
                      ? "text-muted"
                      : "text-foreground"
                  }`}
                >
                  {group.name}
                </span>
                <Chip color="default" size="sm">
                  {group.tasks.length}
                </Chip>
              </button>
              {group.columnId && (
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
                statusNames={statusNames}
                showEpic={showEpic}
                onOpenTask={onOpenTask}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
