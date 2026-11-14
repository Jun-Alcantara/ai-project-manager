import type { KanbanBoardDetail, KanbanTask, TaskRowTask } from "./api";

/** Today in the reader's timezone, as YYYY-MM-DD — comparable to `dueDate`. */
export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * "24 Aug" from YYYY-MM-DD. Built from the parts rather than the epoch so the
 * label can't slide a day in a timezone behind UTC.
 */
export function formatDueDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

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
  // Only the assignees are read, so both the board's shape of a task and the
  // project list's lighter one satisfy it without the two having to be related.
  task: Pick<KanbanTask, "assignees">,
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
  /**
   * Either shape of a row: the board sends whole tasks, the project list sends
   * the summaries it gets back without the bodies.
   */
  tasks: TaskRowTask[];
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

// The project-wide grouping -------------------------------------------
//
// A sibling of the board's grouping rather than a widening of it. `TaskGroupBy`
// is a one-member union and `groupBoardTasks` is a switch with no default, so
// adding members there would stop compiling — and `KanbanViewControls` renders
// whatever `TASK_GROUP_BY_OPTIONS` holds with no idea which screen it is on, so
// it would also offer "Board" on a single board, where it means nothing.

/** How the cross-board list buckets tasks. */
export type ProjectTaskGroupBy =
  | "board"
  | "status"
  | "assignee"
  | "tag"
  | "due"
  | "none";

export const DEFAULT_PROJECT_TASK_GROUP_BY: ProjectTaskGroupBy = "board";

export const PROJECT_TASK_GROUP_BY_OPTIONS: {
  id: ProjectTaskGroupBy;
  label: string;
}[] = [
  { id: "board", label: "Board" },
  { id: "status", label: "Status" },
  { id: "assignee", label: "Assignee" },
  { id: "tag", label: "Tag" },
  { id: "due", label: "Due date" },
  { id: "none", label: "Nothing" },
];

export function parseProjectTaskGroupBy(
  value: string | null,
): ProjectTaskGroupBy {
  return PROJECT_TASK_GROUP_BY_OPTIONS.some((option) => option.id === value)
    ? (value as ProjectTaskGroupBy)
    : DEFAULT_PROJECT_TASK_GROUP_BY;
}

/** Just enough of a board to group its cards. Any board shape satisfies it. */
export interface ProjectGroupingBoard {
  id: string;
  name: string;
  columns: { id: string; name: string; position: number }[];
}

/**
 * The due buckets, in the order they are read in: what is late, what is today,
 * what is this week, what is further off, and what nobody has dated.
 */
const DUE_BUCKETS = [
  "Overdue",
  "Today",
  "This week",
  "Later",
  "No date",
] as const;

function dueBucketOf(dueDate: string | null, today: string): string {
  if (!dueDate) return "No date";
  if (dueDate < today) return "Overdue";
  if (dueDate === today) return "Today";
  // Seven days out, counted on the calendar rather than the clock — the same
  // Y/M/D comparison `todayIso` is built for, so no timezone can slide a card
  // into the wrong bucket.
  const [year, month, day] = today.split("-").map(Number);
  const horizon = new Date(year, month - 1, day + 7);
  const horizonIso = `${horizon.getFullYear()}-${String(
    horizon.getMonth() + 1,
  ).padStart(2, "0")}-${String(horizon.getDate()).padStart(2, "0")}`;
  return dueDate <= horizonIso ? "This week" : "Later";
}

/**
 * The project's tasks, bucketed.
 *
 * Every group it returns passes `droppableId: null` and `columnId: null` — the
 * case the `TaskGroup` contract already documents. That is what lets the same
 * list component render this screen with no drag context mounted anywhere on
 * it: the rows are static, because there is no single write a drop across two
 * boards could stand for.
 *
 * Empty groups are dropped. A board column keeps its group even when it empties
 * out because it is still a drop target; nothing here is, so a group with no
 * rows is only a heading in the way.
 */
export function groupProjectTasks(
  tasks: TaskRowTask[],
  boards: ProjectGroupingBoard[],
  groupBy: ProjectTaskGroupBy,
): TaskGroup[] {
  const flat = (id: string, name: string, rows: TaskRowTask[]): TaskGroup => ({
    id,
    name,
    tasks: rows,
    droppableId: null,
    columnId: null,
  });

  switch (groupBy) {
    case "none":
      return tasks.length > 0 ? [flat("all", "All tasks", tasks)] : [];

    case "board": {
      // Boards arrive in `createdAt` order and stay in it, so the rail above
      // and the list below read top-to-bottom the same way.
      return boards
        .map((board) =>
          flat(
            `board:${board.id}`,
            board.name,
            tasks.filter((task) => task.boardId === board.id),
          ),
        )
        .filter((group) => group.tasks.length > 0);
    }

    case "status": {
      // Keyed by the column's *name*, not its id: every board owns its own
      // `kanban_columns` rows, so grouping by id would give one "In Progress"
      // per board. The first spelling seen is the label, and the lowest
      // position any board gives the name is where the group sits — so a
      // status reads in workflow order even when two boards disagree about it.
      const columnById = new Map(
        boards.flatMap((board) =>
          board.columns.map((column) => [column.id, column] as const),
        ),
      );
      const order = new Map<string, number>();
      const labels = new Map<string, string>();
      for (const board of boards) {
        for (const column of board.columns) {
          const key = column.name.trim().toLowerCase();
          if (!labels.has(key)) labels.set(key, column.name);
          const seen = order.get(key);
          if (seen === undefined || column.position < seen) {
            order.set(key, column.position);
          }
        }
      }
      const rows = new Map<string, TaskRowTask[]>();
      for (const task of tasks) {
        const column = columnById.get(task.columnId);
        const key = column ? column.name.trim().toLowerCase() : "";
        if (!labels.has(key)) labels.set(key, column?.name ?? "No status");
        rows.set(key, [...(rows.get(key) ?? []), task]);
      }
      return [...rows.entries()]
        .sort(
          ([a], [b]) =>
            (order.get(a) ?? Number.MAX_SAFE_INTEGER) -
            (order.get(b) ?? Number.MAX_SAFE_INTEGER),
        )
        .map(([key, group]) =>
          flat(`status:${key}`, labels.get(key) ?? "No status", group),
        );
    }

    case "assignee": {
      // A card two people share appears under each of them, matching the any-of
      // semantics of the assignee filter: "who is holding this" has two answers
      // and showing it once would make one of them wrong.
      const names = new Map<string, string>();
      const rows = new Map<string, TaskRowTask[]>();
      const unassigned: TaskRowTask[] = [];
      for (const task of tasks) {
        if (task.assignees.length === 0) {
          unassigned.push(task);
          continue;
        }
        for (const assignee of task.assignees) {
          const label = `${assignee.firstName} ${assignee.lastName}`.trim();
          names.set(assignee.id, label || assignee.email);
          rows.set(assignee.id, [...(rows.get(assignee.id) ?? []), task]);
        }
      }
      const groups = [...rows.entries()]
        .sort(([a], [b]) =>
          (names.get(a) ?? "").localeCompare(names.get(b) ?? ""),
        )
        .map(([id, group]) =>
          flat(`assignee:${id}`, names.get(id) ?? "Someone", group),
        );
      // Last, always: it is the pile to clear, not a person.
      if (unassigned.length > 0) {
        groups.push(flat("assignee:none", "Unassigned", unassigned));
      }
      return groups;
    }

    case "tag": {
      // By name for the same reason status is: a tag is unique only on
      // (boardId, name), so two boards' "Bug" are different rows. Ordered by
      // count, since a tag carries no position to order by.
      const labels = new Map<string, string>();
      const rows = new Map<string, TaskRowTask[]>();
      const untagged: TaskRowTask[] = [];
      for (const task of tasks) {
        if (task.tags.length === 0) {
          untagged.push(task);
          continue;
        }
        for (const tag of task.tags) {
          const key = tag.name.trim().toLowerCase();
          if (!labels.has(key)) labels.set(key, tag.name);
          rows.set(key, [...(rows.get(key) ?? []), task]);
        }
      }
      const groups = [...rows.entries()]
        .sort(([, a], [, b]) => b.length - a.length)
        .map(([key, group]) =>
          flat(`tag:${key}`, labels.get(key) ?? key, group),
        );
      if (untagged.length > 0) {
        groups.push(flat("tag:none", "Untagged", untagged));
      }
      return groups;
    }

    case "due": {
      const today = todayIso();
      const rows = new Map<string, TaskRowTask[]>();
      for (const task of tasks) {
        const bucket = dueBucketOf(task.dueDate, today);
        rows.set(bucket, [...(rows.get(bucket) ?? []), task]);
      }
      return DUE_BUCKETS.filter((bucket) => rows.has(bucket)).map((bucket) =>
        flat(`due:${bucket}`, bucket, rows.get(bucket) ?? []),
      );
    }
  }
}
