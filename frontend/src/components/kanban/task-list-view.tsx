"use client";

import { useState, type ReactNode } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import { Button, Checkbox } from "@heroui/react";
import { UserAvatarGroup, fullName } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";
import {
  Bars3BottomLeftIcon,
  CalendarIcon,
  ChatBubbleLeftIcon,
  ChevronRightIcon,
  NoSymbolIcon,
  PlusIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import type { TaskRowTask } from "@/lib/api";
import { formatDueDate, todayIso, type TaskGroup } from "@/lib/kanban-view";

// Widths shared by the header row and every task row, so the cells line up
// down the whole list and drop out together as the viewport narrows.
const ASSIGNEE_CELL = "hidden w-44 shrink-0 items-center gap-2 lg:flex";
const DUE_CELL = "hidden w-28 shrink-0 items-center gap-1.5 md:flex";
const TAGS_CELL = "hidden w-40 shrink-0 items-center gap-1 xl:flex";
/** The trailing kebab's slot; kept even on rows without one, for alignment. */
const ACTIONS_CELL = "w-8 shrink-0";
/** The checkbox's slot at the row's start, present only while selecting. */
const SELECT_CELL = "flex w-5 shrink-0";

/** Which rows are ticked, and how to tick or untick one. */
export interface TaskListSelection {
  selectedIds: Set<string>;
  onToggle: (taskId: string) => void;
}

/**
 * The status mark at the start of a row: a dashed ring, as in ClickUp. Columns
 * carry no colour of their own, so it says "this is a task with a status"
 * rather than which one — the line above the title names it.
 */
function StatusRing() {
  return (
    <span
      aria-hidden="true"
      className="size-3.5 shrink-0 rounded-full border-[1.5px] border-dashed border-muted"
    />
  );
}

function TaskRow({
  task,
  today,
  isDragging,
  breadcrumb,
  actions,
  hasActions,
  showMeta = true,
  selection,
  onOpen,
}: {
  task: TaskRowTask;
  today: string;
  isDragging: boolean;
  /**
   * The small line above the title — where the task lives, e.g.
   * "Unity Console 2026 / In Progress". Omitted rows go straight to the title.
   */
  breadcrumb?: string;
  actions?: ReactNode;
  /** Whether the list has a kebab column at all, so the slot is reserved. */
  hasActions: boolean;
  /**
   * The description mark, subtask count and comment count beside the title.
   * Off on the project-wide list, which wants the title and nothing competing
   * with it. The blocker mark is not part of this — a blocked card says so
   * everywhere.
   */
  showMeta?: boolean;
  /** Present while the list is selecting: puts a checkbox at the row's start. */
  selection?: TaskListSelection;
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
      className={`flex cursor-pointer items-center gap-3 border-b border-border/60 px-3 py-2 transition-colors ${
        isDragging
          ? "rounded-lg border border-accent bg-surface shadow-lg"
          : "hover:bg-surface-secondary/40"
      }`}
    >
      {/* Its own click target: ticking a box adds to the selection, it does
          not open the card the way the rest of the row does. */}
      {selection && (
        <div
          className={SELECT_CELL}
          onClick={(event) => event.stopPropagation()}
        >
          <Checkbox
            aria-label={`Select ${task.reference ?? task.title}`}
            isSelected={selection.selectedIds.has(task.id)}
            onChange={() => selection.onToggle(task.id)}
          >
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
            </Checkbox.Content>
          </Checkbox>
        </div>
      )}

      <StatusRing />

      {/* Name: where it lives on a small line, then the title. */}
      <div className="flex min-w-0 flex-1 flex-col">
        {breadcrumb && (
          <span className="truncate text-[11px] text-muted">{breadcrumb}</span>
        )}
        <div className="flex min-w-0 items-center gap-2">
          {task.reference && (
            <span className="hidden shrink-0 font-mono text-[11px] text-muted sm:inline">
              {task.reference}
            </span>
          )}
          <span className="truncate text-sm font-semibold text-foreground">
            {task.title}
          </span>
          <span className="flex shrink-0 items-center gap-2 text-muted">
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
          </span>
        </div>
      </div>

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

      <div
        className={`${DUE_CELL} text-xs ${
          isOverdue ? "font-medium text-danger" : "text-muted"
        }`}
        title={task.dueDate ? `Due ${task.dueDate}` : "No due date"}
      >
        <CalendarIcon aria-hidden="true" className="size-4 shrink-0" />
        {task.dueDate ? formatDueDate(task.dueDate) : ""}
      </div>

      {/* Capped at two with a count for the rest: past that they crowd the
          cell, and the full list is in the `title`. */}
      <div className={TAGS_CELL}>
        {task.tags.length > 0 ? (
          <>
            {task.tags.slice(0, 2).map((tag) => (
              <TagChip
                key={tag.id}
                name={tag.name}
                color={tag.color}
                size="xs"
              />
            ))}
            {task.tags.length > 2 && (
              <span
                className="text-[10px] text-muted"
                title={task.tags.map((tag) => tag.name).join(", ")}
              >
                +{task.tags.length - 2}
              </span>
            )}
          </>
        ) : (
          <span className="text-xs text-muted/60">–</span>
        )}
      </div>

      {/* The row itself is the open-the-card button, so anything interactive
          inside it has to stop the click before it gets there — including a
          popover's own items, which bubble through the React tree even when
          the DOM puts them somewhere else. */}
      {hasActions && (
        <div
          className={ACTIONS_CELL}
          onClick={(event) => event.stopPropagation()}
        >
          {actions}
        </div>
      )}
    </div>
  );
}

/** The column titles over a group's rows, on the same widths as the cells. */
function HeaderRow({
  isSelecting,
  hasActions,
}: {
  isSelecting: boolean;
  hasActions: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-border px-3 py-1.5 text-[11px] font-medium text-muted">
      {isSelecting && <span className={SELECT_CELL} />}
      {/* Under the status ring, so "Name" starts where the titles do. */}
      <span className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">Name</span>
      <span className={ASSIGNEE_CELL}>Assignee</span>
      <span className={DUE_CELL}>Due date</span>
      <span className={TAGS_CELL}>Tags</span>
      {hasActions && <span className={ACTIONS_CELL} />}
    </div>
  );
}

function GroupBody({
  group,
  today,
  breadcrumbByTaskId,
  renderRowActions,
  showMeta,
  selection,
  onOpenTask,
}: {
  group: TaskGroup;
  today: string;
  breadcrumbByTaskId?: Map<string, string>;
  renderRowActions?: (task: TaskRowTask) => ReactNode;
  showMeta?: boolean;
  selection?: TaskListSelection;
  onOpenTask: (taskId: string) => void;
}) {
  const hasActions = !!renderRowActions;
  const rows = group.tasks.map((task, index) => {
    const row = (isDragging: boolean) => (
      <TaskRow
        task={task}
        today={today}
        isDragging={isDragging}
        breadcrumb={breadcrumbByTaskId?.get(task.id)}
        actions={renderRowActions?.(task)}
        hasActions={hasActions}
        showMeta={showMeta}
        selection={selection}
        onOpen={() => onOpenTask(task.id)}
      />
    );

    return group.droppableId ? (
      <Draggable key={task.id} draggableId={task.id} index={index}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.draggableProps}
            {...provided.dragHandleProps}
          >
            {row(snapshot.isDragging)}
          </div>
        )}
      </Draggable>
    ) : (
      <div key={task.id}>{row(false)}</div>
    );
  });

  const empty = (
    <p className="border-b border-border/60 px-3 py-3 text-xs text-muted">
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
 * Tasks as a grouped list, laid out after ClickUp's: flat groups with a
 * collapse arrow and a count, a header row naming the columns, two-line rows
 * (where the task lives, then its title), and an "Add Task" row at the foot.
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
  breadcrumbByTaskId,
  renderRowActions,
  showMeta = true,
  selection,
  onOpenTask,
  onAddTask,
}: {
  groups: TaskGroup[];
  /**
   * The small line above each title, keyed by task id — "Board / Status" on
   * the project-wide list, the status on a single board. Rows without an
   * entry show the title alone.
   */
  breadcrumbByTaskId?: Map<string, string>;
  /** Trailing per-row controls — the kebab on the cross-board list. */
  renderRowActions?: (task: TaskRowTask) => ReactNode;
  /**
   * Description mark, subtask count and comment count beside the title. On by
   * default, and the board's own list view leaves it that way; the
   * project-wide list turns it off. The blocker mark is kept either way.
   */
  showMeta?: boolean;
  /**
   * Ticked rows. When given, every row gets a leading checkbox; the caller
   * passes it only while something is selected, so the boxes appear once a
   * selection has been started from a row's menu.
   */
  selection?: TaskListSelection;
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
    <div className="flex flex-col gap-5 pb-4">
      {groups.map((group) => {
        const isCollapsed = collapsedGroupIds.has(group.id);
        const canAdd = !!group.columnId && !!onAddTask;
        const addTask = () => onAddTask?.(group.columnId as string);
        return (
          <section key={group.id}>
            <header className="flex items-center gap-2 py-1">
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.id)}
                className="flex min-w-0 items-center gap-2 text-left"
              >
                <ChevronRightIcon
                  aria-hidden="true"
                  className={`size-3.5 shrink-0 text-muted transition-transform ${
                    isCollapsed ? "" : "rotate-90"
                  }`}
                />
                <span className="truncate text-sm font-semibold text-foreground">
                  {group.name}
                </span>
                <span className="text-xs text-muted">{group.tasks.length}</span>
              </button>
              {canAdd && (
                <Button
                  variant="ghost"
                  size="sm"
                  isIconOnly
                  aria-label={`Add a task to ${group.name}`}
                  className="size-6 min-w-0 text-muted"
                  onPress={addTask}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                </Button>
              )}
            </header>

            {!isCollapsed && (
              <div className="mt-1">
                <HeaderRow
                  isSelecting={!!selection}
                  hasActions={!!renderRowActions}
                />
                <GroupBody
                  group={group}
                  today={today}
                  breadcrumbByTaskId={breadcrumbByTaskId}
                  renderRowActions={renderRowActions}
                  showMeta={showMeta}
                  selection={selection}
                  onOpenTask={onOpenTask}
                />
                {canAdd && (
                  <button
                    type="button"
                    onClick={addTask}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-muted transition-colors hover:bg-surface-secondary/40 hover:text-foreground"
                  >
                    <PlusIcon aria-hidden="true" className="size-3.5" />
                    Add Task
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
