"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Chip,
  Dropdown,
  FieldError,
  Input,
  Label,
  ListBox,
  Modal,
  Popover,
  ProgressBar,
  SearchField,
  Select,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  ArrowPathIcon,
  ArrowRightCircleIcon,
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisHorizontalIcon,
  LinkIcon,
  PlusIcon,
  ViewColumnsIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type KanbanColumn,
  type KanbanOverviewBoard,
  type KanbanTaskSummary,
  type ProjectMember,
  type ProjectRepository,
  type ProjectTaskOption,
  type TaskRowTask,
} from "@/lib/api";
import {
  PROJECT_TASK_GROUP_BY_OPTIONS,
  groupProjectTasks,
  parseAssigneeFilter,
  parseProjectTaskGroupBy,
  serializeAssigneeFilter,
  taskMatchesAssigneeFilter,
  todayIso,
  type ProjectTaskGroupBy,
} from "@/lib/kanban-view";
import { BOARDS_CHANGED_EVENT } from "@/app/(dashboard)/layout";
import { KanbanAssigneeFilter } from "@/components/kanban/assignee-filter";
import { TagChip } from "@/components/kanban/tag-chip";
import { KanbanTaskListView } from "@/components/kanban/task-list-view";
import { RecentlyViewedTask } from "@/components/kanban/recently-viewed-task";
import {
  TaskDetailModal,
  type TaskDetailModalHandle,
} from "@/components/kanban/task-detail-modal";

// The view's vocabulary ------------------------------------------------
//
// Every one of these lives in the URL, for the same reason `?taskId=` does on
// the board: "the project's work, overdue and unassigned, grouped by person" is
// a thing worth sending someone, and a reload should not throw it away. Each
// parser falls back to the default, and the writer strips the default again, so
// the ordinary link stays the short one.

type TaskSortKey = "due" | "updated" | "created" | "reference" | "title";
type SortDirection = "asc" | "desc";

/** "What moved" is the question this screen is for. */
const DEFAULT_SORT: TaskSortKey = "updated";
const DEFAULT_DIRECTION: SortDirection = "desc";

const SORT_OPTIONS: { id: TaskSortKey; label: string }[] = [
  { id: "updated", label: "Last updated" },
  { id: "created", label: "Created" },
  { id: "due", label: "Due date" },
  { id: "reference", label: "Reference" },
  { id: "title", label: "Title" },
];

/** Which dated cards are on screen. Null is every card, dated or not. */
type DueBucket = "overdue" | "week" | "none";

/**
 * The states a card can be in that are not a column — the things the triage
 * tiles ask about. Multi-value, so "overdue and unassigned" is expressible.
 */
type TaskFlag =
  | "questions"
  | "blocked"
  | "drafting"
  | "unassigned"
  | "overdue";

const TASK_FLAGS: TaskFlag[] = [
  "questions",
  "blocked",
  "drafting",
  "unassigned",
  "overdue",
];

const FLAG_LABELS: Record<TaskFlag, string> = {
  questions: "Open questions",
  blocked: "Blocked",
  drafting: "Drafting",
  unassigned: "Unassigned",
  overdue: "Overdue",
};

const DUE_LABELS: Record<DueBucket, string> = {
  overdue: "Overdue",
  week: "Due this week",
  none: "No due date",
};

function parseSort(value: string | null): TaskSortKey {
  return SORT_OPTIONS.some((option) => option.id === value)
    ? (value as TaskSortKey)
    : DEFAULT_SORT;
}

function parseDirection(value: string | null): SortDirection {
  return value === "asc" ? "asc" : DEFAULT_DIRECTION;
}

function parseDueBucket(value: string | null): DueBucket | null {
  if (value === "overdue" || value === "week" || value === "none") return value;
  return null;
}

/** Comma separated, order-free, de-duplicated — the assignee filter's shape. */
function parseIdList(value: string | null): string[] {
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

function parseFlags(value: string | null): TaskFlag[] {
  return parseIdList(value).filter((flag): flag is TaskFlag =>
    TASK_FLAGS.includes(flag as TaskFlag),
  );
}

function serializeList(values: string[]): string | null {
  return values.length > 0 ? values.join(",") : null;
}

/** Toggles one value in a list, which is what a tile press and a chip do. */
function toggleValue(values: string[], value: string): string[] {
  return values.includes(value)
    ? values.filter((entry) => entry !== value)
    : [...values, value];
}

// Dates ----------------------------------------------------------------
//
// `dueDate` is a calendar day, not an instant, so everything here is string
// arithmetic on Y-M-D built from the reader's own local parts — the same
// technique `todayIso()` uses. An epoch comparison can slide a card a day in a
// timezone behind UTC, which on an "overdue" badge is the whole meaning.

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const shifted = new Date(year, month - 1, day + days);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(
    shifted.getDate(),
  )}`;
}

const RELATIVE_TIME = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});

/** "2 minutes ago", from the platform. No date library is worth this. */
function relativeTime(from: number, now: number): string {
  const seconds = Math.round((from - now) / 1000);
  const absolute = Math.abs(seconds);
  if (absolute < 60) return RELATIVE_TIME.format(seconds, "second");
  if (absolute < 3600) {
    return RELATIVE_TIME.format(Math.round(seconds / 60), "minute");
  }
  if (absolute < 86400) {
    return RELATIVE_TIME.format(Math.round(seconds / 3600), "hour");
  }
  return RELATIVE_TIME.format(Math.round(seconds / 86400), "day");
}

// Predicates -----------------------------------------------------------

function matchesQuery(task: KanbanTaskSummary, needle: string): boolean {
  if (!needle) return true;
  return (
    task.title.toLowerCase().includes(needle) ||
    (task.reference ?? "").toLowerCase().includes(needle)
  );
}

function matchesDueBucket(
  task: KanbanTaskSummary,
  bucket: DueBucket,
  today: string,
  weekEnd: string,
): boolean {
  if (bucket === "none") return !task.dueDate;
  if (!task.dueDate) return false;
  if (bucket === "overdue") return task.dueDate < today;
  return task.dueDate >= today && task.dueDate <= weekEnd;
}

function matchesFlag(
  task: KanbanTaskSummary,
  flag: TaskFlag,
  today: string,
): boolean {
  switch (flag) {
    case "questions":
      return (task.openQuestionCount ?? 0) > 0;
    case "blocked":
      return !!task.blockedByTaskId;
    case "drafting":
      return !!task.draftStatus;
    case "unassigned":
      return task.assignees.length === 0;
    case "overdue":
      return !!task.dueDate && task.dueDate < today;
  }
}

function compareTasks(
  a: KanbanTaskSummary,
  b: KanbanTaskSummary,
  sort: TaskSortKey,
  direction: SortDirection,
): number {
  const factor = direction === "asc" ? 1 : -1;
  switch (sort) {
    case "due":
      // Undated cards always sort last, whichever way the column points. A card
      // with no date is not "the furthest away" — it is unscheduled, and the
      // list is more useful with those at the bottom in both directions.
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate) * factor;
    case "created":
      return a.createdAt.localeCompare(b.createdAt) * factor;
    case "reference":
      return (a.reference ?? "").localeCompare(b.reference ?? "") * factor;
    case "title":
      return a.title.localeCompare(b.title) * factor;
    case "updated":
      return a.updatedAt.localeCompare(b.updatedAt) * factor;
  }
}

// Toolbar pieces -------------------------------------------------------

interface FilterOption {
  id: string;
  label: string;
  /** Drawn before the label — a tag's own colour, where there is one. */
  swatch?: ReactNode;
}

/**
 * A multi-select filter in a Popover rather than a Dropdown, matching
 * `KanbanAssigneeFilter`: a Dropdown is a react-aria `MenuTrigger`, which claims
 * printable keys for typeahead, and the two controls sitting side by side in one
 * toolbar should not behave differently under the keyboard.
 *
 * Below `sm` the trigger drops its label and keeps the count, so an icon-only
 * toolbar still says what is filtered without being opened.
 */
function FilterPopover({
  label,
  options,
  selectedIds,
  onChange,
}: {
  label: string;
  options: FilterOption[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const count = selectedIds.length;

  return (
    <Popover>
      <Button
        variant="secondary"
        size="sm"
        aria-label={count === 0 ? label : `${label}, ${count} selected`}
        className="shrink-0 gap-1.5"
      >
        <span className={count > 0 ? "" : "text-muted"}>{label}</span>
        {count > 0 && (
          <Chip color="default" size="sm">
            {count}
          </Chip>
        )}
        <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
      </Button>

      <Popover.Content placement="bottom start">
        <Popover.Dialog aria-label={label} className="w-[15rem] !p-0">
          <ListBox
            aria-label={label}
            selectionMode="multiple"
            selectedKeys={new Set(selectedIds)}
            onSelectionChange={(keys) => {
              if (keys === "all") {
                onChange(options.map((option) => option.id));
                return;
              }
              onChange([...keys].map(String));
            }}
            items={options}
            className="max-h-64 overflow-y-auto !border-0 !shadow-none"
            renderEmptyState={() => (
              <p className="px-3 py-4 text-center text-xs text-muted">
                Nothing to filter by.
              </p>
            )}
          >
            {(option: FilterOption) => (
              <ListBox.Item id={option.id} textValue={option.label}>
                {({ isSelected }) => (
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
                        isSelected
                          ? "border-accent bg-accent text-accent-foreground"
                          : "border-border bg-surface"
                      }`}
                    >
                      {isSelected && (
                        <CheckIcon className="size-3" strokeWidth={3} />
                      )}
                    </span>
                    {option.swatch}
                    <span className="truncate text-sm">{option.label}</span>
                  </span>
                )}
              </ListBox.Item>
            )}
          </ListBox>

          {count > 0 && (
            <div className="border-t border-border p-2">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                className="justify-center text-muted"
                onPress={() => onChange([])}
              >
                Clear filter
              </Button>
            </div>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** One removable filter, so the toolbar can say what it is doing in words. */
function FilterChip({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onRemove}
      title={`Remove ${label}`}
      className="focus-visible:focus-ring flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent"
    >
      {label}
      <XMarkIcon aria-hidden="true" className="size-3" />
    </button>
  );
}

// Transfer -------------------------------------------------------------

interface TransferTarget {
  task: KanbanTaskSummary;
  fromBoardId: string;
  fromColumnId: string;
}

/**
 * Moving a card from one board to another.
 *
 * A dialog rather than a drag: it is the only path that works from a keyboard
 * and on a phone, and the only one that can show what the move costs before it
 * happens. Tags are board-scoped, so a name with no twin on the destination is
 * dropped — the forecast says which, by name, before anything is written.
 */
function TransferTaskModal({
  projectId,
  boards,
  targets,
  columnById,
  onClose,
  onMoved,
}: {
  projectId: string;
  boards: KanbanOverviewBoard[];
  targets: TransferTarget[];
  columnById: Map<string, KanbanColumn>;
  onClose: () => void;
  onMoved: (moved: TransferTarget[], toBoardId: string) => void;
}) {
  const [toBoardId, setToBoardId] = useState<string | null>(null);
  const [toColumnId, setToColumnId] = useState<string | null>(null);
  const [columnReason, setColumnReason] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const first = targets[0];
  const sourceBoardIds = new Set(targets.map((target) => target.fromBoardId));
  const sourceBoard =
    sourceBoardIds.size === 1
      ? (boards.find((board) => board.id === first?.fromBoardId) ?? null)
      : null;
  // With a mixed selection every board is a legal destination; with one source
  // board, moving a card to where it already is is unreachable rather than an
  // error the server has to refuse.
  const destinations = boards.filter(
    (board) => sourceBoardIds.size > 1 || board.id !== first?.fromBoardId,
  );
  const target = boards.find((board) => board.id === toBoardId) ?? null;
  const sourceColumnName = first
    ? (columnById.get(first.fromColumnId)?.name ?? "")
    : "";

  /**
   * Columns have no shared identity across boards, so the destination status is
   * matched by name — and when nothing matches, the dialog says where the card
   * is actually going rather than leaving the reader to notice.
   */
  const chooseBoard = (boardId: string) => {
    setToBoardId(boardId);
    setError(null);
    const columns = boards.find((board) => board.id === boardId)?.columns ?? [];
    const ordered = [...columns].sort((a, b) => a.position - b.position);
    const matched = ordered.find(
      (column) =>
        column.name.trim().toLowerCase() ===
        sourceColumnName.trim().toLowerCase(),
    );
    const landing = matched ?? ordered[0] ?? null;
    setToColumnId(landing?.id ?? null);
    if (!landing) {
      setColumnReason("That board has no columns yet.");
    } else if (matched) {
      setColumnReason("Matched by name");
    } else {
      setColumnReason(`No matching status — landing in ${landing.name}`);
    }
  };

  const destinationTagNames = new Set(
    (target?.tags ?? []).map((tag) => tag.name.trim().toLowerCase()),
  );
  const tagsOnCards = new Map<string, { name: string; color: string }>();
  for (const { task } of targets) {
    for (const tag of task.tags) {
      tagsOnCards.set(tag.name.trim().toLowerCase(), tag);
    }
  }
  const carried = [...tagsOnCards.entries()].filter(([key]) =>
    destinationTagNames.has(key),
  );
  const dropped = [...tagsOnCards.entries()].filter(
    ([key]) => !destinationTagNames.has(key),
  );

  const handleMove = async () => {
    if (!toBoardId || !toColumnId) return;
    setPending(true);
    setError(null);
    setDone(0);

    const moved: TransferTarget[] = [];
    for (const entry of targets) {
      try {
        await api.projects.transferKanbanTask(
          projectId,
          entry.fromBoardId,
          entry.task.id,
          { toBoardId, toColumnId },
        );
        moved.push(entry);
        setDone(moved.length);
      } catch (err) {
        // Each card is its own transaction; there is no cross-card atomicity,
        // so the honest thing is to stop, say which ones landed, and leave them
        // where they are rather than pretend the batch failed.
        const message =
          err instanceof Error ? err.message : "Failed to move the task";
        setError(
          moved.length > 0
            ? `${entry.task.reference ?? entry.task.title}: ${message}. ${
                moved.length
              } of ${targets.length} already moved.`
            : `${entry.task.reference ?? entry.task.title}: ${message}`,
        );
        setPending(false);
        if (moved.length > 0) onMoved(moved, toBoardId);
        return;
      }
    }

    setPending(false);
    onMoved(moved, toBoardId);
  };

  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <Modal.Container placement="center">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-accent-soft text-accent">
              <ArrowRightCircleIcon aria-hidden="true" className="size-5" />
            </Modal.Icon>
            <Modal.Heading>Move to another board</Modal.Heading>
            <p className="mt-1.5 text-sm leading-5 text-muted">
              {targets.length === 1 && first
                ? [first.task.reference, first.task.title]
                    .filter(Boolean)
                    .join(" · ")
                : `${targets.length} tasks`}
            </p>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm">
              <span className="truncate text-muted">
                {sourceBoard?.name ?? "Several boards"}
              </span>
              <ArrowRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
              />
              <span className="truncate font-medium text-foreground">
                {target?.name ?? "Choose a board"}
              </span>
            </div>

            <Select
              placeholder="Pick a board"
              selectedKey={toBoardId}
              onSelectionChange={(key) => chooseBoard(String(key))}
              isDisabled={pending}
            >
              <Label>Destination board</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {destinations.map((board) => (
                    <ListBox.Item
                      key={board.id}
                      id={board.id}
                      textValue={board.name}
                    >
                      {board.name}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            {target && (
              <div className="flex flex-col gap-1">
                <Select
                  placeholder="Pick a status"
                  selectedKey={toColumnId}
                  onSelectionChange={(key) => {
                    setToColumnId(String(key));
                    setColumnReason(null);
                  }}
                  isDisabled={pending}
                >
                  <Label>Destination status</Label>
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {[...target.columns]
                        .sort((a, b) => a.position - b.position)
                        .map((column) => (
                          <ListBox.Item
                            key={column.id}
                            id={column.id}
                            textValue={column.name}
                          >
                            {column.name}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
                {columnReason && (
                  <p className="text-xs text-muted">{columnReason}</p>
                )}
              </div>
            )}

            {target && (
              <div className="rounded-lg border border-border bg-surface-secondary/40 p-3 text-xs">
                <p className="font-medium text-foreground">
                  Forecast — we&apos;ll confirm what actually happened
                </p>
                <ul className="mt-1.5 flex flex-col gap-1 text-muted">
                  <li>
                    {targets.length === 1
                      ? "The card keeps its number"
                      : "Every card keeps its number"}
                    , assignees, comments, subtasks, due date and blocker.
                  </li>
                  <li>Share links keep working.</li>
                  {tagsOnCards.size > 0 && (
                    <li className="flex flex-wrap items-center gap-1">
                      {carried.length > 0 && (
                        <>
                          {carried.map(([key, tag]) => (
                            <TagChip
                              key={key}
                              name={tag.name}
                              color={tag.color}
                              size="xs"
                            />
                          ))}
                          <span>carry over.</span>
                        </>
                      )}
                      {dropped.length > 0 && (
                        <>
                          {dropped.map(([key, tag]) => (
                            <span key={key} className="line-through opacity-60">
                              <TagChip
                                name={tag.name}
                                color={tag.color}
                                size="xs"
                              />
                            </span>
                          ))}
                          <span>
                            {dropped.length === 1 ? "is" : "are"} not on that
                            board and will be removed.
                          </span>
                        </>
                      )}
                    </li>
                  )}
                </ul>
              </div>
            )}

            {pending && targets.length > 1 && (
              <ProgressBar
                value={(done / targets.length) * 100}
                aria-label="Moving tasks"
              >
                <ProgressBar.Output>
                  {done} of {targets.length} moved
                </ProgressBar.Output>
                <ProgressBar.Track>
                  <ProgressBar.Fill />
                </ProgressBar.Track>
              </ProgressBar>
            )}

            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button slot="close" variant="secondary" isDisabled={pending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              isPending={pending}
              isDisabled={!toBoardId || !toColumnId}
              onPress={handleMove}
            >
              {targets.length === 1 ? "Move task" : `Move ${targets.length}`}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// The screen -----------------------------------------------------------

export default function KanbanHomeClient() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [boards, setBoards] = useState<KanbanOverviewBoard[]>([]);
  const [tasks, setTasks] = useState<KanbanTaskSummary[]>([]);
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [membersFailed, setMembersFailed] = useState(false);
  // For the card view: a branch links to its repository, and a blocker can be
  // any card in the project. Both are project-wide, so they load once here
  // rather than each time a card is opened.
  const [repositories, setRepositories] = useState<ProjectRepository[]>([]);
  const [projectTasks, setProjectTasks] = useState<ProjectTaskOption[]>([]);

  /**
   * The open card, and the shortcut back to the last one closed.
   *
   * Kept in state rather than the URL: unlike the board, this screen has no
   * board in its address to hang a `?taskId=` off, and a card opened from a
   * project-wide list is a glance rather than a place to link someone to.
   */
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [lastViewedTask, setLastViewedTask] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const openTaskTitleRef = useRef("");
  const taskModalRef = useRef<TaskDetailModalHandle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [transferTargets, setTransferTargets] = useState<
    TransferTarget[] | null
  >(null);
  const [undoable, setUndoable] = useState<TransferTarget[] | null>(null);

  // One ticking clock, so "updated 2 minutes ago" ages on screen instead of
  // freezing at whatever it said when the data landed.
  const [now, setNow] = useState(() => Date.now());
  const searchWrapRef = useRef<HTMLDivElement>(null);

  // Data -----------------------------------------------------------------

  const load = useCallback(
    async (mode: "initial" | "refresh") => {
      if (mode === "refresh") setIsRefreshing(true);
      // Each half catches its own failure: a members call that 404s should cost
      // the assignee picker, not the whole screen.
      const [overview, memberList] = await Promise.all([
        api.projects
          .getKanbanOverview(projectId)
          .then((data) => ({ ok: true as const, data }))
          .catch((err: unknown) => ({ ok: false as const, err })),
        api.projects.members
          .list(projectId)
          .then((data) => ({ ok: true as const, data }))
          .catch(() => ({ ok: false as const, data: [] as ProjectMember[] })),
      ]);

      if (overview.ok) {
        setBoards(overview.data.boards);
        setTasks(overview.data.tasks);
        setLoadedAt(Date.now());
        setNow(Date.now());
        setGlobalError(null);
      } else {
        setGlobalError(
          overview.err instanceof Error
            ? overview.err.message
            : "Failed to load this project's boards",
        );
      }

      setMembersFailed(!memberList.ok);
      if (memberList.ok) setMembers(memberList.data);

      setIsLoading(false);
      setIsRefreshing(false);
    },
    [projectId],
  );

  useEffect(() => {
    async function run() {
      await load("initial");
    }
    void run();
  }, [load]);

  // The two project-wide lists the card view needs. Neither is worth blocking
  // the screen on, and neither failing is worth saying anything about: the
  // branch row and the blocker picker each cope with an empty list.
  useEffect(() => {
    let cancelled = false;
    api.projects
      .getRepositories(projectId)
      .then((data) => {
        if (!cancelled) setRepositories(data);
      })
      .catch(() => {});
    api.projects
      .listProjectTasks(projectId)
      .then((data) => {
        if (!cancelled) setProjectTasks(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // No SSE on this screen: the realtime channel is keyed by board, and opening
  // one connection per board for data that still would not move is a bad trade.
  // Coming back to the tab is the moment the numbers matter, so that is when
  // they are refetched — and the toolbar says how old they are the rest of the
  // time.
  useEffect(() => {
    const refetch = () => {
      if (document.visibilityState === "visible") void load("refresh");
    };
    window.addEventListener("focus", refetch);
    document.addEventListener("visibilitychange", refetch);
    return () => {
      window.removeEventListener("focus", refetch);
      document.removeEventListener("visibilitychange", refetch);
    };
  }, [load]);

  // URL ------------------------------------------------------------------

  const query = searchParams.get("q") ?? "";
  const boardFilter = parseIdList(searchParams.get("boards"));
  const assigneeFilter = parseAssigneeFilter(searchParams.get("assignees"));
  const statusFilter = parseIdList(searchParams.get("status"));
  const tagFilter = parseIdList(searchParams.get("tags"));
  const dueFilter = parseDueBucket(searchParams.get("due"));
  const flagFilter = parseFlags(searchParams.get("flags"));
  const sort = parseSort(searchParams.get("sort"));
  const direction = parseDirection(searchParams.get("dir"));
  const groupBy = parseProjectTaskGroupBy(searchParams.get("groupBy"));
  // Read the grouping default out of the parser rather than naming it twice, so
  // the value the URL strips cannot drift from the value it falls back to.
  const defaultGroupBy = useMemo(() => parseProjectTaskGroupBy(null), []);

  /**
   * Replaced, never pushed: changing a filter is not somewhere to come Back to,
   * and defaults are dropped so the ordinary link stays short.
   */
  const setViewParams = useCallback(
    (patch: {
      q?: string;
      boards?: string[];
      assignees?: string[];
      status?: string[];
      tags?: string[];
      due?: DueBucket | null;
      flags?: TaskFlag[];
      sort?: TaskSortKey;
      dir?: SortDirection;
      groupBy?: ProjectTaskGroupBy;
    }) => {
      const next = new URLSearchParams(searchParams.toString());
      const write = (key: string, value: string | null) => {
        if (value) next.set(key, value);
        else next.delete(key);
      };

      if (patch.q !== undefined) write("q", patch.q.trim() || null);
      if (patch.boards !== undefined) {
        write("boards", serializeList(patch.boards));
      }
      if (patch.assignees !== undefined) {
        write("assignees", serializeAssigneeFilter(patch.assignees));
      }
      if (patch.status !== undefined) write("status", serializeList(patch.status));
      if (patch.tags !== undefined) write("tags", serializeList(patch.tags));
      if (patch.due !== undefined) write("due", patch.due);
      if (patch.flags !== undefined) write("flags", serializeList(patch.flags));
      if (patch.sort !== undefined) {
        write("sort", patch.sort === DEFAULT_SORT ? null : patch.sort);
      }
      if (patch.dir !== undefined) {
        write("dir", patch.dir === DEFAULT_DIRECTION ? null : patch.dir);
      }
      if (patch.groupBy !== undefined) {
        write("groupBy", patch.groupBy === defaultGroupBy ? null : patch.groupBy);
      }

      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [defaultGroupBy, pathname, router, searchParams],
  );

  // The box is typed into far faster than the URL should be rewritten, so it
  // holds its own value and commits on a pause. The URL stays the source of
  // truth: a change that did not come from this field — Back, or "Clear all" —
  // reseeds it.
  const [searchDraft, setSearchDraft] = useState(query);
  const [committedQuery, setCommittedQuery] = useState(query);

  // Adjusted during render rather than in an effect: React re-runs this
  // component before anything is painted, so the box never flashes the old
  // text, and there is no second render pass to pay for.
  if (committedQuery !== query) {
    setCommittedQuery(query);
    setSearchDraft(query);
  }

  useEffect(() => {
    if (searchDraft.trim() === query.trim()) return;
    const timer = window.setTimeout(
      () => setViewParams({ q: searchDraft }),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [query, searchDraft, setViewParams]);

  // Derived --------------------------------------------------------------

  const shape = useMemo(() => {
    const today = todayIso();
    const weekEnd = addDays(today, 7);

    const boardById = new Map(boards.map((board) => [board.id, board]));
    const columnById = new Map<string, KanbanColumn>();
    for (const board of boards) {
      for (const column of board.columns) columnById.set(column.id, column);
    }

    const boardNameByTaskId = new Map<string, string>();
    const taskById = new Map<string, KanbanTaskSummary>();

    for (const task of tasks) {
      taskById.set(task.id, task);
      boardNameByTaskId.set(task.id, boardById.get(task.boardId)?.name ?? "");
    }

    // Statuses and tags are keyed by NAME, not id: each board owns its own
    // `kanban_columns` and `kanban_tags` rows, so two boards' "In Progress" are
    // different rows, and keying by id would produce one filter entry per board
    // per status. Boards arrive in createdAt order, so the first spelling and
    // the first colour seen are the oldest board's.
    const statusByKey = new Map<string, { label: string; position: number }>();
    const tagByKey = new Map<string, { label: string; color: string }>();
    for (const board of boards) {
      for (const column of board.columns) {
        const key = column.name.trim().toLowerCase();
        const existing = statusByKey.get(key);
        if (!existing) {
          statusByKey.set(key, { label: column.name, position: column.position });
        } else if (column.position < existing.position) {
          existing.position = column.position;
        }
      }
      for (const tag of board.tags) {
        const key = tag.name.trim().toLowerCase();
        if (!tagByKey.has(key)) {
          tagByKey.set(key, { label: tag.name, color: tag.color });
        }
      }
    }

    const statusOptions = [...statusByKey.entries()]
      .sort((a, b) => a[1].position - b[1].position)
      .map<FilterOption>(([id, entry]) => ({ id, label: entry.label }));

    const tagOptions = [...tagByKey.entries()]
      .sort((a, b) => a[1].label.localeCompare(b[1].label))
      .map<FilterOption>(([id, entry]) => ({
        id,
        label: entry.label,
        swatch: (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: entry.color }}
          />
        ),
      }));

    return {
      today,
      weekEnd,
      boardById,
      columnById,
      boardNameByTaskId,
      taskById,
      statusOptions,
      tagOptions,
    };
  }, [boards, tasks]);

  const visibleTasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const boardSet = new Set(boardFilter);
    const statusSet = new Set(statusFilter);
    const tagSet = new Set(tagFilter);

    // Dimensions AND together; values inside one dimension are any-of — the
    // semantics the assignee filter already established.
    return tasks
      .filter((task) => {
        if (!matchesQuery(task, needle)) return false;
        if (boardSet.size > 0 && !boardSet.has(task.boardId)) return false;
        if (!taskMatchesAssigneeFilter(task, assigneeFilter)) return false;
        if (statusSet.size > 0) {
          const key = shape.columnById
            .get(task.columnId)
            ?.name.trim()
            .toLowerCase();
          if (!key || !statusSet.has(key)) return false;
        }
        if (tagSet.size > 0) {
          const hit = task.tags.some((tag) =>
            tagSet.has(tag.name.trim().toLowerCase()),
          );
          if (!hit) return false;
        }
        if (
          dueFilter &&
          !matchesDueBucket(task, dueFilter, shape.today, shape.weekEnd)
        ) {
          return false;
        }
        // Flags are the one dimension that ANDs inside itself, so "overdue and
        // unassigned" is a question the triage tiles can ask by being pressed
        // twice. Lighting two tiles and getting a longer list would read as
        // broken.
        for (const flag of flagFilter) {
          if (!matchesFlag(task, flag, shape.today)) return false;
        }
        return true;
      })
      .sort((a, b) => compareTasks(a, b, sort, direction));
  }, [
    assigneeFilter,
    boardFilter,
    direction,
    dueFilter,
    flagFilter,
    query,
    shape,
    sort,
    statusFilter,
    tagFilter,
    tasks,
  ]);

  const groups = useMemo(
    () => groupProjectTasks(visibleTasks, boards, groupBy),
    [boards, groupBy, visibleTasks],
  );

  // Actions --------------------------------------------------------------

  /**
   * Opens a card here rather than on its board. The same card view the board
   * uses, so nothing about it is a lesser copy — only where it is mounted
   * differs, and leaving this screen to read one card lost the list, its
   * filters and your place in it.
   */
  const openTask = useCallback((taskId: string) => {
    // Clears the shortcut back to the previous card: it is about to be
    // replaced, and leaving it up behind an open card reads as a second,
    // stale thing to click.
    setLastViewedTask(null);
    setOpenTaskId(taskId);
  }, []);

  const closeTask = useCallback(() => {
    setLastViewedTask(
      openTaskId && openTaskTitleRef.current
        ? { id: openTaskId, title: openTaskTitleRef.current }
        : null,
    );
    setOpenTaskId(null);
    openTaskTitleRef.current = "";
  }, [openTaskId]);

  const handleTaskTitle = useCallback((taskId: string, title: string) => {
    openTaskTitleRef.current = title;
    void taskId;
  }, []);

  /**
   * The card view works against one board at a time — a status row needs that
   * board's columns, a tag row needs its tags. A card opened from here can be
   * on any of them, so they are looked up per card.
   */
  const openTaskBoard = useMemo(() => {
    if (!openTaskId) return null;
    const task = shape.taskById.get(openTaskId);
    if (!task) return null;
    return shape.boardById.get(task.boardId) ?? null;
  }, [openTaskId, shape.taskById, shape.boardById]);

  const toggleFlag = useCallback(
    (flag: TaskFlag) => {
      setViewParams({
        flags: toggleValue(flagFilter, flag) as TaskFlag[],
      });
    },
    [flagFilter, setViewParams],
  );

  const clearAllFilters = useCallback(() => {
    setViewParams({
      q: "",
      boards: [],
      assignees: [],
      status: [],
      tags: [],
      due: null,
      flags: [],
    });
  }, [setViewParams]);

  const toTransferTarget = useCallback(
    (task: KanbanTaskSummary): TransferTarget => ({
      task,
      fromBoardId: task.boardId,
      fromColumnId: task.columnId,
    }),
    [],
  );

  const handleRowAction = useCallback(
    (key: React.Key, taskId: string) => {
      const task = shape.taskById.get(taskId);
      if (!task) return;
      if (key === "open") {
        openTask(taskId);
        return;
      }
      if (key === "transfer") {
        setTransferTargets([toTransferTarget(task)]);
        return;
      }
      if (key === "select") {
        setSelectedTaskIds((previous) => {
          const next = new Set(previous);
          if (!next.delete(taskId)) next.add(taskId);
          return next;
        });
        return;
      }
      if (key === "copy" && task.reference) {
        void navigator.clipboard
          ?.writeText(task.reference)
          .then(() => setNotice(`Copied ${task.reference}`))
          .catch(() => setNotice("Could not copy the reference"));
      }
    },
    [openTask, shape.taskById, toTransferTarget],
  );

  const renderRowActions = useCallback(
    (task: TaskRowTask) => {
      const isSelected = selectedTaskIds.has(task.id);
      return (
        <Dropdown>
          <Button
            variant="ghost"
            size="sm"
            isIconOnly
            aria-label={`Actions for ${task.reference ?? task.title}`}
            className="text-muted"
          >
            <EllipsisHorizontalIcon aria-hidden="true" className="size-4" />
          </Button>
          <Dropdown.Popover className="min-w-[220px]">
            <Dropdown.Menu onAction={(key) => handleRowAction(key, task.id)}>
              <Dropdown.Item id="open" textValue="Open task">
                <ArrowTopRightOnSquareIcon
                  aria-hidden="true"
                  className="size-4"
                />
                <Label>Open</Label>
              </Dropdown.Item>
              <Dropdown.Item id="transfer" textValue="Move to another board">
                <ArrowRightCircleIcon aria-hidden="true" className="size-4" />
                <Label>Move to another board...</Label>
              </Dropdown.Item>
              <Dropdown.Item
                id="select"
                textValue={isSelected ? "Deselect task" : "Select task"}
              >
                <CheckIcon aria-hidden="true" className="size-4" />
                <Label>{isSelected ? "Deselect" : "Select"}</Label>
              </Dropdown.Item>
              <Dropdown.Item id="copy" textValue="Copy reference">
                <LinkIcon aria-hidden="true" className="size-4" />
                <Label>Copy reference</Label>
              </Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      );
    },
    [handleRowAction, selectedTaskIds],
  );

  const handleMoved = useCallback(
    (moved: TransferTarget[], toBoardId: string) => {
      setTransferTargets(null);
      setSelectedTaskIds(new Set());
      if (moved.length === 0) return;
      const boardName = shape.boardById.get(toBoardId)?.name ?? "another board";
      setNotice(
        moved.length === 1
          ? `${moved[0].task.reference ?? moved[0].task.title} moved to ${boardName}.`
          : `${moved.length} tasks moved to ${boardName}.`,
      );
      setUndoable(moved);
      void load("refresh");
    },
    [load, shape.boardById],
  );

  /**
   * Undo is a second move back, not a rollback — the write already happened and
   * nothing in the schema remembers it. Tags that were dropped on the way out
   * do not come back, which is why the copy says so.
   */
  const handleUndo = useCallback(async () => {
    if (!undoable) return;
    const toReverse = undoable;
    setUndoable(null);
    setNotice(null);
    try {
      for (const entry of toReverse) {
        const current = shape.taskById.get(entry.task.id);
        await api.projects.transferKanbanTask(
          projectId,
          current?.boardId ?? entry.task.boardId,
          entry.task.id,
          { toBoardId: entry.fromBoardId, toColumnId: entry.fromColumnId },
        );
      }
      setNotice("Moved back. Any tags that were dropped are still gone.");
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to move the tasks back",
      );
    }
    void load("refresh");
  }, [load, projectId, shape.taskById, undoable]);

  // `/` focuses the search and Escape drops the selection — the two keys a list
  // this long is reached for by, and neither needs a library.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (event.key === "/" && !isTyping) {
        event.preventDefault();
        searchWrapRef.current?.querySelector("input")?.focus();
      }
      if (event.key === "Escape" && !isTyping) {
        setSelectedTaskIds((previous) =>
          previous.size === 0 ? previous : new Set(),
        );
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Board create and delete ----------------------------------------------

  const openCreate = useCallback(() => {
    setName("");
    setDescription("");
    setFormError(null);
    setIsCreateOpen(true);
  }, []);

  // "New List" in the sidebar lands here with ?new=board, so it works from a
  // board page too. The dialog is derived from the URL rather than opened by
  // an effect, and closing strips the param so Back does not reopen it.
  const wantsNewBoard = searchParams.get("new") === "board";
  const isCreateDialogOpen = isCreateOpen || wantsNewBoard;

  const closeCreate = useCallback(() => {
    setIsCreateOpen(false);
    if (!wantsNewBoard) return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("new");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [wantsNewBoard, router, pathname, searchParams]);

  const handleCreate = async () => {
    if (!name.trim()) {
      setFormError("Please enter a board name.");
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      await api.projects.createKanbanBoard(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
      });
      await load("refresh");
      window.dispatchEvent(new Event(BOARDS_CHANGED_EVENT));
      closeCreate();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create board",
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Render ---------------------------------------------------------------

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  const hasFilters =
    query.trim().length > 0 ||
    boardFilter.length > 0 ||
    assigneeFilter.length > 0 ||
    statusFilter.length > 0 ||
    tagFilter.length > 0 ||
    dueFilter !== null ||
    flagFilter.length > 0;

  const selectedTasks = [...selectedTaskIds]
    .map((id) => shape.taskById.get(id))
    .filter((task): task is KanbanTaskSummary => !!task);

  const groupByLabel =
    PROJECT_TASK_GROUP_BY_OPTIONS.find((option) => option.id === groupBy)
      ?.label ?? "";
  const sortLabel =
    SORT_OPTIONS.find((option) => option.id === sort)?.label ?? "";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Kanban</h1>
          <p className="mt-1 text-sm text-muted">
            Every task in this project, across every board.
          </p>
        </div>

        <Button
          variant="primary"
          className="shrink-0 gap-1.5"
          onPress={openCreate}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          New Board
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

      {membersFailed && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>
              The project&apos;s members could not be loaded, so the assignee
              filter and the workload panel are empty. Everything else is up to
              date.
            </Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {notice && (
        <Alert status="success">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{notice}</Alert.Description>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {/* Undo is a second move back, not a rollback — which is why the
                  label is here and the caveat is in the message it leaves. */}
              {undoable && (
                <Button variant="ghost" size="sm" onPress={handleUndo}>
                  Undo
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="text-muted"
                onPress={() => {
                  setNotice(null);
                  setUndoable(null);
                }}
              >
                Dismiss
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      )}

      {boards.length === 0 ? (
        <Card className="p-8">
          <Card.Content className="flex flex-col items-center gap-3 text-center">
            <div className="rounded-full bg-surface-secondary p-3">
              <ViewColumnsIcon
                aria-hidden="true"
                className="size-6 text-muted"
              />
            </div>
            <Card.Title className="text-lg">No boards yet</Card.Title>
            <Card.Description>
              Create your first board to start tracking tasks.
            </Card.Description>
            <Button
              variant="primary"
              className="mt-2 gap-1.5"
              onPress={openCreate}
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              New Board
            </Button>
          </Card.Content>
        </Card>
      ) : (
        <>
          {/* The board list lives in the sidebar, under Kanban. This page is
              about the work across all of them, not about picking one. */}
          <div className="flex flex-col gap-4">
                {/* `main` is the scroll container and nothing above this sets
                    `overflow: hidden`, so the bar sticks without the route
                    needing a layout of its own. */}
                <div className="sticky top-0 z-20 -mx-4 flex flex-col gap-2 border-b border-border bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      ref={searchWrapRef}
                      className="min-w-[14rem] flex-1 sm:max-w-xs"
                    >
                      <SearchField
                        aria-label="Search tasks"
                        value={searchDraft}
                        onChange={setSearchDraft}
                        fullWidth
                      >
                        <SearchField.Group>
                          <SearchField.SearchIcon />
                          <SearchField.Input placeholder="Search tasks..." />
                          <SearchField.ClearButton />
                        </SearchField.Group>
                      </SearchField>
                    </div>

                    <FilterPopover
                      label="Board"
                      options={boards.map((board) => ({
                        id: board.id,
                        label: board.name,
                      }))}
                      selectedIds={boardFilter}
                      onChange={(ids) => setViewParams({ boards: ids })}
                    />
                    <FilterPopover
                      label="Status"
                      options={shape.statusOptions}
                      selectedIds={statusFilter}
                      onChange={(ids) => setViewParams({ status: ids })}
                    />
                    <FilterPopover
                      label="Tag"
                      options={shape.tagOptions}
                      selectedIds={tagFilter}
                      onChange={(ids) => setViewParams({ tags: ids })}
                    />
                    <FilterPopover
                      label="Due"
                      options={[
                        { id: "overdue", label: "Overdue" },
                        { id: "week", label: "Due this week" },
                        { id: "none", label: "No due date" },
                      ]}
                      selectedIds={dueFilter ? [dueFilter] : []}
                      onChange={(ids) =>
                        // One bucket at a time: the three are mutually
                        // exclusive, so picking a second means swapping, not
                        // widening. Whichever id is not the current one wins.
                        setViewParams({
                          due: parseDueBucket(
                            ids.find((id) => id !== dueFilter) ?? null,
                          ),
                        })
                      }
                    />
                    <KanbanAssigneeFilter
                      members={members}
                      selectedUserIds={assigneeFilter}
                      onChange={(ids) => setViewParams({ assignees: ids })}
                    />

                    <Dropdown>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="shrink-0 gap-1.5"
                      >
                        <span className="text-muted">Sort</span>
                        {sortLabel}
                        <ChevronDownIcon
                          aria-hidden="true"
                          className="size-3.5"
                        />
                      </Button>
                      <Dropdown.Popover>
                        <Dropdown.Menu
                          selectionMode="single"
                          disallowEmptySelection
                          selectedKeys={[sort]}
                          onSelectionChange={(keys) => {
                            if (keys === "all") return;
                            const [next] = Array.from(keys);
                            if (next) {
                              setViewParams({ sort: parseSort(String(next)) });
                            }
                          }}
                        >
                          {SORT_OPTIONS.map((option) => (
                            <Dropdown.Item
                              key={option.id}
                              id={option.id}
                              textValue={option.label}
                            >
                              {option.label}
                              <Dropdown.ItemIndicator />
                            </Dropdown.Item>
                          ))}
                        </Dropdown.Menu>
                      </Dropdown.Popover>
                    </Dropdown>

                    <Button
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                      aria-label={
                        direction === "desc"
                          ? "Sorted newest first. Reverse it."
                          : "Sorted oldest first. Reverse it."
                      }
                      onPress={() =>
                        setViewParams({
                          dir: direction === "desc" ? "asc" : "desc",
                        })
                      }
                    >
                      {direction === "desc" ? "Desc" : "Asc"}
                    </Button>

                    <Dropdown>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="shrink-0 gap-1.5"
                      >
                        <span className="text-muted">Group by</span>
                        {groupByLabel}
                        <ChevronDownIcon
                          aria-hidden="true"
                          className="size-3.5"
                        />
                      </Button>
                      <Dropdown.Popover>
                        <Dropdown.Menu
                          selectionMode="single"
                          disallowEmptySelection
                          selectedKeys={[groupBy]}
                          onSelectionChange={(keys) => {
                            if (keys === "all") return;
                            const [next] = Array.from(keys);
                            if (next) {
                              setViewParams({
                                groupBy: parseProjectTaskGroupBy(String(next)),
                              });
                            }
                          }}
                        >
                          {PROJECT_TASK_GROUP_BY_OPTIONS.map((option) => (
                            <Dropdown.Item
                              key={option.id}
                              id={option.id}
                              textValue={option.label}
                            >
                              {option.label}
                              <Dropdown.ItemIndicator />
                            </Dropdown.Item>
                          ))}
                        </Dropdown.Menu>
                      </Dropdown.Popover>
                    </Dropdown>

                    {/* No live connection on this screen, so the bar says how
                        old the numbers are rather than implying they move. */}
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      <span className="hidden text-[11px] text-muted sm:inline">
                        {loadedAt
                          ? `updated ${relativeTime(loadedAt, now)}`
                          : "not loaded"}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        aria-label="Refresh"
                        isPending={isRefreshing}
                        className="text-muted"
                        onPress={() => void load("refresh")}
                      >
                        <ArrowPathIcon
                          aria-hidden="true"
                          className="size-4"
                        />
                      </Button>
                    </div>
                  </div>

                  {hasFilters && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {query.trim() && (
                        <FilterChip
                          label={`“${query.trim()}”`}
                          onRemove={() => setViewParams({ q: "" })}
                        />
                      )}
                      {boardFilter.map((id) => (
                        <FilterChip
                          key={`board-${id}`}
                          label={shape.boardById.get(id)?.name ?? "Board"}
                          onRemove={() =>
                            setViewParams({
                              boards: toggleValue(boardFilter, id),
                            })
                          }
                        />
                      ))}
                      {statusFilter.map((id) => (
                        <FilterChip
                          key={`status-${id}`}
                          label={
                            shape.statusOptions.find(
                              (option) => option.id === id,
                            )?.label ?? id
                          }
                          onRemove={() =>
                            setViewParams({
                              status: toggleValue(statusFilter, id),
                            })
                          }
                        />
                      ))}
                      {tagFilter.map((id) => (
                        <FilterChip
                          key={`tag-${id}`}
                          label={
                            shape.tagOptions.find((option) => option.id === id)
                              ?.label ?? id
                          }
                          onRemove={() =>
                            setViewParams({ tags: toggleValue(tagFilter, id) })
                          }
                        />
                      ))}
                      {dueFilter && (
                        <FilterChip
                          label={DUE_LABELS[dueFilter]}
                          onRemove={() => setViewParams({ due: null })}
                        />
                      )}
                      {flagFilter.map((flag) => (
                        <FilterChip
                          key={`flag-${flag}`}
                          label={FLAG_LABELS[flag]}
                          onRemove={() => toggleFlag(flag)}
                        />
                      ))}
                      {assigneeFilter.length > 0 && (
                        <FilterChip
                          label={
                            assigneeFilter.length === 1
                              ? "1 person"
                              : `${assigneeFilter.length} people`
                          }
                          onRemove={() => setViewParams({ assignees: [] })}
                        />
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted"
                        onPress={clearAllFilters}
                      >
                        Clear all
                      </Button>
                    </div>
                  )}
                </div>

                {tasks.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center">
                    <p className="text-sm text-muted">
                      Nothing on any board yet.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="gap-1.5"
                      onPress={() =>
                        router.push(
                          `/projects/${projectId}/kanban/${boards[0].id}`,
                        )
                      }
                    >
                      <PlusIcon aria-hidden="true" className="size-4" />
                      New task
                    </Button>
                  </div>
                ) : visibleTasks.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center">
                    <p className="text-sm text-muted">
                      No tasks match these filters.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onPress={clearAllFilters}
                    >
                      Clear filters
                    </Button>
                  </div>
                ) : (
                  <KanbanTaskListView
                    groups={groups}
                    boardNameByTaskId={shape.boardNameByTaskId}
                    renderRowActions={renderRowActions}
                    showMeta={false}
                    onOpenTask={openTask}
                  />
                )}
              </div>
        </>
      )}

      {/* Selection has no checkbox column — the list is shared with the board,
          which has none — so it is built from each row's menu, and this bar is
          what says a selection exists and what can be done with it. */}
      {selectedTasks.length > 0 && (
        <div className="fixed inset-x-4 bottom-4 z-40 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3 py-2 shadow-lg sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:-translate-x-1/2">
          <span className="text-sm text-foreground">
            {selectedTasks.length} selected
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              className="gap-1.5"
              onPress={() =>
                setTransferTargets(selectedTasks.map(toTransferTarget))
              }
            >
              <ArrowRightCircleIcon aria-hidden="true" className="size-4" />
              Move to board...
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted"
              onPress={() => setSelectedTaskIds(new Set())}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {transferTargets && transferTargets.length > 0 && (
        <TransferTaskModal
          projectId={projectId}
          boards={boards}
          targets={transferTargets}
          columnById={shape.columnById}
          onClose={() => setTransferTargets(null)}
          onMoved={handleMoved}
        />
      )}

      <Modal.Backdrop
        isOpen={isCreateDialogOpen}
        onOpenChange={(open) => {
          if (open) {
            setIsCreateOpen(true);
            return;
          }
          setFormError(null);
          closeCreate();
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <ViewColumnsIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a board</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                A board starts with To Do, In Progress and Done columns.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="name"
                value={name}
                onChange={(value) => {
                  setName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="Sprint board"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>

              <TextField
                fullWidth
                name="description"
                value={description}
                onChange={setDescription}
              >
                <Label>Description</Label>
                <Input
                  placeholder="What is this board for?"
                  className="border border-border"
                  autoComplete="off"
                />
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={handleCreate}
              >
                {submitting ? "Creating..." : "Create Board"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* Only while no card is open: with one on screen there is nothing to go
          back to. */}
      <RecentlyViewedTask
        task={openTaskId ? null : lastViewedTask}
        onOpen={openTask}
      />

      <TaskDetailModal
        projectId={projectId}
        boardId={openTaskBoard?.id ?? ""}
        taskId={openTaskBoard ? openTaskId : null}
        projectName=""
        boardName={openTaskBoard?.name ?? "Board"}
        columns={openTaskBoard?.columns ?? []}
        boardTags={openTaskBoard?.tags ?? []}
        members={members}
        repositories={repositories}
        projectTasks={projectTasks}
        onOpenTask={openTask}
        onClose={closeTask}
        onChanged={() => load("refresh")}
        onTaskTitle={handleTaskTitle}
        handleRef={(handle) => {
          taskModalRef.current = handle;
        }}
      />
    </div>
  );
}
