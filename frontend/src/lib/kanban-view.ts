import type { KanbanBoardDetail, KanbanTask } from "./api";

/**
 * Which rendering of a board is on screen. Lives in the URL (`?view=`) for the
 * same reason `taskId` does: the link someone shares should open what they were
 * looking at, and a reload should not throw it away.
 */
export type BoardView = "board" | "list";

export const DEFAULT_BOARD_VIEW: BoardView = "board";

export function parseBoardView(value: string | null): BoardView {
  return value === "list" ? "list" : DEFAULT_BOARD_VIEW;
}

/**
 * How the list view buckets tasks.
 *
 * `status` groups by the board's columns. A column *is* a status here — the
 * columns of a board are its workflow states — so the control says "Status"
 * while the field behind it is `columnId`. It isn't called "Board" because a
 * board is the thing that owns the columns (see `KanbanBoard`), and it isn't
 * called "Column" because a list has no columns to speak of.
 */
export type TaskGroupBy = "status";

export const DEFAULT_TASK_GROUP_BY: TaskGroupBy = "status";

export const TASK_GROUP_BY_OPTIONS: { id: TaskGroupBy; label: string }[] = [
  { id: "status", label: "Status" },
];

export function parseTaskGroupBy(value: string | null): TaskGroupBy {
  return TASK_GROUP_BY_OPTIONS.some((option) => option.id === value)
    ? (value as TaskGroupBy)
    : DEFAULT_TASK_GROUP_BY;
}

export interface TaskGroup {
  /** Unique within one grouping. */
  id: string;
  name: string;
  tasks: KanbanTask[];
  /**
   * The droppable these rows belong to, or null when the grouping does not line
   * up with columns. A drop writes `columnId` + `position`, so a row can only be
   * dragged while its group *is* a column; a grouping like assignee passes null
   * here and its rows render static.
   */
  droppableId: string | null;
  /**
   * Where a task created from this group's header lands, or null when the group
   * doesn't imply one column.
   */
  columnId: string | null;
}

/**
 * The one place a grouping is defined. Adding "by assignee" or "by due date"
 * means another case here plus another entry in TASK_GROUP_BY_OPTIONS — the
 * list view itself doesn't change.
 */
export function groupBoardTasks(
  board: KanbanBoardDetail,
  groupBy: TaskGroupBy,
): TaskGroup[] {
  switch (groupBy) {
    case "status":
      return board.columns.map((column) => ({
        id: column.id,
        name: column.name,
        tasks: column.tasks,
        droppableId: column.id,
        columnId: column.id,
      }));
  }
}
