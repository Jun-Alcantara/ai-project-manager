"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import {
  Alert,
  Button,
  Dropdown,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  Cog6ToothIcon,
  PencilIcon,
  PlusIcon,
  RectangleStackIcon,
  TagIcon,
  TrashIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type KanbanBoardDetail,
  type KanbanColumn,
  type KanbanComment,
  type KanbanTask,
  type ProjectMember,
  type ProjectRepository,
  type ProjectTaskOption,
} from "@/lib/api";
import { BOARDS_CHANGED_EVENT } from "@/app/(dashboard)/layout";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { CreateTaskModal } from "@/components/kanban/create-task-modal";
import { KanbanTaskListView } from "@/components/kanban/task-list-view";
import { RecentlyViewedTask } from "@/components/kanban/recently-viewed-task";
import {
  TaskDetailModal,
  type TaskDetailModalHandle,
} from "@/components/kanban/task-detail-modal";
import { KanbanViewControls } from "@/components/kanban/view-controls";
import { KanbanAssigneeFilter } from "@/components/kanban/assignee-filter";
import { ManageTagsModal } from "@/components/kanban/manage-tags-modal";
import { BoardRepositoriesModal } from "@/components/kanban/board-repositories-modal";
import { BoardCloneIndicator } from "@/components/kanban/board-clone-indicator";
import { useBoardClone } from "@/hooks/use-board-clone";
import { useAuth } from "@/contexts/auth-context";
import { MentionSourcesProvider } from "@/contexts/mention-sources-context";
import {
  DEFAULT_BOARD_VIEW,
  DEFAULT_TASK_GROUP_BY,
  filterBoardByAssignees,
  groupBoardTasks,
  parseAssigneeFilter,
  parseBoardView,
  parseTaskGroupBy,
  serializeAssigneeFilter,
  taskMatchesAssigneeFilter,
  type BoardView,
  type TaskGroupBy,
} from "@/lib/kanban-view";
import { useEventStream } from "@/hooks/use-event-stream";

const POSITION_STEP = 1024;

/** Everything the board's stream carries. Mirrors the backend's `BoardEvent`. */
type BoardEvent =
  | { type: "comment.created"; taskId: string; comment: KanbanComment }
  | { type: "comment.updated"; taskId: string; comment: KanbanComment }
  | { type: "comment.deleted"; taskId: string; commentId: string }
  | { type: "task.updated"; taskId: string; task: KanbanTask }
  /** This card is no longer on this board — transferred away, or deleted. */
  | { type: "task.removed"; taskId: string; toBoardId: string | null }
  | { type: "ai.started"; taskId: string; rootCommentId: string | null }
  | { type: "ai.finished"; taskId: string; rootCommentId: string | null };

function positionBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) / 2;
  if (after === undefined) return before + POSITION_STEP;
  return (before + after) / 2;
}

type ColumnWithTasks = KanbanColumn & { tasks: KanbanTask[] };

export default function KanbanBoardClient() {
  const params = useParams<{ id: string; boardId: string }>();
  const projectId = params.id;
  const boardId = params.boardId;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // The URL owns the view for the same reason it owns the open task: a link
  // someone shares opens what they were looking at, and a reload keeps it.
  const view = parseBoardView(searchParams.get("view"));
  const groupBy = parseTaskGroupBy(searchParams.get("groupBy"));
  // Rebuilt from the string rather than held in state, so it is the same list
  // on the server render, on a reload, and after Back.
  const assigneesParam = searchParams.get("assignees");
  const assigneeFilter = useMemo(
    () => parseAssigneeFilter(assigneesParam),
    [assigneesParam],
  );

  const [board, setBoard] = useState<KanbanBoardDetail | null>(null);
  const [projectName, setProjectName] = useState<string>("");
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isAddColumnOpen, setIsAddColumnOpen] = useState(false);
  const [columnToRename, setColumnToRename] = useState<ColumnWithTasks | null>(
    null,
  );
  const [columnToDelete, setColumnToDelete] = useState<ColumnWithTasks | null>(
    null,
  );
  const [columnName, setColumnName] = useState("");

  const [isManageTagsOpen, setIsManageTagsOpen] = useState(false);
  const [isRepositoriesOpen, setIsRepositoriesOpen] = useState(false);
  // Held here rather than in the modal so the header can flag a running or
  // failed clone too. Its stream is open only while the modal is, or while a
  // clone runs.
  const boardClone = useBoardClone(projectId, boardId, {
    live: isRepositoriesOpen,
  });
  // The AI writes cards from the board's cloned repositories, so it needs at
  // least one. Null while the status loads. A failed status read leaves it
  // to the backend, which answers "no repository cloned" itself.
  const aiAvailable: boolean | null = boardClone.state
    ? boardClone.state.repos.some((repo) => repo.status === "cloned")
    : boardClone.loading
      ? null
      : true;
  // Deleting a board happens from inside it. The kanban home lists the work
  // across every board, not the boards themselves — the board list is in the
  // sidebar, which is navigation and no place for a destructive action.
  const [isDeleteBoardOpen, setIsDeleteBoardOpen] = useState(false);
  const [deletingBoard, setDeletingBoard] = useState(false);

  const handleDeleteBoard = async () => {
    setDeletingBoard(true);
    try {
      await api.projects.removeKanbanBoard(projectId, boardId);
      window.dispatchEvent(new Event(BOARDS_CHANGED_EVENT));
      router.push(`/projects/${projectId}/kanban`);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete board",
      );
      setIsDeleteBoardOpen(false);
      setDeletingBoard(false);
    }
  };

  const [taskColumn, setTaskColumn] = useState<ColumnWithTasks | null>(null);

  // Which card is open. The card itself — its content, comments, subtasks and
  // everything that acts on them — lives in TaskDetailModal; this screen owns
  // only the answer to "which one", because here that answer is the URL.
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  /** Lets a board event re-read the open card without owning its state. */
  const taskModalRef = useRef<TaskDetailModalHandle | null>(null);
  /**
   * The last card closed, named in a corner of the screen so it can be opened
   * again in one click — the reader has usually closed it only to come back to
   * it a moment later.
   *
   * The title rides along rather than being looked up from the board: a
   * subtask is not a card on any column, so there would be nothing to look it
   * up in. Held until another card is opened rather than timed out, and kept
   * in state rather than the URL — it describes this reader's last move, so it
   * should not survive a reload or follow a shared link.
   */
  const [lastViewedTask, setLastViewedTask] = useState<{
    id: string;
    title: string;
  } | null>(null);
  /**
   * The open card's title, reported by the modal, so closing can name it in
   * the shortcut. Tracks renames — a card renamed while open should be
   * remembered under its new name.
   */
  const openTaskTitleRef = useRef("");
  const handleTaskTitle = useCallback((taskId: string, title: string) => {
    openTaskTitleRef.current = title;
    void taskId;
  }, []);

  // Assignable people. Loaded once for the board rather than per card opened.
  const [members, setMembers] = useState<ProjectMember[]>([]);
  // The project's repositories, so a task's branch can link to it on GitHub.
  const [repositories, setRepositories] = useState<ProjectRepository[]>([]);
  // Every task in the project — a blocker may live on another board, so this
  // cannot be built from the board that is open.
  const [projectTasks, setProjectTasks] = useState<ProjectTaskOption[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { user, can } = useAuth();

  // Only an owner (or a Super Admin, whom the backend lets through the same
  // owner-only routes) may change the board's repositories, and the PUT is
  // also behind General Settings, so a role without it is read-only too. If
  // the members list failed to load this is false, and the modal opens
  // read-only.
  const canManageRepositories =
    can("general_settings") &&
    ((user?.isSuperAdmin ?? false) ||
      members.some((m) => m.userId === user?.id && m.role === "owner"));

  /**
   * What the `@` and `#` menus offer in a task body. Both lists are already
   * loaded for the attribute rows — the assignee picker needs the members, the
   * blocker picker needs every task in the project — so the menus cost nothing
   * beyond handing them along.
   */
  const mentionSources = useMemo(
    () => ({
      projectId,
      members,
      tasks: projectTasks,
      currentUserId: user?.id,
    }),
    [projectId, members, projectTasks, user?.id],
  );

  const loadBoard = useCallback(async () => {
    const data = await api.projects.getKanbanBoard(projectId, boardId);
    setBoard(data);
    // Titles and columns move as the board does, and the blocker picker reads
    // all of them. Not awaited: the board must not wait on a picker's options.
    api.projects
      .listProjectTasks(projectId)
      .then(setProjectTasks)
      .catch(() => {
        // the previously loaded options stay usable
      });
  }, [projectId, boardId]);

  // Unsaved body edits, flushed when the modal closes or navigates away. Every
  // tab writes here: they belong to one task and go out in one PATCH, so
  // switching tabs never needs a save of its own.

  const setTaskIdInUrl = useCallback(
    (taskId: string | null, mode: "push" | "replace") => {
      const params = new URLSearchParams(searchParams.toString());
      if (taskId) {
        params.set("taskId", taskId);
      } else {
        params.delete("taskId");
      }
      const qs = params.toString();
      const href = qs ? `${pathname}?${qs}` : pathname;
      if (mode === "push") {
        router.push(href, { scroll: false });
      } else {
        router.replace(href, { scroll: false });
      }
    },
    [router, pathname, searchParams],
  );

  /**
   * Drops `?commentId=` from the address bar.
   *
   * Replaced, not pushed — the parameter only ever arrives from an inbox link,
   * and coming Back to it would reopen a thread the reader just closed. Once
   * it is gone, what is on screen is the card's comments, which is what the
   * URL should say.
   */
  const clearCommentIdInUrl = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (!params.has("commentId")) return;
    params.delete("commentId");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [router, pathname, searchParams]);

  /**
   * Replaced, never pushed: a view switch is not somewhere to come Back to, and
   * Back should keep walking the tasks that were opened. Defaults are dropped
   * from the query so the ordinary link stays the short one.
   */
  const setViewParams = useCallback(
    (patch: {
      view?: BoardView;
      groupBy?: TaskGroupBy;
      assignees?: string[];
    }) => {
      const params = new URLSearchParams(searchParams.toString());
      if (patch.view !== undefined) {
        if (patch.view === DEFAULT_BOARD_VIEW) params.delete("view");
        else params.set("view", patch.view);
      }
      if (patch.groupBy !== undefined) {
        if (patch.groupBy === DEFAULT_TASK_GROUP_BY) params.delete("groupBy");
        else params.set("groupBy", patch.groupBy);
      }
      if (patch.assignees !== undefined) {
        const value = serializeAssigneeFilter(patch.assignees);
        if (value) params.set("assignees", value);
        else params.delete("assignees");
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );


  // The URL is the single source of truth for which task is open, so Back and
  // Forward move between tasks instead of only in and out of the board.
  const urlTaskId = searchParams.get("taskId");
  /** Set only by an inbox link — see `openThread` for what it does. */
  const urlCommentId = searchParams.get("commentId");
  useEffect(() => {
    if (urlTaskId === openTaskId) return;
    if (urlTaskId) {
      // Opening a card clears the shortcut back to the previous one — it is
      // about to be replaced by this card anyway, and leaving it up while its
      // own card is on screen reads as a second, stale thing to click.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastViewedTask(null);
      setOpenTaskId(urlTaskId);
    } else {
      // openTaskId is the card on screen a moment ago — the one to remember.
      // A card closed before its detail arrived has no title yet, and a
      // shortcut with no name on it is not worth showing.
      setLastViewedTask(
        openTaskId && openTaskTitleRef.current
          ? { id: openTaskId, title: openTaskTitleRef.current }
          : null,
      );
      setOpenTaskId(null);
      openTaskTitleRef.current = "";
    }
  }, [urlTaskId, openTaskId]);

  // Pushed, not replaced: each card opened gets its own history entry, so Back
  // walks from a subtask up to the parent it was opened from.
  const openTaskById = useCallback(
    (taskId: string) => setTaskIdInUrl(taskId, "push"),
    [setTaskIdInUrl],
  );

  // Replaced: closing shouldn't leave an entry that Back would reopen.
  const closeTask = useCallback(
    () => setTaskIdInUrl(null, "replace"),
    [setTaskIdInUrl],
  );

  /** Re-reads the open card, when the board's stream says it changed. */
  const refreshTaskDetail = useCallback(async (taskId: string) => {
    taskModalRef.current?.refresh(taskId);
  }, []);


  /**
   * Applies whatever the board's stream just said. Everything the thread shows
   * flows through here — a comment written in another window, one an MCP agent
   * left, and this window's own writes coming back.
   */
  const handleBoardEvent = useCallback(
    (event: BoardEvent) => {
      const bumpCount = (delta: number) =>
        setBoard((prev) =>
          prev
            ? {
                ...prev,
                columns: prev.columns.map((column) => ({
                  ...column,
                  tasks: column.tasks.map((task) =>
                    task.id === event.taskId
                      ? {
                          ...task,
                          commentCount: Math.max(
                            0,
                            (task.commentCount ?? 0) + delta,
                          ),
                        }
                      : task,
                  ),
                })),
              }
            : prev,
        );

      switch (event.type) {
        case "comment.created":
          bumpCount(1);
          taskModalRef.current?.applyComment(event.taskId, {
            type: "created",
            comment: event.comment,
          });
          break;
        case "comment.updated":
          taskModalRef.current?.applyComment(event.taskId, {
            type: "updated",
            comment: event.comment,
          });
          break;
        case "comment.deleted":
          bumpCount(-1);
          taskModalRef.current?.applyComment(event.taskId, {
            type: "deleted",
            commentId: event.commentId,
          });
          break;
        case "task.updated":
          // Raised when a write nobody in the room made lands on the card —
          // resolving an open question rewrites the description underneath
          // whoever has it open. The card's own edits do not come through
          // here, so this cannot clobber something being typed.
          taskModalRef.current?.applyTask(event.taskId, event.task);
          // And the card on the board behind it, which is where a background
          // draft finishing is actually visible — the title and the drafting
          // mark both change, and nobody necessarily has the card open.
          setBoard((prev) => {
            if (!prev) return prev;
            // A card transferred in from another board has never been seen
            // here, so a merge over the rows already held would drop it on the
            // floor. It lands in the column the event names, at the end, which
            // is where the server appended it. Only top-level cards: a subtask
            // has no place on the board and matching nothing is correct.
            const isKnown = prev.columns.some((column) =>
              column.tasks.some((task) => task.id === event.taskId),
            );
            const isArrival = !isKnown && event.task.parentTaskId === null;
            return {
              ...prev,
              columns: prev.columns.map((column) => ({
                ...column,
                tasks: isArrival
                  ? column.id === event.task.columnId
                    ? [...column.tasks, event.task]
                    : column.tasks
                  : column.tasks.map((task) =>
                      task.id === event.taskId
                        ? { ...task, ...event.task }
                        : task,
                    ),
              })),
            };
          });
          break;
        case "task.removed":
          // Transferred to another board, or deleted. Either way every
          // interaction with it from here would 404: the server looks a task
          // up by { id, boardId }, so a row left behind is worse than none.
          setBoard((prev) =>
            prev
              ? {
                  ...prev,
                  columns: prev.columns.map((column) => ({
                    ...column,
                    tasks: column.tasks.filter(
                      (task) => task.id !== event.taskId,
                    ),
                  })),
                }
              : prev,
          );
          if (openTaskId === event.taskId) {
            setGlobalError(
              event.toBoardId
                ? "That card was moved to another board, so it closed."
                : "That card was deleted, so it closed.",
            );
            closeTask();
          }
          break;
        case "ai.started":
          taskModalRef.current?.applyAi({
            type: "started",
            taskId: event.taskId,
            rootCommentId: event.rootCommentId,
          });
          break;
        case "ai.finished":
          taskModalRef.current?.applyAi({
            type: "finished",
            taskId: event.taskId,
          });
          break;
      }
    },
    [openTaskId, closeTask],
  );


  useEventStream<BoardEvent>(
    `/api/projects/${projectId}/kanban/boards/${boardId}/events`,
    handleBoardEvent,
    // Only on a reconnect: the first connect has nothing to catch up on, since
    // the board and the open card were just loaded. A dropped stream may have
    // missed writes, so both are reloaded rather than left quietly stale.
    useCallback(
      (isReconnect: boolean) => {
        if (!isReconnect) return;
        void loadBoard().catch(() => {});
        if (openTaskId) void refreshTaskDetail(openTaskId);
      },
      [loadBoard, openTaskId, refreshTaskDetail],
    ),
  );

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [
          data,
          project,
          projectMembers,
          projectRepositories,
          allProjectTasks,
        ] = await Promise.all([
          api.projects.getKanbanBoard(projectId, boardId),
          api.projects.get(projectId).catch(() => null),
          // Assignee options are a nice-to-have; don't fail the board over them.
          api.projects.members.list(projectId).catch(() => []),
          // Only used to link a branch; without them it stays plain text.
          api.projects.getRepositories(projectId).catch(() => []),
          // Blocker options, same deal — the board still works without them.
          api.projects.listProjectTasks(projectId).catch(() => []),
        ]);
        if (!cancelled) {
          setBoard(data);
          if (project) setProjectName(project.name);
          setMembers(projectMembers);
          setRepositories(projectRepositories);
          setProjectTasks(allProjectTasks);
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load board",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [projectId, boardId]);

  const revertOnError = useCallback(
    async (err: unknown) => {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to save changes",
      );
      try {
        await loadBoard();
      } catch {
        // keep the original error visible
      }
    },
    [loadBoard],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!board) return;
      const { source, destination, draggableId, type } = result;
      if (!destination) return;
      if (
        destination.droppableId === source.droppableId &&
        destination.index === source.index
      ) {
        return;
      }

      if (type === "COLUMN") {
        const columns = [...board.columns];
        const [moved] = columns.splice(source.index, 1);
        columns.splice(destination.index, 0, moved);
        const newPosition = positionBetween(
          columns[destination.index - 1]?.position,
          columns[destination.index + 1]?.position,
        );
        const updated = columns.map((col) =>
          col.id === moved.id ? { ...col, position: newPosition } : col,
        );
        setBoard({ ...board, columns: updated });
        api.projects
          .updateKanbanColumn(projectId, boardId, moved.id, {
            position: newPosition,
          })
          .catch(revertOnError);
        return;
      }

      const sourceColumn = board.columns.find(
        (col) => col.id === source.droppableId,
      );
      const destColumn = board.columns.find(
        (col) => col.id === destination.droppableId,
      );
      if (!sourceColumn || !destColumn) return;

      const task = sourceColumn.tasks.find((t) => t.id === draggableId);
      if (!task) return;

      // dnd's indices count the rows that were on screen, so the neighbours the
      // new position is computed from have to be the visible ones. With no
      // filter this is the whole column and the arithmetic is unchanged; with
      // one, the card lands between the two cards it was dropped between rather
      // than between two it could not see.
      const visibleDest = destColumn.tasks.filter(
        (t) =>
          t.id !== draggableId && taskMatchesAssigneeFilter(t, assigneeFilter),
      );
      const newPosition = positionBetween(
        visibleDest[destination.index - 1]?.position,
        visibleDest[destination.index]?.position,
      );
      const movedTask = {
        ...task,
        columnId: destColumn.id,
        position: newPosition,
      };

      // Applied to the full column and re-sorted, never to the filtered list:
      // writing the visible rows back would drop every hidden card from state
      // until the next load. Sorting by position is how the server orders them,
      // so the optimistic board matches what the reload will return.
      const byPosition = (a: KanbanTask, b: KanbanTask) =>
        a.position - b.position;
      setBoard({
        ...board,
        columns: board.columns.map((col) => {
          if (col.id === sourceColumn.id && col.id === destColumn.id) {
            return {
              ...col,
              tasks: col.tasks
                .map((t) => (t.id === task.id ? movedTask : t))
                .sort(byPosition),
            };
          }
          if (col.id === sourceColumn.id) {
            return { ...col, tasks: col.tasks.filter((t) => t.id !== task.id) };
          }
          if (col.id === destColumn.id) {
            return {
              ...col,
              tasks: [...col.tasks, movedTask].sort(byPosition),
            };
          }
          return col;
        }),
      });

      api.projects
        .moveKanbanTask(projectId, boardId, task.id, {
          columnId: destColumn.id,
          position: newPosition,
        })
        .catch(revertOnError);
    },
    [board, projectId, boardId, revertOnError, assigneeFilter],
  );

  /** The new-task form, opened from a column footer or a list group header. */
  const openAddTask = useCallback(
    (columnId: string) => {
      const column = board?.columns.find((col) => col.id === columnId);
      if (!column) return;
      setTaskColumn(column);
    },
    [board],
  );

  const handleAddColumn = async () => {
    if (!columnName.trim()) {
      setFormError("Please enter a column name.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.createKanbanColumn(projectId, boardId, {
        name: columnName.trim(),
      });
      await loadBoard();
      setIsAddColumnOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to add column");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameColumn = async () => {
    if (!columnToRename) return;
    if (!columnName.trim()) {
      setFormError("Please enter a column name.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.updateKanbanColumn(
        projectId,
        boardId,
        columnToRename.id,
        { name: columnName.trim() },
      );
      await loadBoard();
      setColumnToRename(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to rename column",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteColumn = async () => {
    if (!columnToDelete) return;
    setSubmitting(true);
    try {
      await api.projects.removeKanbanColumn(
        projectId,
        boardId,
        columnToDelete.id,
      );
      await loadBoard();
      setColumnToDelete(null);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete column",
      );
    } finally {
      setSubmitting(false);
    }
  };

  // What the two views actually render. `board` stays the full picture — every
  // write, every stream event and the drag handler all address the real cards —
  // and only the rendering is narrowed.
  const visibleBoard = board
    ? filterBoardByAssignees(board, assigneeFilter)
    : null;

  // Grouped here rather than inside the list: the list takes groups now, so the
  // same component can render the whole project, where the grouping is a
  // different function with no columns to drop into.
  const listGroups = useMemo(
    () => (visibleBoard ? groupBoardTasks(visibleBoard, groupBy) : []),
    [visibleBoard, groupBy],
  );

  // The status above each title in the list view. The board's name would say
  // the same thing on every row of a page that is already that board.
  const statusByTaskId = useMemo(() => {
    const byTask = new Map<string, string>();
    for (const column of visibleBoard?.columns ?? []) {
      for (const task of column.tasks) byTask.set(task.id, column.name);
    }
    return byTask;
  }, [visibleBoard]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!board || !visibleBoard) {
    return (
      <Alert status="danger">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>
            {globalError ?? "Board not found"}
          </Alert.Description>
        </Alert.Content>
      </Alert>
    );
  }


  return (
    // Wraps the whole board so every editor under it — the three task bodies,
    // the comment composer, a reply in a thread, a comment being edited —
    // raises the same `@` and `#` menus without being handed the lists.
    <MentionSourcesProvider value={mentionSources}>
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="flex shrink-0 items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={`/projects/${projectId}/kanban`}
            className="mb-1 inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            All boards
          </Link>
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-2xl font-semibold text-foreground">
              {board.name}
            </h1>
            <BoardCloneIndicator
              clone={boardClone}
              onOpen={() => setIsRepositoriesOpen(true)}
            />
          </div>
          {board.description && (
            <p className="mt-1 text-sm text-muted">{board.description}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <KanbanViewControls
            view={view}
            onViewChange={(next) => setViewParams({ view: next })}
            groupBy={groupBy}
            onGroupByChange={(next) => setViewParams({ groupBy: next })}
          />
          <KanbanAssigneeFilter
            members={members}
            selectedUserIds={assigneeFilter}
            onChange={(next) => setViewParams({ assignees: next })}
          />
          {/* One menu for everything that changes the board itself rather than
              what is being looked at. Add Column lived out here as its own
              button; it moved in when Manage Tags joined it, so the header does
              not grow a button per board-level setting. */}
          <Dropdown>
            <Button variant="secondary" className="gap-1.5">
              <Cog6ToothIcon aria-hidden="true" className="size-4" />
              Board Settings
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
            </Button>
            <Dropdown.Popover>
              <Dropdown.Menu
                aria-label="Board settings"
                onAction={(key) => {
                  if (key === "add-column") {
                    setColumnName("");
                    setFormError(null);
                    setIsAddColumnOpen(true);
                  } else if (key === "manage-tags") {
                    setIsManageTagsOpen(true);
                  } else if (key === "repositories") {
                    setIsRepositoriesOpen(true);
                  } else if (key === "delete-board") {
                    setIsDeleteBoardOpen(true);
                  }
                }}
              >
                <Dropdown.Item id="add-column" textValue="Add Column">
                  <PlusIcon aria-hidden="true" className="size-4" />
                  Add Column
                </Dropdown.Item>
                <Dropdown.Item id="manage-tags" textValue="Manage Tags">
                  <TagIcon aria-hidden="true" className="size-4" />
                  Manage Tags
                </Dropdown.Item>
                <Dropdown.Item id="repositories" textValue="Repositories">
                  <RectangleStackIcon aria-hidden="true" className="size-4" />
                  Repositories
                </Dropdown.Item>
                <Dropdown.Item
                  id="delete-board"
                  textValue="Delete Board"
                  className="text-danger"
                >
                  <TrashIcon aria-hidden="true" className="size-4" />
                  Delete Board
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {/* Only while no card is open: with one on screen there is nothing to go
          back to. */}
      <RecentlyViewedTask
        task={openTaskId ? null : lastViewedTask}
        onOpen={openTaskById}
      />

      <DragDropContext onDragEnd={handleDragEnd}>
        {view === "list" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <KanbanTaskListView
              groups={listGroups}
              breadcrumbByTaskId={statusByTaskId}
              onOpenTask={openTaskById}
              onAddTask={openAddTask}
            />
          </div>
        ) : (
          <Droppable droppableId="board" direction="horizontal" type="COLUMN">
            {(provided) => (
              // One scroll container for both axes, height-capped by its
              // parents so the horizontal scrollbar sits at the bottom of the
              // viewport instead of below a tall column. Both axes on the same
              // element is deliberate: @hello-pangea/dnd auto-scrolls exactly
              // one element per drag, so giving each column its own vertical
              // scroller would claim that slot and kill sideways auto-scroll
              // mid-drag (see column-shell.tsx).
              <div
                ref={provided.innerRef}
                {...provided.droppableProps}
                className="flex min-h-0 flex-1 items-start gap-4 overflow-auto pb-2 pr-2"
              >
                {visibleBoard.columns.map((column, columnIndex) => (
                  <Draggable
                    key={column.id}
                    draggableId={column.id}
                    index={columnIndex}
                  >
                    {(colProvided) => (
                      <div
                        ref={colProvided.innerRef}
                        {...colProvided.draggableProps}
                      >
                        <Droppable droppableId={column.id} type="TASK">
                          {(dropProvided, dropSnapshot) => (
                            <KanbanColumnShell
                              name={column.name}
                              count={column.tasks.length}
                              isDraggingOver={dropSnapshot.isDraggingOver}
                              dragHandleProps={
                                colProvided.dragHandleProps ?? undefined
                              }
                              actions={
                                <div className="flex items-center">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    isIconOnly
                                    aria-label={`Rename ${column.name}`}
                                    className="text-muted"
                                    onPress={() => {
                                      setColumnName(column.name);
                                      setFormError(null);
                                      setColumnToRename(column);
                                    }}
                                  >
                                    <PencilIcon
                                      aria-hidden="true"
                                      className="size-3.5"
                                    />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    isIconOnly
                                    aria-label={`Delete ${column.name}`}
                                    className="text-muted hover:text-danger"
                                    // The unfiltered column, because the
                                    // confirmation counts what is about to be
                                    // deleted — and that is every card in it,
                                    // not just the ones a filter left on
                                    // screen.
                                    onPress={() =>
                                      setColumnToDelete(
                                        board.columns.find(
                                          (col) => col.id === column.id,
                                        ) ?? column,
                                      )
                                    }
                                  >
                                    <TrashIcon
                                      aria-hidden="true"
                                      className="size-3.5"
                                    />
                                  </Button>
                                </div>
                              }
                              footer={
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  fullWidth
                                  className="justify-start gap-1.5 text-muted"
                                  onPress={() => openAddTask(column.id)}
                                >
                                  <PlusIcon
                                    aria-hidden="true"
                                    className="size-4"
                                  />
                                  Add task
                                </Button>
                              }
                            >
                              <div
                                ref={dropProvided.innerRef}
                                {...dropProvided.droppableProps}
                                className="flex min-h-2 flex-1 flex-col gap-2"
                              >
                                {column.tasks.map((task, taskIndex) => (
                                  <Draggable
                                    key={task.id}
                                    draggableId={task.id}
                                    index={taskIndex}
                                  >
                                    {(dragProvided, dragSnapshot) => (
                                      <div
                                        ref={dragProvided.innerRef}
                                        {...dragProvided.draggableProps}
                                        {...dragProvided.dragHandleProps}
                                      >
                                        <KanbanTaskCard
                                          title={task.title}
                                          reference={task.reference}
                                          openQuestionCount={
                                            task.openQuestionCount ?? 0
                                          }
                                          draftStatus={task.draftStatus}
                                          draftError={task.draftError}
                                          tags={task.tags}
                                          assignees={task.assignees}
                                          isDragging={dragSnapshot.isDragging}
                                          onClick={() => openTaskById(task.id)}
                                        />
                                      </div>
                                    )}
                                  </Draggable>
                                ))}
                                {dropProvided.placeholder}
                              </div>
                            </KanbanColumnShell>
                          )}
                        </Droppable>
                      </div>
                    )}
                  </Draggable>
                ))}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        )}
      </DragDropContext>

      <Modal.Backdrop
        isOpen={isAddColumnOpen || !!columnToRename}
        onOpenChange={(open) => {
          if (!open) {
            setIsAddColumnOpen(false);
            setColumnToRename(null);
            setFormError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <ViewColumnsIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>
                {columnToRename ? "Rename column" : "Add a column"}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <TextField
                fullWidth
                name="columnName"
                value={columnName}
                onChange={(value) => {
                  setColumnName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="e.g. In Review"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={columnToRename ? handleRenameColumn : handleAddColumn}
              >
                {columnToRename ? "Save" : "Add Column"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!columnToDelete}
        onOpenChange={(open) => {
          if (!open) setColumnToDelete(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete column</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{columnToDelete?.name}&rdquo; and its{" "}
                {columnToDelete?.tasks.length ?? 0} task(s) will be permanently
                deleted.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={submitting}
                onPress={handleDeleteColumn}
              >
                Delete Column
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <ManageTagsModal
        isOpen={isManageTagsOpen}
        onClose={() => setIsManageTagsOpen(false)}
        projectId={projectId}
        boardId={boardId}
        tags={board?.tags ?? []}
        // The board carries the tags and the cards wear them, so a rename or a
        // delete has to reach both — reloading is what repaints the chips.
        onChanged={() => {
          void loadBoard();
          if (openTaskId) void refreshTaskDetail(openTaskId);
        }}
      />

      <BoardRepositoriesModal
        isOpen={isRepositoriesOpen}
        onClose={() => setIsRepositoriesOpen(false)}
        projectId={projectId}
        boardId={boardId}
        canEdit={canManageRepositories}
        clone={boardClone}
      />

      <CreateTaskModal
        column={taskColumn}
        projectId={projectId}
        boardId={boardId}
        projectName={projectName}
        boardName={board?.name ?? ""}
        aiAvailable={aiAvailable}
        onClose={() => setTaskColumn(null)}
        onCreated={async (taskId) => {
          setTaskColumn(null);
          await loadBoard();
          openTaskById(taskId);
        }}
        // No card to open — it is on the board saying it is being written, and
        // the stream brings the finished version when the agent is done.
        onDrafting={async () => {
          setTaskColumn(null);
          await loadBoard();
        }}
      />


      <Modal.Backdrop
        isOpen={isDeleteBoardOpen}
        onOpenChange={(open) => {
          if (!open) setIsDeleteBoardOpen(false);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete board</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{board.name}&rdquo; and all of its columns and tasks will
                be permanently deleted.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button
                slot="close"
                variant="secondary"
                isDisabled={deletingBoard}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={deletingBoard}
                onPress={() => void handleDeleteBoard()}
              >
                {deletingBoard ? "Deleting..." : "Delete Board"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <TaskDetailModal
        projectId={projectId}
        boardId={boardId}
        taskId={openTaskId}
        projectName={projectName}
        boardName={board?.name ?? "Board"}
        columns={board?.columns ?? []}
        boardTags={board?.tags ?? []}
        members={members}
        repositories={repositories}
        projectTasks={projectTasks}
        commentId={urlCommentId}
        onClearCommentId={clearCommentIdInUrl}
        onOpenTask={openTaskById}
        onClose={closeTask}
        onChanged={loadBoard}
        onTaskTitle={handleTaskTitle}
        handleRef={(handle) => {
          taskModalRef.current = handle;
        }}
      />
    </div>
    </MentionSourcesProvider>
  );
}
