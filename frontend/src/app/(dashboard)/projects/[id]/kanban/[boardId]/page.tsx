"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  Chip,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  ArrowLeftIcon,
  Bars3BottomLeftIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  CircleStackIcon,
  CodeBracketIcon,
  PencilIcon,
  PencilSquareIcon,
  PlusIcon,
  ShareIcon,
  SparklesIcon,
  TrashIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type KanbanBoardDetail,
  type KanbanColumn,
  type KanbanTask,
  type KanbanTaskDetail,
  type ProjectMember,
  type ProjectRepository,
  type ProjectTaskOption,
} from "@/lib/api";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { KanbanSubtaskList } from "@/components/kanban/subtask-list";
import { KanbanCommentList } from "@/components/kanban/comment-list";
import { KanbanCommentInput } from "@/components/kanban/comment-input";
import { TaskBody } from "@/components/kanban/task-body";
import { TaskAttributes } from "@/components/kanban/task-attributes";
import { useAuth } from "@/contexts/auth-context";
import { mentionsAi } from "@/lib/mentions";

const POSITION_STEP = 1024;

function positionBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) / 2;
  if (after === undefined) return before + POSITION_STEP;
  return (before + after) / 2;
}

type ColumnWithTasks = KanbanColumn & { tasks: KanbanTask[] };

/** The two bodies a task has, and the key each one is addressed by. */
type TaskBodyKey = "description" | "technical";

/**
 * One tab over a task body. An underline rather than a filled pill: the tabs
 * sit directly above the document they switch, and a pill competes with it.
 */
function BodyTab({
  id,
  label,
  shortLabel,
  icon,
  activeBody,
  onSelect,
}: {
  id: TaskBodyKey;
  label: string;
  /** Mobile stand-in. Both tabs plus the Edit control do not fit a phone at
   *  full length, and a clipped label is worse than a shorter one. */
  shortLabel: string;
  icon: ReactNode;
  activeBody: TaskBodyKey;
  onSelect: (id: TaskBodyKey) => void;
}) {
  const isActive = activeBody === id;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onClick={() => onSelect(id)}
      // -mb-px so the active underline sits on the container's rule rather than
      // above it.
      className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${
        isActive
          ? "border-accent font-medium text-foreground"
          : "border-transparent text-muted hover:text-foreground"
      }`}
    >
      {icon}
      <span className="md:hidden">{shortLabel}</span>
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

/**
 * One half of the mobile pane switcher. Full-width halves rather than a
 * compact row: this is the thumb target that reaches the comments, and it is
 * the only way to them below `md`.
 */
function MobilePaneTab({
  id,
  label,
  icon,
  count,
  activePane,
  onSelect,
}: {
  id: "details" | "comments";
  label: string;
  icon: ReactNode;
  count?: number;
  activePane: "details" | "comments";
  onSelect: (id: "details" | "comments") => void;
}) {
  const isActive = activePane === id;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      onClick={() => onSelect(id)}
      className={`flex flex-1 items-center justify-center gap-2 px-3 py-3 text-sm transition-colors ${
        isActive
          ? "font-medium text-accent"
          : "text-muted hover:text-foreground"
      }`}
    >
      {icon}
      {label}
      {count !== undefined && count > 0 && (
        <span className="rounded-full bg-default px-1.5 py-0.5 text-[10px] font-medium text-muted">
          {count}
        </span>
      )}
    </button>
  );
}

export default function KanbanBoardPage() {
  const params = useParams<{ id: string; boardId: string }>();
  const projectId = params.id;
  const boardId = params.boardId;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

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

  const [taskColumn, setTaskColumn] = useState<ColumnWithTasks | null>(null);
  const [taskTitle, setTaskTitle] = useState("");

  // Detail modal: openTaskId drives it open, taskDetail carries the loaded
  // content (task, comments, subtasks, ancestor chain for the breadcrumb).
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [taskDetail, setTaskDetail] = useState<KanbanTaskDetail | null>(null);
  const [isTaskLoading, setIsTaskLoading] = useState(false);
  const openTask = taskDetail?.task ?? null;
  const comments = useMemo(
    () => taskDetail?.comments ?? [],
    [taskDetail?.comments],
  );
  // Guards against an earlier fetch resolving after a faster later one.
  const taskRequestRef = useRef(0);

  // Semantic-search indexing for the open task. Triggered by hand, never on
  // save, so the button is the only thing that spends an API call.
  const [isEmbedding, setIsEmbedding] = useState(false);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const embedding = taskDetail?.embedding ?? null;

  // Share: the deep link is just the current URL, which already carries
  // ?taskId. Flips to a confirmation for a beat, the same as the other
  // copy-link controls in the app.
  const [isLinkCopied, setIsLinkCopied] = useState(false);

  // Mobile only: the detail and comment panes sit side by side from `md` up,
  // but a phone has room for one at a time, so a bottom tab bar swaps them.
  // Ignored entirely at desktop widths, where both panes are always shown.
  const [mobilePane, setMobilePane] = useState<"details" | "comments">(
    "details",
  );

  // Assignable people. Loaded once for the board rather than per task modal.
  const [members, setMembers] = useState<ProjectMember[]>([]);
  // Which body the task modal is showing, and which one — if any — is open for
  // editing rather than being read.
  const [activeBody, setActiveBody] = useState<TaskBodyKey>("description");
  const [editingBody, setEditingBody] = useState<TaskBodyKey | null>(null);
  // Opening another task starts on its description, in read mode: the tab the
  // last task was left on says nothing about this one. Adjusted during render
  // rather than in an effect, so the previous task's tab is never painted.
  const [bodyTaskId, setBodyTaskId] = useState<string | null>(null);
  if (taskDetail && bodyTaskId !== taskDetail.task.id) {
    setBodyTaskId(taskDetail.task.id);
    setActiveBody("description");
    setEditingBody(null);
  }
  // The project's repositories, so a task's branch can link to it on GitHub.
  const [repositories, setRepositories] = useState<ProjectRepository[]>([]);
  // Every task in the project — a blocker may live on another board, so this
  // cannot be built from the board that is open.
  const [projectTasks, setProjectTasks] = useState<ProjectTaskOption[]>([]);
  const [isSavingAttribute, setIsSavingAttribute] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { user } = useAuth();
  const commentsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    commentsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [comments]);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  // Held per task rather than as a flag: the run outlives the modal, and its
  // answer must not surface under whatever task is open by the time it lands.
  const [awaitingAiOnTaskId, setAwaitingAiOnTaskId] = useState<string | null>(
    null,
  );
  const [aiReplyError, setAiReplyError] = useState<string | null>(null);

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

  // Unsaved body edits, flushed when the modal closes or navigates away. Both
  // tabs write here: they belong to one task and go out in one PATCH, so
  // switching tabs never needs a save of its own.
  const pendingBodies = useRef<{
    taskId: string;
    description?: { markdown: string; json: unknown[] };
    technical?: { markdown: string; json: unknown[] };
  } | null>(null);

  /** Records an edit from one of the body editors, keyed to the open task. */
  const stageBody = useCallback(
    (
      taskId: string,
      field: "description" | "technical",
      body: { markdown: string; json: unknown[] } | null,
    ) => {
      const current =
        pendingBodies.current?.taskId === taskId
          ? pendingBodies.current
          : { taskId };
      const next = { ...current, [field]: body ?? undefined };
      // Both editors back to unedited: drop the entry so the flush is a no-op.
      pendingBodies.current = next.description || next.technical ? next : null;
    },
    [],
  );

  const flushBodies = useCallback(async () => {
    const pending = pendingBodies.current;
    pendingBodies.current = null;
    if (!pending) return;
    try {
      await api.projects.updateKanbanTask(projectId, boardId, pending.taskId, {
        // Sent even when empty: a body cleared in the editor has to clear on
        // the server too, and the markdown must not drift from the block
        // document it is derived from. Only edited fields are sent, so an
        // untouched tab is left exactly as it was.
        ...(pending.description && {
          description: pending.description.markdown.trim(),
          descriptionJson: pending.description.json,
        }),
        ...(pending.technical && {
          technicalNotes: pending.technical.markdown.trim(),
          technicalNotesJson: pending.technical.json,
        }),
      });
      await loadBoard();
    } catch {
      // body autosave stays non-blocking
    }
  }, [projectId, boardId, loadBoard]);

  /** Switches body tabs, landing the edit the one being left is holding. */
  const selectBody = useCallback(
    (next: TaskBodyKey) => {
      setActiveBody(next);
      setEditingBody(null);
      void flushBodies();
    },
    [flushBodies],
  );

  /** Saves one or more task attributes (assignee, deadline, …) immediately. */
  const saveTaskFields = useCallback(
    async (fields: {
      assigneeUserId?: string | null;
      dueDate?: string | null;
      branch?: string | null;
      blockedByTaskId?: string | null;
    }) => {
      const task = taskDetail?.task;
      if (!task) return;
      // Land any unsaved body edit first, so reloading the task below can't
      // show a description older than what is on screen.
      await flushBodies();
      setIsSavingAttribute(true);
      try {
        const updated = await api.projects.updateKanbanTask(
          projectId,
          boardId,
          task.id,
          fields,
        );
        setTaskDetail((current) =>
          current && current.task.id === updated.id
            ? { ...current, task: updated }
            : current,
        );
        await loadBoard();
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : "Failed to update the task",
        );
      } finally {
        setIsSavingAttribute(false);
      }
    },
    [taskDetail, projectId, boardId, loadBoard, flushBodies],
  );

  /**
   * Index the open task for semantic search. Flushes any open editor first so
   * what gets embedded is what is on screen, not the last saved version.
   */
  const handleEmbedTask = useCallback(async () => {
    const task = taskDetail?.task;
    if (!task) return;
    await flushBodies();
    setIsEmbedding(true);
    setEmbedError(null);
    try {
      const state = await api.projects.embedKanbanTask(
        projectId,
        boardId,
        task.id,
      );
      // Guarded the same way as saveTaskFields: a slow response must not land
      // on whichever task the user has since opened.
      setTaskDetail((current) =>
        current && current.task.id === task.id
          ? { ...current, embedding: state }
          : current,
      );
      if (state.status === "failed") setEmbedError(state.error);
    } catch (err) {
      // The page-level Alert sits behind a 90vh modal, so this has to surface
      // inside the modal itself.
      setEmbedError(
        err instanceof Error ? err.message : "Failed to index the task",
      );
    } finally {
      setIsEmbedding(false);
    }
  }, [taskDetail, projectId, boardId, flushBodies]);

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

  /** State only — the URL drives this, so it must never write back to it. */
  const loadTask = useCallback(
    async (taskId: string) => {
      const requestId = ++taskRequestRef.current;
      setOpenTaskId(taskId);
      setTaskDetail(null);
      setIsTaskLoading(true);
      setFormError(null);
      setEmbedError(null);
      setIsLinkCopied(false);
      // A new task opens on its details, the same as the body tabs do.
      setMobilePane("details");
      try {
        const detail = await api.projects.getKanbanTask(
          projectId,
          boardId,
          taskId,
        );
        if (taskRequestRef.current === requestId) setTaskDetail(detail);
      } catch (err) {
        if (taskRequestRef.current === requestId) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load task",
          );
          // Drops the unloadable id from the URL, which closes the modal
          // through the sync effect below.
          setTaskIdInUrl(null, "replace");
        }
      } finally {
        if (taskRequestRef.current === requestId) setIsTaskLoading(false);
      }
    },
    [projectId, boardId, setTaskIdInUrl],
  );

  // Pushed, not replaced: each task the user opens gets its own history entry,
  // so Back walks from a subtask up to the parent it was opened from.
  const openTaskById = useCallback(
    (taskId: string) => {
      void flushBodies();
      setTaskIdInUrl(taskId, "push");
    },
    [flushBodies, setTaskIdInUrl],
  );

  // Replaced: closing shouldn't leave an entry that Back would reopen.
  const closeTask = useCallback(() => {
    void flushBodies();
    setTaskIdInUrl(null, "replace");
  }, [flushBodies, setTaskIdInUrl]);

  // Built from the open task rather than read off window.location: the URL is
  // a render behind while the router settles, and sharing the previous task's
  // link is worse than sharing none.
  const handleShareTask = useCallback(async () => {
    if (!openTaskId) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("taskId", openTaskId);
    const url = `${window.location.origin}${pathname}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      setIsLinkCopied(true);
      setTimeout(() => setIsLinkCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (e.g. a non-secure origin). The same link is
      // in the address bar, so there is nothing to recover here.
    }
  }, [openTaskId, pathname, searchParams]);

  // The URL is the single source of truth for which task is open, so Back and
  // Forward move between tasks instead of only in and out of the board.
  const urlTaskId = searchParams.get("taskId");
  useEffect(() => {
    if (urlTaskId === openTaskId) return;
    if (urlTaskId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void loadTask(urlTaskId);
    } else {
      taskRequestRef.current += 1;
      setOpenTaskId(null);
      setTaskDetail(null);
      setIsTaskLoading(false);
      setFormError(null);
    }
  }, [urlTaskId, openTaskId, loadTask]);

  const refreshTaskDetail = useCallback(
    async (taskId: string) => {
      const detail = await api.projects.getKanbanTask(
        projectId,
        boardId,
        taskId,
      );
      setTaskDetail((prev) => (prev?.task.id === taskId ? detail : prev));
    },
    [projectId, boardId],
  );

  const handleCreateSubtask = useCallback(
    async (title: string) => {
      if (!openTask) return;
      try {
        await api.projects.createKanbanTask(projectId, boardId, {
          columnId: openTask.columnId,
          parentTaskId: openTask.id,
          title,
        });
        await Promise.all([refreshTaskDetail(openTask.id), loadBoard()]);
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : "Failed to add subtask",
        );
      }
    },
    [projectId, boardId, openTask, refreshTaskDetail, loadBoard],
  );

  const handleDeleteSubtask = useCallback(
    async (subtaskId: string) => {
      if (!openTask) return;
      try {
        await api.projects.removeKanbanTask(projectId, boardId, subtaskId);
        await Promise.all([refreshTaskDetail(openTask.id), loadBoard()]);
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : "Failed to delete subtask",
        );
      }
    },
    [projectId, boardId, openTask, refreshTaskDetail, loadBoard],
  );

  const handleReorderSubtask = useCallback(
    (fromIndex: number, toIndex: number) => {
      const parentId = openTask?.id;
      const current = taskDetail?.subtasks;
      if (!parentId || !current || fromIndex === toIndex) return;
      const moved = current[fromIndex];
      if (!moved) return;

      const reordered = current.filter((_, i) => i !== fromIndex);
      reordered.splice(toIndex, 0, moved);
      const position = positionBetween(
        reordered[toIndex - 1]?.position,
        reordered[toIndex + 1]?.position,
      );

      // Painted before the round trip, or the row snaps back under the cursor.
      setTaskDetail((prev) =>
        prev?.task.id === parentId
          ? {
              ...prev,
              subtasks: reordered.map((t) =>
                t.id === moved.id ? { ...t, position } : t,
              ),
            }
          : prev,
      );

      // The subtask keeps its column: only its rank among its siblings moves.
      api.projects
        .moveKanbanTask(projectId, boardId, moved.id, {
          columnId: moved.columnId,
          position,
        })
        .catch(async (err: unknown) => {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to reorder subtask",
          );
          await refreshTaskDetail(parentId);
        });
    },
    [projectId, boardId, openTask, taskDetail, refreshTaskDetail],
  );

  const handleAddComment = useCallback(
    async (content: string) => {
      if (!openTask) return;
      const taskId = openTask.id;
      setIsSubmittingComment(true);
      try {
        const comment = await api.projects.createKanbanComment(
          projectId,
          boardId,
          taskId,
          { content },
        );
        setTaskDetail((prev) =>
          prev?.task.id === taskId
            ? { ...prev, comments: [...prev.comments, comment] }
            : prev,
        );
      } finally {
        setIsSubmittingComment(false);
      }

      // The mention is the whole trigger: without one the AI never reads the
      // thread. The check is repeated on the server, which is what decides.
      if (!mentionsAi(content)) return;

      setAiReplyError(null);
      setAwaitingAiOnTaskId(taskId);
      try {
        const reply = await api.projects.requestKanbanAiReply(
          projectId,
          boardId,
          taskId,
        );
        setTaskDetail((prev) =>
          prev?.task.id === taskId
            ? { ...prev, comments: [...prev.comments, reply] }
            : prev,
        );
      } catch (err) {
        setAiReplyError(
          err instanceof Error ? err.message : "The AI could not reply.",
        );
      } finally {
        setAwaitingAiOnTaskId((current) =>
          current === taskId ? null : current,
        );
      }
    },
    [projectId, boardId, openTask],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      if (!openTask) return;
      const taskId = openTask.id;
      try {
        await api.projects.removeKanbanComment(
          projectId,
          boardId,
          taskId,
          commentId,
        );
        setTaskDetail((prev) =>
          prev?.task.id === taskId
            ? {
                ...prev,
                comments: prev.comments.filter((c) => c.id !== commentId),
              }
            : prev,
        );
      } catch {
        // silently fail
      }
    },
    [projectId, boardId, openTask],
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

      const sourceTasks = sourceColumn.tasks.filter(
        (t) => t.id !== draggableId,
      );
      const destTasks =
        sourceColumn.id === destColumn.id ? sourceTasks : [...destColumn.tasks];
      const newPosition = positionBetween(
        destTasks[destination.index - 1]?.position,
        destTasks[destination.index]?.position,
      );
      const movedTask = {
        ...task,
        columnId: destColumn.id,
        position: newPosition,
      };
      destTasks.splice(destination.index, 0, movedTask);

      setBoard({
        ...board,
        columns: board.columns.map((col) => {
          if (col.id === destColumn.id) return { ...col, tasks: destTasks };
          if (col.id === sourceColumn.id) return { ...col, tasks: sourceTasks };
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
    [board, projectId, boardId, revertOnError],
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

  const handleCreateTask = async () => {
    if (!taskColumn) return;
    if (!taskTitle.trim()) {
      setFormError("Please enter a task title.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      // Creation only captures a title; the body is written in the detail
      // modal, which opens on the new task as soon as it exists.
      const created = await api.projects.createKanbanTask(projectId, boardId, {
        columnId: taskColumn.id,
        title: taskTitle.trim(),
      });
      await loadBoard();
      setTaskColumn(null);
      openTaskById(created.id);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create task",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!board) {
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

  const ancestors = taskDetail?.ancestors ?? [];
  const parentTask = ancestors.length ? ancestors[ancestors.length - 1] : null;

  // Nothing is shown for a task that has never been indexed — the button
  // already reads "Embed", so a chip would only repeat it.
  const embeddingChip = !embedding
    ? null
    : embedding.status === "failed"
      ? {
          // Not "not indexed": a failed *re*-embed leaves the previous index in
          // place and still searchable, so the honest claim is that the last
          // attempt failed.
          color: "danger" as const,
          label: "Index failed",
          title: embedding.error ?? "The last indexing attempt failed",
        }
      : embedding.isStale
        ? {
            color: "warning" as const,
            label: "Stale",
            title:
              "This task changed after it was indexed. Re-embed to bring search up to date.",
          }
        : embedding.status === "ready"
          ? {
              color: "success" as const,
              label: "Indexed",
              title: `${embedding.chunkCount} passage${
                embedding.chunkCount === 1 ? "" : "s"
              } searchable`,
            }
          : {
              color: "default" as const,
              label: "Indexing…",
              title: "Indexing in progress",
            };

  return (
    <div className="flex h-full flex-col gap-4">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={`/projects/${projectId}/kanban`}
            className="mb-1 inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            All boards
          </Link>
          <h1 className="truncate text-2xl font-semibold text-foreground">
            {board.name}
          </h1>
          {board.description && (
            <p className="mt-1 text-sm text-muted">{board.description}</p>
          )}
        </div>
        <Button
          variant="secondary"
          className="shrink-0 gap-1.5"
          onPress={() => {
            setColumnName("");
            setFormError(null);
            setIsAddColumnOpen(true);
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          Add Column
        </Button>
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <DragDropContext onDragEnd={handleDragEnd}>
        <Droppable droppableId="board" direction="horizontal" type="COLUMN">
          {(provided) => (
            <div
              ref={provided.innerRef}
              {...provided.droppableProps}
              className="flex flex-1 items-start gap-4 overflow-x-auto pb-4"
            >
              {board.columns.map((column, columnIndex) => (
                <Draggable
                  key={column.id}
                  draggableId={column.id}
                  index={columnIndex}
                >
                  {(colProvided) => (
                    <div
                      ref={colProvided.innerRef}
                      {...colProvided.draggableProps}
                      className="max-h-full"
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
                                  onPress={() => setColumnToDelete(column)}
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
                                onPress={() => {
                                  setTaskTitle("");
                                  setFormError(null);
                                  setTaskColumn(column);
                                }}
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
                                        hasDescription={!!task.description}
                                        subtaskCount={task.subtaskCount ?? 0}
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

      <Modal.Backdrop
        isOpen={!!taskColumn}
        onOpenChange={(open) => {
          if (!open) {
            setTaskColumn(null);
            setFormError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          {/* A single title field — the body is written in the detail modal. */}
          <Modal.Dialog className="!w-[32rem] !max-w-[90vw] !p-0">
            <Modal.CloseTrigger className="!top-3" />
            <Modal.Header className="border-b border-border px-6 py-4 !mb-0">
              <nav className="flex items-center gap-1.5 text-xs text-muted">
                <span>{projectName || "Project"}</span>
                <span className="text-[10px]">&rsaquo;</span>
                <span>{board?.name ?? "Board"}</span>
                <span className="text-[10px]">&rsaquo;</span>
                <span className="text-foreground">{taskColumn?.name}</span>
              </nav>
              <Modal.Heading className="sr-only">
                New task in {taskColumn?.name}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex-1 overflow-hidden !p-0 !m-0 -mt-px">
              <div className="flex flex-col gap-4 p-6">
                <TextField
                  fullWidth
                  name="taskTitle"
                  value={taskTitle}
                  onChange={(value) => {
                    setTaskTitle(value);
                    if (formError) setFormError(null);
                  }}
                  isInvalid={!!formError}
                >
                  <Label>Title</Label>
                  <Input
                    placeholder="What needs to be done?"
                    className="border border-border"
                    autoComplete="off"
                    autoFocus
                    onKeyDown={(event) => {
                      // The only field in the form, so Enter should submit it.
                      if (event.key === "Enter" && !submitting) {
                        event.preventDefault();
                        void handleCreateTask();
                      }
                    }}
                  />
                  {formError && <FieldError>{formError}</FieldError>}
                </TextField>
              </div>
            </Modal.Body>
            <Modal.Footer className="px-6 pb-6 pt-4">
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={handleCreateTask}
              >
                {submitting ? "Creating..." : "Create Task"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!openTaskId}
        onOpenChange={(open) => {
          if (!open) closeTask();
        }}
      >
        {/* The container's own gutter is what insets the dialog, so it has to
            go too for the sheet to reach the edges. */}
        <Modal.Container placement="center" className="max-md:!p-0">
          {/* Edge to edge on a phone: a 90vw sheet wastes the only axis that
              is scarce there. Desktop keeps the inset dialog. */}
          <Modal.Dialog className="!w-[90vw] !h-[90vh] !max-w-[90vw] !p-0 max-md:!h-[100dvh] max-md:!max-h-[100dvh] max-md:!w-screen max-md:!max-w-none max-md:!rounded-none">
            <Modal.CloseTrigger className="!top-3" />
            <Modal.Header className="border-b border-border px-4 py-3 !mb-0 md:px-6 md:py-4">
              {/* One row on desktop. On mobile the breadcrumb and the actions
                  each get their own, so neither has to wrap around the other. */}
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
                {/* Sized to 1rem — the `text-xs` line-height beside it — so
                    the caret can't grow the header. */}
                {parentTask && (
                  <button
                    type="button"
                    aria-label={`Back to parent task ${parentTask.title}`}
                    title={`Back to ${parentTask.title}`}
                    onClick={() => openTaskById(parentTask.id)}
                    className="-ml-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-default hover:text-foreground"
                  >
                    <ChevronLeftIcon aria-hidden="true" className="size-3" />
                  </button>
                )}
                {/* `pr-8` clears the close trigger, which floats over the
                    header — on mobile this row is the one sitting under it. */}
                <nav className="flex min-w-0 flex-wrap items-center gap-1.5 pr-8 text-xs text-muted md:pr-0">
                  {/* The project and board names are the two crumbs a phone
                      can spare: the screen they were reached from. Dropping
                      them keeps the reference and title on one line. */}
                  <span className="hidden md:inline">
                    {projectName || "Project"}
                  </span>
                  <span className="hidden text-[10px] md:inline">&rsaquo;</span>
                  <span className="hidden md:inline">
                    {board?.name ?? "Board"}
                  </span>
                  {ancestors.map((ancestor, index) => (
                    <span
                      key={ancestor.id}
                      className="flex items-center gap-1.5"
                    >
                      {/* The board crumb it would follow is hidden on mobile,
                          so the leading separator goes with it. */}
                      <span
                        className={`text-[10px] ${index === 0 ? "hidden md:inline" : ""}`}
                      >
                        &rsaquo;
                      </span>
                      <button
                        type="button"
                        onClick={() => openTaskById(ancestor.id)}
                        className="max-w-[16rem] truncate transition-colors hover:text-foreground hover:underline"
                      >
                        {ancestor.title}
                      </button>
                    </span>
                  ))}
                  <span
                    className={`text-[10px] ${ancestors.length === 0 ? "hidden md:inline" : ""}`}
                  >
                    &rsaquo;
                  </span>
                  {/* The reference is what gets quoted in a branch name or a
                      commit message, so it sits where it can be copied. */}
                  {!!openTask?.reference && (
                    <span className="shrink-0 rounded bg-default px-1.5 py-0.5 font-mono text-[10px] tracking-tight text-muted">
                      {openTask.reference}
                    </span>
                  )}
                  <span className="truncate text-foreground">
                    {openTask?.title ?? "Loading…"}
                  </span>
                </nav>
                {/* Right-hand action cluster. `pr-8` keeps it clear of the
                    close trigger, which floats over the header. */}
                {taskDetail && (
                  <div className="flex shrink-0 items-center gap-2 md:ml-auto md:pr-8">
                    {embeddingChip && (
                      <Chip
                        color={embeddingChip.color}
                        size="sm"
                        variant="soft"
                        title={embeddingChip.title}
                      >
                        {embeddingChip.label}
                      </Chip>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1.5 text-xs text-muted"
                      aria-label={
                        isLinkCopied ? "Link copied" : "Copy link to this task"
                      }
                      onPress={handleShareTask}
                    >
                      {isLinkCopied ? (
                        <CheckIcon aria-hidden="true" className="size-3.5" />
                      ) : (
                        <ShareIcon aria-hidden="true" className="size-3.5" />
                      )}
                      {isLinkCopied ? "Copied" : "Share"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="gap-1.5 text-xs text-muted"
                      isPending={isEmbedding}
                      onPress={handleEmbedTask}
                    >
                      {({ isPending }: { isPending: boolean }) => (
                        <>
                          {isPending ? (
                            <Spinner color="current" size="sm" />
                          ) : (
                            <CircleStackIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          )}
                          {isPending
                            ? "Indexing…"
                            : embedding
                              ? "Re-embed"
                              : "Embed"}
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>
              {embedError && (
                <p className="rounded-lg border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
                  {embedError}
                </p>
              )}
            </Modal.Header>
            <div className="relative flex-1 min-h-0 overflow-hidden">
              <Modal.Body className="flex-1 overflow-hidden !p-0 !m-0 -mt-px h-full">
                {isTaskLoading || !taskDetail ? (
                  <div className="flex h-full items-center justify-center">
                    <Spinner size="lg" />
                  </div>
                ) : (
                  <div className="grid h-full grid-cols-1 gap-6 md:grid-cols-12">
                    {/* Hidden, never unmounted: the body editors hold the
                        unsaved edit, and a remount would rehydrate them from
                        the server's stale copy. */}
                    <div
                      className={`flex flex-col overflow-y-auto md:col-span-7 p-4 md:p-6 ${
                        mobilePane === "details" ? "" : "max-md:hidden"
                      }`}
                    >
                      <TaskAttributes
                        projectId={projectId}
                        taskId={taskDetail.task.id}
                        members={members}
                        assigneeUserId={taskDetail.task.assigneeUserId}
                        onAssigneeChange={(userId) =>
                          saveTaskFields({ assigneeUserId: userId })
                        }
                        dueDate={taskDetail.task.dueDate}
                        onDueDateChange={(dueDate) =>
                          saveTaskFields({ dueDate })
                        }
                        branch={taskDetail.task.branch}
                        repositories={repositories}
                        blockedBy={taskDetail.task.blockedBy}
                        projectTasks={projectTasks}
                        onBlockedByChange={(blockedByTaskId) =>
                          saveTaskFields({ blockedByTaskId })
                        }
                        isDisabled={isSavingAttribute}
                      />
                      {/* Two bodies, one at a time: the requirements a
                          stakeholder reads, and the notes the implementer
                          needs. */}
                      <div className="flex items-end justify-between gap-2 border-b border-border md:gap-4">
                        {/* Scrolls rather than wraps: two full labels plus the
                            Edit control do not fit a phone, and a wrapped tab
                            row reads as two unrelated rows. */}
                        <div
                          role="tablist"
                          aria-label="Task content"
                          className="flex min-w-0 flex-nowrap overflow-x-auto"
                        >
                          <BodyTab
                            id="description"
                            label="Business Requirements"
                            shortLabel="Business"
                            icon={
                              <Bars3BottomLeftIcon
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            }
                            activeBody={activeBody}
                            onSelect={selectBody}
                          />
                          <BodyTab
                            id="technical"
                            label="Technical Details"
                            shortLabel="Technical"
                            icon={
                              <CodeBracketIcon
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            }
                            activeBody={activeBody}
                            onSelect={selectBody}
                          />
                        </div>
                        {editingBody === activeBody ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mb-1 shrink-0 gap-1.5 text-xs"
                            onPress={() => {
                              setEditingBody(null);
                              flushBodies();
                            }}
                          >
                            <CheckIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                            Done
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mb-1 shrink-0 gap-1.5 text-xs text-muted"
                            onPress={() => setEditingBody(activeBody)}
                          >
                            <PencilSquareIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                            Edit
                          </Button>
                        )}
                      </div>
                      {/* Hidden rather than unmounted: unmounting an editor
                          would lose the edit it is holding and rehydrate from
                          the stale server copy on the way back. */}
                      <div
                        className={
                          activeBody === "description" ? "pt-4" : "hidden"
                        }
                      >
                        {/* Keyed per task: the editor inside holds a
                              document, and another task's is not it. */}
                        <TaskBody
                          key={taskDetail.task.id}
                          initialMarkdown={taskDetail.task.description}
                          initialJson={taskDetail.task.descriptionJson}
                          isEditing={editingBody === "description"}
                          onRequestEdit={() => setEditingBody("description")}
                          emptyLabel="No description yet — click to add one."
                          onChange={(markdown, json) => {
                            const task = taskDetail.task;
                            // Markdown alone can't tell an edit apart:
                            // adding a video or file leaves it
                            // byte-identical.
                            const unchanged =
                              markdown === (task.description ?? "") &&
                              JSON.stringify(json) ===
                                JSON.stringify(task.descriptionJson ?? null);
                            stageBody(
                              task.id,
                              "description",
                              unchanged ? null : { markdown, json },
                            );
                          }}
                        />
                      </div>
                      <div
                        className={
                          activeBody === "technical" ? "pt-4" : "hidden"
                        }
                      >
                        <p className="mb-3 text-xs text-muted">
                          Notes for whoever builds this — paths, existing
                          pieces, constraints. Kept out of the description so
                          the requirements stay readable.
                        </p>
                        <TaskBody
                          key={taskDetail.task.id}
                          initialMarkdown={taskDetail.task.technicalNotes}
                          initialJson={taskDetail.task.technicalNotesJson}
                          isEditing={editingBody === "technical"}
                          onRequestEdit={() => setEditingBody("technical")}
                          emptyLabel="No technical notes yet — click to add some."
                          onChange={(markdown, json) => {
                            const task = taskDetail.task;
                            const unchanged =
                              markdown === (task.technicalNotes ?? "") &&
                              JSON.stringify(json) ===
                                JSON.stringify(task.technicalNotesJson ?? null);
                            stageBody(
                              task.id,
                              "technical",
                              unchanged ? null : { markdown, json },
                            );
                          }}
                        />
                      </div>
                      {/* Nesting is one level deep, so subtasks have none. */}
                      {!taskDetail.task.parentTaskId && (
                        <KanbanSubtaskList
                          subtasks={taskDetail.subtasks}
                          onOpen={openTaskById}
                          onCreate={handleCreateSubtask}
                          onDelete={handleDeleteSubtask}
                          onReorder={handleReorderSubtask}
                        />
                      )}
                    </div>
                    <div
                      className={`flex flex-col overflow-hidden md:col-span-5 md:border-l md:border-border px-4 py-4 md:py-6 md:pl-6 md:pr-6 ${
                        mobilePane === "comments" ? "" : "max-md:hidden"
                      }`}
                    >
                      <div className="min-h-0 flex-1 overflow-y-auto">
                        <KanbanCommentList
                          comments={comments}
                          currentUserId={user?.id ?? ""}
                          onDelete={handleDeleteComment}
                        />
                        {awaitingAiOnTaskId === taskDetail.task.id && (
                          <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-border bg-surface p-3 text-xs text-muted">
                            <SparklesIcon
                              aria-hidden="true"
                              className="size-4 shrink-0 animate-pulse text-accent"
                            />
                            Reading the code on{" "}
                            {taskDetail.task.branch ? (
                              <code className="font-mono">
                                {taskDetail.task.branch}
                              </code>
                            ) : (
                              "the default branch"
                            )}
                            …
                          </div>
                        )}
                        {aiReplyError && (
                          <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                            {aiReplyError}
                          </p>
                        )}
                        <div ref={commentsEndRef} />
                      </div>
                      <div className="shrink-0 pt-4">
                        <KanbanCommentInput
                          onSubmit={handleAddComment}
                          submitting={isSubmittingComment}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </Modal.Body>
            </div>
            {/* Mobile pane switcher. Sits outside the scroll area so it stays
                reachable, and only exists below `md`, where the two panes
                can't share the screen. */}
            {taskDetail && (
              <div
                role="tablist"
                aria-label="Task panes"
                className="flex shrink-0 border-t border-border bg-surface md:hidden"
              >
                <MobilePaneTab
                  id="details"
                  label="Details"
                  icon={
                    <Bars3BottomLeftIcon
                      aria-hidden="true"
                      className="size-4"
                    />
                  }
                  activePane={mobilePane}
                  onSelect={setMobilePane}
                />
                <MobilePaneTab
                  id="comments"
                  label="Comments"
                  count={comments.length}
                  icon={
                    <ChatBubbleLeftRightIcon
                      aria-hidden="true"
                      className="size-4"
                    />
                  }
                  activePane={mobilePane}
                  onSelect={setMobilePane}
                />
              </div>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
