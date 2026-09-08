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

// Assignee filter ------------------------------------------------------
//
// Which people's cards are on screen. Lives in the URL (`?assignees=`) for the
// same reason `view` does: "the board, filtered to me and Ana" is a thing worth
// sending someone, and a reload should not throw it away.

/**
 * The "nobody is on this" option. A sentinel rather than an empty string so it
 * survives the round trip through the query string, and one that cannot collide
 * with a real selection, since user ids are UUIDs.
 */
export const UNASSIGNED_FILTER_KEY = "none";

/**
 * Reads `?assignees=` — user ids and the unassigned sentinel, comma separated.
 * Order carries no meaning and duplicates are dropped, so the same filter always
 * parses to the same list.
 */
export function parseAssigneeFilter(value: string | null): string[] {
  if (!value) return [];
  return [
    ...new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

/** The inverse. Null when nothing is filtered, so the param can be dropped. */
export function serializeAssigneeFilter(userIds: string[]): string | null {
  return userIds.length > 0 ? userIds.join(",") : null;
}

/**
 * Whether one card survives the filter. An empty filter passes everything —
 * "no one selected" means "everyone", not "nobody".
 */
export function taskMatchesAssigneeFilter(
  task: KanbanTask,
  userIds: string[],
): boolean {
  if (userIds.length === 0) return true;
  if (task.assignees.length === 0) {
    return userIds.includes(UNASSIGNED_FILTER_KEY);
  }
  // Any-of, not all-of: picking two people asks for both their workloads, which
  // is the question a standup asks. A card they share matches once.
  return task.assignees.some((assignee) => userIds.includes(assignee.id));
}

/**
 * The board with only the matching cards.
 *
 * Columns are kept even when they empty out. A column is a workflow state, and
 * dropping one because nothing in it is assigned to the filtered people would
 * also take away its drop target — so a filtered card could never be moved
 * into it.
 */
export function filterBoardByAssignees(
  board: KanbanBoardDetail,
  userIds: string[],
): KanbanBoardDetail {
  if (userIds.length === 0) return board;
  return {
    ...board,
    columns: board.columns.map((column) => ({
      ...column,
      tasks: column.tasks.filter((task) =>
        taskMatchesAssigneeFilter(task, userIds),
      ),
    })),
  };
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
