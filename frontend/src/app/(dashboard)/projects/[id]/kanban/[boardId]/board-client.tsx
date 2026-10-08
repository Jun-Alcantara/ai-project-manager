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
  AlertDialog,
  Button,
  Chip,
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
  Bars3BottomLeftIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CircleStackIcon,
  ClipboardDocumentCheckIcon,
  CodeBracketIcon,
  Cog6ToothIcon,
  PencilIcon,
  PencilSquareIcon,
  PlusIcon,
  ShareIcon,
  SparklesIcon,
  Squares2X2Icon,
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
  type KanbanTaskDetail,
  type ProjectMember,
  type ProjectRepository,
  type ProjectTaskOption,
} from "@/lib/api";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { KanbanSubtaskList } from "@/components/kanban/subtask-list";
import { EditableTaskTitle } from "@/components/kanban/task-title";
import { CreateTaskModal } from "@/components/kanban/create-task-modal";
import {
  KanbanCommentList,
  toThreads,
} from "@/components/kanban/comment-list";
import { KanbanCommentThread } from "@/components/kanban/comment-thread";
import {
  KanbanCommentComposer,
  type ComposerValue,
} from "@/components/kanban/comment-composer";
import { TaskBody } from "@/components/kanban/task-body";
import { TaskAttributes } from "@/components/kanban/task-attributes";
import { KanbanTaskListView } from "@/components/kanban/task-list-view";
import { KanbanViewControls } from "@/components/kanban/view-controls";
import { KanbanAssigneeFilter } from "@/components/kanban/assignee-filter";
import { ManageTagsModal } from "@/components/kanban/manage-tags-modal";
import { useAuth } from "@/contexts/auth-context";
import { MentionSourcesProvider } from "@/contexts/mention-sources-context";
import { mentionsAi } from "@/lib/mentions";
import {
  DEFAULT_BOARD_VIEW,
  DEFAULT_TASK_GROUP_BY,
  filterBoardByAssignees,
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
  | { type: "ai.started"; taskId: string; rootCommentId: string | null }
  | { type: "ai.finished"; taskId: string; rootCommentId: string | null };

/** Where an unsent comment is parked while its card is closed. */
function draftKey(taskId: string): string {
  return `kanban-comment-draft:${taskId}`;
}

/**
 * The "an answer is coming" strip.
 *
 * Rendered wherever the answer is bound to land — at the foot of the card's
 * list, or inside the thread that asked. It used to live only in the list,
 * which meant asking `@ai` inside a conversation put the spinner on a screen
 * you had to navigate away from the conversation to see.
 */
function AiThinking({ branch }: { branch: string | null }) {
  return (
    <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-border bg-surface p-3 text-xs text-muted">
      <SparklesIcon
        aria-hidden="true"
        className="size-4 shrink-0 animate-pulse text-accent"
      />
      Reading the code on{" "}
      {branch ? <code className="font-mono">{branch}</code> : "the default branch"}
      …
    </div>
  );
}

function readDraft(taskId: string): unknown[] | null {
  try {
    const raw = localStorage.getItem(draftKey(taskId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * How close to the bottom still counts as "reading the newest message". A
 * reader who has scrolled up to older comments should not be yanked back down
 * when a new one arrives.
 */
const AUTOSCROLL_SLACK_PX = 80;

function positionBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) / 2;
  if (after === undefined) return before + POSITION_STEP;
  return (before + after) / 2;
}

type ColumnWithTasks = KanbanColumn & { tasks: KanbanTask[] };

/** The three bodies a task has, and the key each one is addressed by. */
type TaskBodyKey = "description" | "technical" | "acceptance";

/**
 * The tabs over a task body, in the order the card shows them: what is wanted,
 * how it gets built, and how anyone can tell it is done. Each one names the
 * pair of task fields it reads and writes, so the tab row, the editors and the
 * save below all stay in step from one list.
 */
const TASK_BODIES: {
  id: TaskBodyKey;
  label: string;
  /** Mobile stand-in. The tabs plus the Edit control do not fit a phone at
   *  full length, and a clipped label is worse than a shorter one. */
  shortLabel: string;
  icon: typeof Bars3BottomLeftIcon;
  markdownField: "description" | "technicalNotes" | "acceptanceCriteria";
  jsonField:
    | "descriptionJson"
    | "technicalNotesJson"
    | "acceptanceCriteriaJson";
  emptyLabel: string;
  /** One line above the editor, where the tab's name is not the whole story. */
  hint?: string;
}[] = [
  {
    id: "description",
    label: "Business Requirements",
    shortLabel: "Business",
    icon: Bars3BottomLeftIcon,
    markdownField: "description",
    jsonField: "descriptionJson",
    emptyLabel: "No description yet — click to add one.",
  },
  {
    id: "technical",
    label: "Technical Details",
    shortLabel: "Technical",
    icon: CodeBracketIcon,
    markdownField: "technicalNotes",
    jsonField: "technicalNotesJson",
    emptyLabel: "No technical notes yet — click to add some.",
    hint: "Notes for whoever builds this — paths, existing pieces, constraints. Kept out of the description so the requirements stay readable.",
  },
  {
    id: "acceptance",
    label: "Acceptance Criteria",
    shortLabel: "Acceptance",
    icon: ClipboardDocumentCheckIcon,
    markdownField: "acceptanceCriteria",
    jsonField: "acceptanceCriteriaJson",
    emptyLabel: "No acceptance criteria yet — click to add some.",
    hint: "What has to be true before this is done. A checklist reads best — the boxes stay tickable here and in every agent that reads the card.",
  },
];

/** Everything the tab strip switches between — the bodies, plus the subtasks,
 *  which are a list rather than a document and so are never edited in place. */
type TaskTabKey = TaskBodyKey | "subtasks";

/**
 * One tab over a task body. An underline rather than a filled pill: the tabs
 * sit directly above the document they switch, and a pill competes with it.
 */
function BodyTab({
  id,
  label,
  shortLabel,
  icon,
  count,
  activeBody,
  onSelect,
}: {
  id: TaskTabKey;
  label: string;
  shortLabel: string;
  icon: ReactNode;
  /** Shown beside the label when non-zero — how many items the tab holds. */
  count?: number;
  activeBody: TaskTabKey;
  onSelect: (id: TaskTabKey) => void;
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
      {count !== undefined && count > 0 && (
        <span className="font-normal text-muted">{count}</span>
      )}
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

  const [taskColumn, setTaskColumn] = useState<ColumnWithTasks | null>(null);

  // Detail modal: openTaskId drives it open, taskDetail carries the loaded
  // content (task, comments, subtasks, ancestor chain for the breadcrumb).
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [taskDetail, setTaskDetail] = useState<KanbanTaskDetail | null>(null);
  const [isTaskLoading, setIsTaskLoading] = useState(false);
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
   * The open card's title, so closing can name it without the close effect
   * having to watch the whole task detail. Tracks edits — a card renamed while
   * it is open should be remembered under its new name.
   */
  const openTaskTitleRef = useRef("");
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
  // Which tab the task modal is showing, and which body — if any — is open for
  // editing rather than being read. Only the bodies can be edited, so the
  // subtasks tab never sets the second.
  const [activeBody, setActiveBody] = useState<TaskTabKey>("description");
  const [editingBody, setEditingBody] = useState<TaskBodyKey | null>(null);
  // Which tabs have been shown for the task on screen. An editor is built when
  // its tab is first opened rather than on every card open: a BlockNote view
  // costs real work to construct, and most cards are opened to read the
  // description and nothing else. Once built it stays mounted — it holds the
  // unsaved edit, which is why the panes below hide rather than unmount.
  const [openedBodies, setOpenedBodies] = useState<TaskBodyKey[]>([
    "description",
  ]);
  // Opening another task starts on its description, in read mode: the tab the
  // last task was left on says nothing about this one. Adjusted during render
  // rather than in an effect, so the previous task's tab is never painted.
  // The parent is tracked alongside the id for the one move that does say
  // something: stepping up from a subtask — by the caret, a crumb or browser
  // Back — lands on the list that subtask was opened from, rather than making
  // the walk back down two clicks every time.
  const [bodyTask, setBodyTask] = useState<{
    id: string;
    parentTaskId: string | null;
  } | null>(null);
  if (taskDetail && bodyTask?.id !== taskDetail.task.id) {
    const cameUpFromSubtask = bodyTask?.parentTaskId === taskDetail.task.id;
    setBodyTask({
      id: taskDetail.task.id,
      parentTaskId: taskDetail.task.parentTaskId,
    });
    setActiveBody(cameUpFromSubtask ? "subtasks" : "description");
    setEditingBody(null);
    setOpenedBodies(["description"]);
  }
  // The project's repositories, so a task's branch can link to it on GitHub.
  const [repositories, setRepositories] = useState<ProjectRepository[]>([]);
  // Every task in the project — a blocker may live on another board, so this
  // cannot be built from the board that is open.
  const [projectTasks, setProjectTasks] = useState<ProjectTaskOption[]>([]);
  const [isSavingAttribute, setIsSavingAttribute] = useState(false);

  // Deleting the open card. The failure message lives here rather than in
  // `globalError` for the same reason as `embedError`: the page Alert renders
  // on the board, behind a 90vh modal.
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeletingTask, setIsDeletingTask] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { user } = useAuth();
  const commentsEndRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // Sampled before the thread re-renders, because by the time the effect runs
  // the new comment is already in the DOM and has moved the bottom.
  const wasAtBottomRef = useRef(true);
  const lastScrolledTaskRef = useRef<string | null>(null);
  /**
   * Where the card's comment list was scrolled to at the moment a thread took
   * the column over, or null when there is nothing to put back.
   *
   * The list unmounts while a conversation is open, so its scroll position
   * goes with it — without this, coming back dropped the reader at the bottom
   * of a column they had scrolled halfway up.
   */
  const listScrollTopRef = useRef<number | null>(null);

  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  /**
   * The AI run in flight, if any.
   *
   * Held per task rather than as a flag: the run outlives the modal, and its
   * answer must not surface under whatever task is open by the time it lands.
   * `rootCommentId` is the thread the answer is bound for — an `@ai` asked
   * inside a conversation is answered inside it, so the spinner has to go
   * there rather than at the foot of the card.
   */
  const [awaitingAi, setAwaitingAi] = useState<{
    taskId: string;
    rootCommentId: string | null;
  } | null>(null);
  const [aiReplyError, setAiReplyError] = useState<string | null>(null);
  /**
   * The unsent comment for the open card, restored from localStorage. Held in
   * state as well so the composer remounts with it when the card is reopened.
   */
  const [draft, setDraft] = useState<unknown[] | null>(null);

  // Only an owner can take down a comment left by the AI or a coding agent.
  const isProjectOwner = useMemo(
    () =>
      members.some(
        (member) => member.userId === user?.id && member.role === "owner",
      ),
    [members, user?.id],
  );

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
  const pendingBodies = useRef<{
    taskId: string;
    edited: Partial<Record<TaskBodyKey, { markdown: string; json: unknown[] }>>;
  } | null>(null);

  /** Records an edit from one of the body editors, keyed to the open task. */
  const stageBody = useCallback(
    (
      taskId: string,
      field: TaskBodyKey,
      body: { markdown: string; json: unknown[] } | null,
    ) => {
      const edited =
        pendingBodies.current?.taskId === taskId
          ? { ...pendingBodies.current.edited }
          : {};
      if (body) edited[field] = body;
      else delete edited[field];
      // Every editor back to unedited: drop the entry so the flush is a no-op.
      pendingBodies.current = Object.keys(edited).length
        ? { taskId, edited }
        : null;
    },
    [],
  );

  const flushBodies = useCallback(async () => {
    const pending = pendingBodies.current;
    pendingBodies.current = null;
    if (!pending) return;
    // Sent even when empty: a body cleared in the editor has to clear on the
    // server too, and the markdown must not drift from the block document it is
    // derived from. Only edited fields go in, so an untouched tab is left
    // exactly as it was.
    const fields: Parameters<typeof api.projects.updateKanbanTask>[3] = {};
    for (const body of TASK_BODIES) {
      const staged = pending.edited[body.id];
      if (!staged) continue;
      fields[body.markdownField] = staged.markdown.trim();
      fields[body.jsonField] = staged.json;
    }
    try {
      await api.projects.updateKanbanTask(
        projectId,
        boardId,
        pending.taskId,
        fields,
      );
      await loadBoard();
    } catch {
      // body autosave stays non-blocking
    }
  }, [projectId, boardId, loadBoard]);

  /** Switches tabs, landing the edit the one being left is holding. */
  const selectBody = useCallback(
    (next: TaskTabKey) => {
      setActiveBody(next);
      // Only the bodies are built on first open — the subtasks tab has no
      // editor to defer, and nothing to remember having shown.
      if (next !== "subtasks") {
        setOpenedBodies((current) =>
          current.includes(next) ? current : [...current, next],
        );
      }
      setEditingBody(null);
      void flushBodies();
    },
    [flushBodies],
  );

  /**
   * Saves one or more task attributes (title, assignee, deadline, …)
   * immediately. Resolves true when the write landed — the rename control in
   * the header needs that answer, because the Alert this sets on failure
   * renders on the board, behind the modal.
   */
  const saveTaskFields = useCallback(
    async (fields: {
      title?: string;
      assigneeUserIds?: string[];
      dueDate?: string | null;
      branch?: string | null;
      blockedByTaskId?: string | null;
      tagIds?: string[];
    }): Promise<boolean> => {
      const task = taskDetail?.task;
      if (!task) return false;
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
        return true;
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : "Failed to update the task",
        );
        return false;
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

  /** State only — the URL drives this, so it must never write back to it. */
  const loadTask = useCallback(
    async (taskId: string) => {
      const requestId = ++taskRequestRef.current;
      setOpenTaskId(taskId);
      setTaskDetail(null);
      setIsTaskLoading(true);
      setFormError(null);
      setEmbedError(null);
      setAiReplyError(null);
      setDraft(readDraft(taskId));
      setIsLinkCopied(false);
      // A new task opens on its details, the same as the body tabs do.
      setMobilePane("details");
      try {
        const detail = await api.projects.getKanbanTask(
          projectId,
          boardId,
          taskId,
        );
        if (taskRequestRef.current === requestId) {
          setTaskDetail(detail);
          // A run started before this card was opened — possibly in another
          // window, possibly by someone else — still shows as in progress,
          // and in the thread it is answering into.
          setAwaitingAi(
            detail.aiReplyRunning
              ? { taskId, rootCommentId: detail.aiReplyThreadId }
              : null,
          );
        }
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

    // The long link, built from the open task rather than read off
    // window.location. Also the fallback: if the shortener is unreachable,
    // copying a working long link beats copying nothing.
    const params = new URLSearchParams(searchParams.toString());
    params.set("taskId", openTaskId);
    const longUrl = `${window.location.origin}${pathname}?${params.toString()}`;

    let url = longUrl;
    try {
      const link = await api.projects.createTaskShareLink(
        projectId,
        boardId,
        openTaskId,
      );
      url = link.url;
    } catch {
      // Falls back to longUrl.
    }

    try {
      await navigator.clipboard.writeText(url);
      setIsLinkCopied(true);
      setTimeout(() => setIsLinkCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (a non-secure origin, or Safari refusing a
      // write this long after the click). The long link is still in the
      // address bar, so there is nothing to recover here.
    }
  }, [openTaskId, pathname, searchParams, projectId, boardId]);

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
      void loadTask(urlTaskId);
    } else {
      taskRequestRef.current += 1;
      // openTaskId is the card on screen a moment ago — the one to remember.
      // A card closed before its detail arrived has no title yet, and a
      // shortcut with no name on it is not worth showing.
      setLastViewedTask(
        openTaskId && openTaskTitleRef.current
          ? { id: openTaskId, title: openTaskTitleRef.current }
          : null,
      );
      setOpenTaskId(null);
      setTaskDetail(null);
      setIsTaskLoading(false);
      setFormError(null);
      // Closing ends the trail the tab reset reads: opening a card from the
      // board again is a fresh open, not a step up from the subtask that was
      // on screen before.
      setBodyTask(null);
    }
  }, [urlTaskId, openTaskId, loadTask]);

  // Mirrors the open card's title into the ref the close path reads.
  useEffect(() => {
    openTaskTitleRef.current = taskDetail?.task.title ?? "";
  }, [taskDetail?.task.title]);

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

  /**
   * Moves the open card to another column, which is what changing its status
   * means on a board whose columns are its statuses.
   *
   * Goes through the same move endpoint a drag does, so the status-change
   * notice reaches the people on the card either way. It lands at the end of
   * the column it arrives in — a card dropped at a particular height was put
   * there on purpose, but one that changed status was not aimed anywhere.
   */
  const handleStatusChange = useCallback(
    async (columnId: string) => {
      const task = taskDetail?.task;
      if (!task || task.columnId === columnId) return;

      const last = board?.columns
        .find((column) => column.id === columnId)
        ?.tasks.reduce<number | undefined>(
          (max, t) => (max === undefined || t.position > max ? t.position : max),
          undefined,
        );

      setIsSavingAttribute(true);
      try {
        await api.projects.moveKanbanTask(projectId, boardId, task.id, {
          columnId,
          position: positionBetween(last, undefined),
        });
        await Promise.all([refreshTaskDetail(task.id), loadBoard()]);
      } catch (err) {
        setGlobalError(
          err instanceof Error ? err.message : "Failed to change status",
        );
      } finally {
        setIsSavingAttribute(false);
      }
    },
    [projectId, boardId, taskDetail, board, refreshTaskDetail, loadBoard],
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

  /**
   * Deletes the open card. Everything hanging off it goes with it — comments,
   * subtasks, and the embedding rows the agents search — because every one of
   * those tables declares `onDelete: 'CASCADE'` against the task. Notifications
   * are the exception: they carry their own copy of the title and outlive what
   * they point at, so an old mention will still be in someone's inbox and will
   * open a card that no longer loads.
   */
  const handleDeleteTask = useCallback(async () => {
    const task = taskDetail?.task;
    if (!task) return;
    setIsDeletingTask(true);
    setDeleteError(null);
    try {
      await api.projects.removeKanbanTask(projectId, boardId, task.id);
      // Drop any staged body edit before closing: closeTask flushes it, and
      // the task that PATCH would land on is gone.
      pendingBodies.current = null;
      setIsConfirmingDelete(false);
      closeTask();
      await loadBoard();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete the card",
      );
    } finally {
      setIsDeletingTask(false);
    }
  }, [taskDetail, projectId, boardId, closeTask, loadBoard]);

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

  /**
   * Posts a comment, or — with `parentCommentId` — a reply under one.
   *
   * A reply travels the same road as anything else: same endpoint, same
   * stream, same AI trigger when it mentions `@ai`. Only the saved draft
   * differs, since that belongs to the composer at the foot of the thread and
   * a reply is written somewhere else.
   */
  /**
   * Which thread has taken over the comments column, as ids rather than as the
   * comment itself — the thread has to keep redrawing from whatever the
   * board's stream last said, not from a copy taken when it opened.
   *
   * The task travels with it so opening a different card lands on that card's
   * comments. Without it, a thread left open would have to be cleared in an
   * effect; carrying the task means a stale one simply stops resolving.
   */
  const [threadTarget, setThreadTarget] = useState<{
    taskId: string;
    commentId: string;
  } | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);

  /**
   * The open thread, rebuilt from the current comments. A reply written in
   * another window lands in it the same way a comment lands in the card.
   *
   * Null once its parent is gone — deleted by its author, or belonging to a
   * card that is no longer open — which drops the column back to the list
   * rather than leaving it on a conversation that is not there.
   */
  const openThread = useMemo(() => {
    const threads = toThreads(comments);

    // A thread opened by hand in this session wins over the one the link asked
    // for — the reader has moved on from whatever the notice was about.
    if (threadTarget) {
      if (threadTarget.taskId !== openTaskId) return null;
      return (
        threads.find((t) => t.comment.id === threadTarget.commentId) ?? null
      );
    }

    // Arriving from the inbox. The notice names a comment; only a reply says
    // "open a thread", and the thread to open is the one it hangs off. A
    // mention on a top-level comment leaves the card on its comments, where
    // the mention is already in plain sight.
    if (!urlCommentId) return null;
    const target = comments.find((c) => c.id === urlCommentId);
    if (!target?.parentCommentId) return null;
    return threads.find((t) => t.comment.id === target.parentCommentId) ?? null;
  }, [comments, threadTarget, openTaskId, urlCommentId]);

  /**
   * Whether a conversation has taken the column over. The scroll effects below
   * are declared after it because they need it — a thread swaps the list out
   * for something else, and both the listener and the restore have to know.
   */
  const isThreadOpen = openThread !== null;

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    const track = () => {
      wasAtBottomRef.current =
        thread.scrollHeight - thread.scrollTop - thread.clientHeight <
        AUTOSCROLL_SLACK_PX;
    };
    track();
    thread.addEventListener("scroll", track, { passive: true });
    return () => thread.removeEventListener("scroll", track);
  }, [openTaskId, isThreadOpen]);

  useEffect(() => {
    if (!openTaskId) return;
    // Opening a card always lands on the newest comment; after that the thread
    // only follows along for a reader who is already at the bottom, so loading
    // older comments does not throw away where they were.
    const isFirstPaint = lastScrolledTaskRef.current !== openTaskId;
    lastScrolledTaskRef.current = openTaskId;
    if (!isFirstPaint && !wasAtBottomRef.current) return;
    commentsEndRef.current?.scrollIntoView({
      behavior: isFirstPaint ? "auto" : "smooth",
    });
  }, [comments, openTaskId]);

  /**
   * Puts the list back where it was after a thread closes.
   *
   * Declared last on purpose: the effect above may have just pulled the column
   * to the newest comment, and a remembered position has to win over that.
   * Consumed once — a later scroll to the bottom, or opening another card, is
   * then free to do whatever it would normally do.
   */
  useEffect(() => {
    if (isThreadOpen || listScrollTopRef.current === null) return;
    const thread = threadRef.current;
    if (thread) thread.scrollTop = listScrollTopRef.current;
    listScrollTopRef.current = null;
  }, [isThreadOpen]);

  const handleAddComment = useCallback(
    async (value: ComposerValue, parentCommentId?: string) => {
      if (!openTask) return;
      const taskId = openTask.id;
      const isReply = parentCommentId !== undefined;
      if (!isReply) setIsSubmittingComment(true);
      try {
        // Not folded into state here: the comment comes back on the board's
        // stream like everyone else's, and adding it twice is worse than
        // adding it a moment later.
        await api.projects.createKanbanComment(projectId, boardId, taskId, {
          content: value.content,
          contentJson: value.contentJson,
          parentCommentId,
        });
        if (!isReply) {
          localStorage.removeItem(draftKey(taskId));
          setDraft(null);
        }
      } catch (err) {
        // A reply reports its own failure beside the composer that wrote it,
        // where the words being lost are still on screen.
        if (isReply) throw err;
        setGlobalError(
          err instanceof Error ? err.message : "Failed to post the comment",
        );
        return;
      } finally {
        if (!isReply) setIsSubmittingComment(false);
      }

      // The mention is the whole trigger: without one the AI never reads the
      // thread. The check is repeated on the server, which is what decides.
      if (!mentionsAi(value.content)) return;

      setAiReplyError(null);
      try {
        // Returns as soon as the run is accepted. The answer — or the reason
        // there is not one — arrives on the stream, so it lands whether or not
        // this card is still open by then.
        await api.projects.requestKanbanAiReply(projectId, boardId, taskId);
      } catch (err) {
        setAiReplyError(
          err instanceof Error ? err.message : "The AI could not be reached.",
        );
      }
    },
    [projectId, boardId, openTask],
  );

  const handlePostReply = useCallback(
    async (value: ComposerValue, parentCommentId: string) => {
      setIsSubmittingReply(true);
      setReplyError(null);
      try {
        await handleAddComment(value, parentCommentId);
      } catch (err) {
        // Shown above the thread's own composer, where the words that failed
        // to send are still on screen.
        setReplyError(
          err instanceof Error ? err.message : "Could not post that reply.",
        );
      } finally {
        setIsSubmittingReply(false);
      }
    },
    [handleAddComment],
  );

  const handleEditComment = useCallback(
    async (commentId: string, value: ComposerValue) => {
      if (!openTask) return;
      await api.projects.updateKanbanComment(
        projectId,
        boardId,
        openTask.id,
        commentId,
        { content: value.content, contentJson: value.contentJson },
      );
    },
    [projectId, boardId, openTask],
  );

  /**
   * Settles an open question from what its thread agreed.
   *
   * Deliberately not caught: the reason a resolve failed is almost always
   * "this thread hasn't decided anything yet", which is a sentence about that
   * one question and belongs on its card, not in a banner over the board.
   *
   * Nothing is patched into local state here. The server publishes both the
   * rewritten task and the closed comment over the board stream, so the card
   * updates the same way for everyone looking at it, not just for whoever
   * pressed the button.
   */
  const handleResolveQuestion = useCallback(
    async (commentId: string) => {
      if (!openTask) return;
      await api.projects.resolveOpenQuestion(
        projectId,
        boardId,
        openTask.id,
        commentId,
      );
    },
    [projectId, boardId, openTask],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      if (!openTask) return;
      // Deliberately not caught: the thread shows the reason next to the
      // comment, which is what the silent version could not do.
      await api.projects.removeKanbanComment(
        projectId,
        boardId,
        openTask.id,
        commentId,
      );
    },
    [projectId, boardId, openTask],
  );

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
          setTaskDetail((prev) =>
            prev?.task.id === event.taskId &&
            !prev.comments.some((c) => c.id === event.comment.id)
              ? { ...prev, comments: [...prev.comments, event.comment] }
              : prev,
          );
          break;
        case "comment.updated":
          setTaskDetail((prev) =>
            prev?.task.id === event.taskId
              ? {
                  ...prev,
                  comments: prev.comments.map((c) =>
                    c.id === event.comment.id ? event.comment : c,
                  ),
                }
              : prev,
          );
          break;
        case "comment.deleted":
          bumpCount(-1);
          setTaskDetail((prev) =>
            prev?.task.id === event.taskId
              ? {
                  ...prev,
                  comments: prev.comments.filter(
                    (c) => c.id !== event.commentId,
                  ),
                }
              : prev,
          );
          break;
        case "task.updated":
          // Raised when a write nobody in the room made lands on the card —
          // resolving an open question rewrites the description underneath
          // whoever has it open. The card's own edits do not come through
          // here, so this cannot clobber something being typed.
          setTaskDetail((prev) =>
            prev?.task.id === event.taskId
              ? { ...prev, task: { ...prev.task, ...event.task } }
              : prev,
          );
          // And the card on the board behind it, which is where a background
          // draft finishing is actually visible — the title and the drafting
          // mark both change, and nobody necessarily has the card open.
          setBoard((prev) =>
            prev
              ? {
                  ...prev,
                  columns: prev.columns.map((column) => ({
                    ...column,
                    tasks: column.tasks.map((task) =>
                      task.id === event.taskId
                        ? { ...task, ...event.task }
                        : task,
                    ),
                  })),
                }
              : prev,
          );
          break;
        case "ai.started":
          setAwaitingAi({
            taskId: event.taskId,
            rootCommentId: event.rootCommentId,
          });
          setAiReplyError(null);
          break;
        case "ai.finished":
          setAwaitingAi((current) =>
            current?.taskId === event.taskId ? null : current,
          );
          break;
      }
    },
    [],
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

  const ancestors = taskDetail?.ancestors ?? [];
  const parentTask = ancestors.length ? ancestors[ancestors.length - 1] : null;

  // Nothing is shown for a task that has never been indexed — the button
  // already reads "Embed", so a chip would only repeat it.
  const subtaskCount = taskDetail?.subtasks.length ?? 0;

  // Whether an agent can actually find this card today: a first attempt that
  // failed leaves a state row behind but nothing searchable.
  const isIndexed = !!embedding && embedding.chunkCount > 0;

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
          <h1 className="truncate text-2xl font-semibold text-foreground">
            {board.name}
          </h1>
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

      {/* The way back to the card just closed. Parked in the corner beside the
          chat button rather than marked on the board itself: the mark was one
          more thing to find among the cards, and this is in the same place
          every time whatever the board is doing — including when the card is
          not on screen at all, because its column scrolled or a filter hid it.

          Only while no card is open: with one on screen there is nothing to
          go back to. Sits left of the chat button, which is `right-6` and 14
          units wide, and under its z-index so the chat panel covers it. */}
      {!openTaskId && lastViewedTask && (
        <button
          type="button"
          onClick={() => openTaskById(lastViewedTask.id)}
          title={`Reopen ${lastViewedTask.title}`}
          className="fixed bottom-6 right-24 z-50 flex max-w-[16rem] flex-col items-start gap-0.5 rounded-xl border border-border bg-surface px-3 py-2 text-left shadow-lg transition-colors hover:border-accent/50 hover:bg-surface-secondary"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
            Recently viewed
          </span>
          <span className="w-full truncate text-xs font-medium text-foreground">
            {lastViewedTask.title}
          </span>
        </button>
      )}

      <DragDropContext onDragEnd={handleDragEnd}>
        {view === "list" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <KanbanTaskListView
              board={visibleBoard}
              groupBy={groupBy}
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

      <CreateTaskModal
        column={taskColumn}
        projectId={projectId}
        boardId={boardId}
        projectName={projectName}
        boardName={board?.name ?? ""}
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
          {/* An outline on the panel itself. The comments column is painted
              darker than the modal now, so along that edge the dialog ran
              straight into the dimmed board behind it with nothing to say
              where one stopped and the other started. */}
          <Modal.Dialog className="!w-[calc(var(--modal-vw)*0.9)] !h-[90vh] !max-w-[calc(var(--modal-vw)*0.9)] !p-0 border border-border overflow-hidden max-md:!h-[100dvh] max-md:!max-h-[100dvh] max-md:!w-screen max-md:!max-w-none max-md:!rounded-none max-md:!border-0">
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
                {/* `flex-1` so the row claims the space between the crumbs and the
                    action cluster — without it the nav is sized by its content and
                    the rename input has no room to grow into. `pr-8` clears the
                    close trigger, which floats over the header — on mobile this
                    row is the one sitting under it. */}
                {/* `md:flex-nowrap`: on desktop the row must stay one line, so
                    a long title truncates instead of wrapping under the
                    breadcrumb — which is what made the header two lines once a
                    third action joined the cluster. Mobile keeps the wrap,
                    where a second line is the only place the title can go. */}
                <nav className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 pr-8 text-xs text-muted md:flex-nowrap md:whitespace-nowrap md:pr-0">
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
                  {openTask ? (
                    <EditableTaskTitle
                      title={openTask.title}
                      onRename={(title) => saveTaskFields({ title })}
                      isDisabled={isSavingAttribute}
                    />
                  ) : (
                    <span className="truncate text-foreground">Loading…</span>
                  )}
                  {/* Share sits with the title because it acts on *this task* —
                      it copies the link to the thing named to its left. The
                      embedding controls on the right act on the index instead.
                      `shrink-0` so the truncating title gives up width first. */}
                  {taskDetail && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0 gap-1.5 text-xs text-muted"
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
                  )}
                </nav>
                {/* Right-hand action cluster. `pr-8` keeps it clear of the
                    close trigger, which floats over the header. */}
                {taskDetail && (
                  <div className="flex shrink-0 items-center gap-3 md:ml-auto md:pr-8">
                    <div className="flex items-center gap-1">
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
                        columns={board?.columns ?? []}
                        columnId={taskDetail.task.columnId}
                        onStatusChange={(columnId) =>
                          void handleStatusChange(columnId)
                        }
                        createdBy={taskDetail.task.createdBy}
                        createdByAgentName={taskDetail.task.createdByAgentName}
                        assigneeUserIds={taskDetail.task.assignees.map(
                          (person) => person.id,
                        )}
                        onAssigneesChange={(userIds) =>
                          saveTaskFields({ assigneeUserIds: userIds })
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
                        tags={taskDetail.task.tags}
                        boardTags={board?.tags ?? []}
                        onTagsChange={(nextTagIds) =>
                          saveTaskFields({ tagIds: nextTagIds })
                        }
                        isDisabled={isSavingAttribute}
                      />
                      {/* Three bodies, one at a time: the requirements a
                          stakeholder reads, the notes the implementer needs,
                          and what has to be true before it is done — followed
                          by the breakdown of the work. Subtasks are a tab of
                          their own rather than a section under the bodies, so
                          reaching them never means scrolling past a long
                          description. */}
                      <div className="flex items-end justify-between gap-2 border-b border-border md:gap-4">
                        {/* Scrolls rather than wraps: the full labels plus the
                            Edit control do not fit a phone, and a wrapped tab
                            row reads as two unrelated rows. */}
                        <div
                          role="tablist"
                          aria-label="Task content"
                          className="flex min-w-0 flex-nowrap overflow-x-auto"
                        >
                          {TASK_BODIES.map((body) => (
                            <BodyTab
                              key={body.id}
                              id={body.id}
                              label={body.label}
                              shortLabel={body.shortLabel}
                              icon={
                                <body.icon
                                  aria-hidden="true"
                                  className="size-3.5"
                                />
                              }
                              activeBody={activeBody}
                              onSelect={selectBody}
                            />
                          ))}
                          {/* Last, and outside the body list: it switches to a
                              list rather than a document, and nesting is one
                              level deep — a subtask has no subtasks of its own
                              and so no tab to reach them by. */}
                          {!taskDetail.task.parentTaskId && (
                            <BodyTab
                              id="subtasks"
                              label="Subtasks"
                              shortLabel="Subtasks"
                              icon={
                                <Squares2X2Icon
                                  aria-hidden="true"
                                  className="size-3.5"
                                />
                              }
                              count={taskDetail.subtasks.length}
                              activeBody={activeBody}
                              onSelect={selectBody}
                            />
                          )}
                        </div>
                        {/* The subtasks tab is a list, not a document: it is
                            always live, and has nothing to put this control
                            into edit mode for. */}
                        {activeBody !== "subtasks" &&
                          (editingBody === activeBody ? (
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
                          ))}
                      </div>
                      {/* Hidden rather than unmounted: unmounting an editor
                          would lose the edit it is holding and rehydrate from
                          the stale server copy on the way back. */}
                      {TASK_BODIES.map((body) => (
                        <div
                          key={body.id}
                          className={activeBody === body.id ? "pt-4" : "hidden"}
                        >
                          {body.hint && (
                            <p className="mb-3 text-xs text-muted">
                              {body.hint}
                            </p>
                          )}
                          {/* Keyed per task: the editor inside holds a
                              document, and another task's is not it. */}
                          {openedBodies.includes(body.id) && (
                            <TaskBody
                              key={taskDetail.task.id}
                              initialMarkdown={
                                taskDetail.task[body.markdownField]
                              }
                              initialJson={taskDetail.task[body.jsonField]}
                              isEditing={editingBody === body.id}
                              onRequestEdit={() => setEditingBody(body.id)}
                              emptyLabel={body.emptyLabel}
                              onChange={(markdown, json) => {
                                const task = taskDetail.task;
                                // Markdown alone can't tell an edit apart:
                                // adding a video or file leaves it
                                // byte-identical.
                                const unchanged =
                                  markdown ===
                                    (task[body.markdownField] ?? "") &&
                                  JSON.stringify(json) ===
                                    JSON.stringify(
                                      task[body.jsonField] ?? null,
                                    );
                                stageBody(
                                  task.id,
                                  body.id,
                                  unchanged ? null : { markdown, json },
                                );
                              }}
                            />
                          )}
                        </div>
                      ))}
                      {!taskDetail.task.parentTaskId && (
                        <div
                          className={
                            activeBody === "subtasks" ? "pt-4" : "hidden"
                          }
                        >
                          <KanbanSubtaskList
                            subtasks={taskDetail.subtasks}
                            onOpen={openTaskById}
                            onCreate={handleCreateSubtask}
                            onDelete={handleDeleteSubtask}
                            onReorder={handleReorderSubtask}
                          />
                        </div>
                      )}

                      {/* Danger zone. Last in the column and behind a rule, so
                          the one irreversible control on the card never sits
                          beside the ones used every day. A link rather than a
                          button: the weight belongs on the confirmation, not on
                          the thing that opens it. */}
                      <div className="mt-8 border-t border-border pt-4">
                        <p className="text-sm font-medium text-danger">
                          Danger zone
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setIsConfirmingDelete(true);
                          }}
                          className="mt-2 inline-flex items-center gap-1.5 rounded text-xs text-danger outline-none transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-danger"
                        >
                          <TrashIcon aria-hidden="true" className="size-3.5" />
                          Delete this card
                        </button>
                      </div>
                    </div>
                    {/* `bg-background` rather than the modal's own surface:
                        a comment card is painted with surface too, so on the
                        panel's colour the cards read as a list of borders.
                        Dropping the column a shade turns them into cards
                        sitting on something. */}
                    <div
                      className={`flex flex-col overflow-hidden bg-background md:col-span-5 md:border-l md:border-border px-4 pt-4 pb-3 md:pt-6 md:pb-3 md:pl-6 md:pr-6 ${
                        mobilePane === "comments" ? "" : "max-md:hidden"
                      }`}
                    >
                      {openThread ? (
                        <KanbanCommentThread
                          parent={openThread.comment}
                          replies={openThread.replies}
                          currentUserId={user?.id ?? ""}
                          isProjectOwner={isProjectOwner}
                          members={members}
                          submitting={isSubmittingReply}
                          error={replyError}
                          onClose={() => {
                            setThreadTarget(null);
                            setReplyError(null);
                            clearCommentIdInUrl();
                          }}
                          onDelete={handleDeleteComment}
                          onEdit={handleEditComment}
                          onReply={(value) =>
                            void handlePostReply(value, openThread.comment.id)
                          }
                          onResolve={handleResolveQuestion}
                          // Only when the run is answering into this thread.
                          // A run on another conversation on the same card is
                          // not news here.
                          thinking={
                            awaitingAi?.taskId === taskDetail.task.id &&
                            awaitingAi.rootCommentId ===
                              openThread.comment.id ? (
                              <AiThinking branch={taskDetail.task.branch} />
                            ) : null
                          }
                        />
                      ) : (
                        <>
                          {/* `pb-3` so the newest comment clears the rule
                              above the composer instead of sitting on it when
                              the column is scrolled to the bottom. */}
                          <div
                            ref={threadRef}
                            className="min-h-0 flex-1 overflow-y-auto pb-3"
                          >
                            <KanbanCommentList
                              comments={comments}
                              currentUserId={user?.id ?? ""}
                              isProjectOwner={isProjectOwner}
                              members={members}
                              onDelete={handleDeleteComment}
                              onEdit={handleEditComment}
                              onResolve={handleResolveQuestion}
                              onOpenThread={(commentId) => {
                                // Read now, while the list is still mounted:
                                // by the time the thread renders, the element
                                // holding this number is gone.
                                listScrollTopRef.current =
                                  threadRef.current?.scrollTop ?? null;
                                setThreadTarget({
                                  taskId: taskDetail.task.id,
                                  commentId,
                                });
                                setReplyError(null);
                              }}
                            />
                            {awaitingAi?.taskId === taskDetail.task.id && (
                              <AiThinking branch={taskDetail.task.branch} />
                            )}
                            {aiReplyError && (
                              <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                                {aiReplyError}
                              </p>
                            )}
                            <div ref={commentsEndRef} />
                          </div>
                          {/* Negative margins cancel the column's padding so
                              the rule runs the full width, then the padding is
                              put back on the composer itself. */}
                          <div className="-mx-4 shrink-0 border-t border-border px-4 pt-3 md:-mx-6 md:px-6">
                            <KanbanCommentComposer
                              // Keyed by task so reopening a different card
                              // builds a fresh editor rather than reusing this
                              // one's document, which BlockNote only reads on
                              // mount.
                              key={taskDetail.task.id}
                              members={members}
                              currentUserId={user?.id ?? ""}
                              initialJson={draft}
                              onSubmit={(value) => void handleAddComment(value)}
                              submitting={isSubmittingComment}
                              onDraftChange={(json) => {
                                const key = draftKey(taskDetail.task.id);
                                if (json) {
                                  localStorage.setItem(
                                    key,
                                    JSON.stringify(json),
                                  );
                                } else {
                                  localStorage.removeItem(key);
                                }
                              }}
                            />
                          </div>
                        </>
                      )}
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

      {/* Stacked on top of the task modal, which is why it is an AlertDialog
          rather than a Modal: it refuses to close on a click outside, so a
          stray press on the card behind it cannot answer this question. Escape
          still cancels, and react-aria only hands it to the topmost overlay. */}
      <AlertDialog.Backdrop
        isOpen={isConfirmingDelete && !!openTask}
        isKeyboardDismissDisabled={false}
        onOpenChange={(open) => {
          if (!open) {
            setIsConfirmingDelete(false);
            setDeleteError(null);
          }
        }}
      >
        <AlertDialog.Container placement="center">
          <AlertDialog.Dialog className="sm:max-w-md">
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </AlertDialog.Icon>
              <AlertDialog.Heading>Delete this card?</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body className="flex flex-col gap-2 text-sm leading-5 text-muted">
              <p>
                <span className="font-medium text-foreground">
                  {openTask?.reference ? `${openTask.reference} ` : ""}
                  {openTask?.title}
                </span>{" "}
                will be permanently deleted, and so will everything on it — the
                description, the technical notes, the acceptance criteria, and
                the whole comment thread.
                {subtaskCount > 0
                  ? ` Its ${subtaskCount} subtask${
                      subtaskCount === 1 ? "" : "s"
                    } will be deleted too.`
                  : ""}
              </p>
              {isIndexed && (
                <p className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
                  This card is indexed for AI search. Deleting it drops it from
                  the index, so agents will no longer be able to pull or use
                  anything from it.
                </p>
              )}
              <p>This cannot be undone.</p>
              {deleteError && (
                <p className="rounded-lg border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
                  {deleteError}
                </p>
              )}
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button
                variant="secondary"
                isDisabled={isDeletingTask}
                onPress={() => setIsConfirmingDelete(false)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={isDeletingTask}
                onPress={() => void handleDeleteTask()}
              >
                {isDeletingTask ? "Deleting..." : "Delete card"}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
    </MentionSourcesProvider>
  );
}
