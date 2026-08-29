import type { KanbanBoardDetail, KanbanEpicColor, KanbanTask } from "./api";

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
 *
 * `epic` groups by the larger body of work a task belongs to. Epics are
 * project-wide, so the groups here are only the epics with a task on *this*
 * board — the frame is still one board, and an epic living entirely on another
 * one would be an empty heading. The whole set is on the project's kanban page.
 */
export type TaskGroupBy = "status" | "epic";

export const DEFAULT_TASK_GROUP_BY: TaskGroupBy = "status";

export const TASK_GROUP_BY_OPTIONS: { id: TaskGroupBy; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "epic", label: "Epic" },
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
  /** The epic's colour, when the grouping is by epic. Null otherwise. */
  color?: KanbanEpicColor | null;
}

/** The group every task with no epic falls into. Always rendered last. */
export const NO_EPIC_GROUP_ID = "__no_epic__";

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
    case "epic":
      return groupByEpic(board);
  }
}

/**
 * Every task carries its own resolved epic, so the board is all this needs —
 * no project-wide epic list has to be threaded through. That stops being true
 * the day empty epic groups are wanted, which is the moment to pass one in.
 *
 * Ordered by name rather than by anything stored: an epic has no position, and
 * alphabetical is stable — creating one does not reshuffle the list. "No epic"
 * sits last because it is the residue, not a category; first, it would push the
 * real epics below the fold on a board where little has been filed yet.
 */
function groupByEpic(board: KanbanBoardDetail): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const unfiled: KanbanTask[] = [];

  for (const column of board.columns) {
    for (const task of column.tasks) {
      if (!task.epic) {
        unfiled.push(task);
        continue;
      }
      const group = groups.get(task.epic.id);
      if (group) {
        group.tasks.push(task);
        continue;
      }
      groups.set(task.epic.id, {
        id: task.epic.id,
        name: task.epic.name,
        tasks: [task],
        // A drop writes columnId and position, and an epic group implies
        // neither — so these rows render static rather than draggable.
        droppableId: null,
        columnId: null,
        color: task.epic.color,
      });
    }
  }

  const ordered = [...groups.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  if (unfiled.length > 0) {
    ordered.push({
      id: NO_EPIC_GROUP_ID,
      name: "No epic",
      tasks: unfiled,
      droppableId: null,
      columnId: null,
      color: null,
    });
  }
  return ordered;
}
