"use client";

import { useMemo, useRef, type ReactNode } from "react";
import Link from "next/link";
import { CalendarDate, parseDate } from "@internationalized/date";
import {
  Avatar,
  Button,
  Calendar,
  ComboBox,
  DatePicker,
  Dropdown,
  Input,
  ListBox,
} from "@heroui/react";
import {
  AssigneeAvatars,
  fullName,
  initials,
} from "./assignee-avatars";
import {
  ArrowTopRightOnSquareIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeBracketSquareIcon,
  NoSymbolIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type {
  KanbanTask,
  ProjectMember,
  ProjectRepository,
  ProjectTaskOption,
  Repository,
} from "@/lib/api";

interface TaskAttributesProps {
  /** Used to build the link to a blocker, which may live on another board. */
  projectId: string;
  /** The open task — excluded from its own blocker options. */
  taskId: string;
  members: ProjectMember[];
  /** Everyone currently on the task. Empty means unassigned. */
  assigneeUserIds: string[];
  /** Called with the full new list, not a delta — an empty array unassigns. */
  onAssigneesChange: (userIds: string[]) => void;
  /** Calendar day as YYYY-MM-DD, or null when there is no deadline. */
  dueDate: string | null;
  onDueDateChange: (dueDate: string | null) => void;
  /** Git branch the work lives on, or null when none has been cut yet. Set by
   *  whoever cuts the branch — the plugin — so it is shown, not edited. */
  branch: string | null;
  /** The project's repositories, used to turn the branch into a link. */
  repositories: ProjectRepository[];
  /** The blocking task, resolved by the server; null when nothing blocks it. */
  blockedBy: KanbanTask["blockedBy"];
  /** Every task in the project — a dependency may cross boards. */
  projectTasks: ProjectTaskOption[];
  onBlockedByChange: (taskId: string | null) => void;
  isDisabled?: boolean;
}

/**
 * GitHub's URL for a branch. The name is encoded per path segment, so a
 * `feat/foo` branch keeps the slash GitHub expects instead of arriving as %2F.
 */
function branchUrl(repository: Repository, branch: string): string {
  const path = branch.split("/").map(encodeURIComponent).join("/");
  return `${repository.htmlUrl.replace(/\/$/, "")}/tree/${path}`;
}

/**
 * One attribute per line, on a two-column grid: the labels share one edge and
 * the values share another. Pushing values to the far right instead leaves
 * three ragged ends, since each control is a different width.
 */
function AttributeRow({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-8 grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-3">
      <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
        {icon}
        {label}
      </span>
      {/* Every control carries its own 8px of padding, so the column is pulled
          back by the same amount to line the text up with the grid edge. */}
      <div className="-ml-2 flex min-w-0 items-center">{children}</div>
    </div>
  );
}

function formatDueDate(value: CalendarDate): string {
  // Built from the parts rather than the epoch so the label can't slide a day
  // in a timezone behind UTC.
  return new Date(value.year, value.month - 1, value.day).toLocaleDateString(
    undefined,
    { year: "numeric", month: "long", day: "numeric" },
  );
}

/** The label a task is picked and searched by: "APRAS-001 · Add the tap reader". */
function taskLabel(task: Pick<ProjectTaskOption, "reference" | "title">): string {
  return task.reference ? `${task.reference} · ${task.title}` : task.title;
}

export function TaskAttributes({
  projectId,
  taskId,
  members,
  assigneeUserIds,
  onAssigneesChange,
  dueDate,
  onDueDateChange,
  branch,
  repositories,
  blockedBy,
  projectTasks,
  onBlockedByChange,
  isDisabled,
}: TaskAttributesProps) {
  // A repository row without its repository loaded can't produce a URL, and a
  // half-rendered link is worse than plain text.
  const linkable = repositories.filter((r) => r.repository?.htmlUrl);

  // Assignees who have since been removed from the project. They stay assigned
  // on the server, but the menu only lists current members, so without counting
  // them the row would silently under-report who is on the task.
  const selected = useMemo(
    () =>
      members.filter((member) => assigneeUserIds.includes(member.userId)),
    [members, assigneeUserIds],
  );
  const unknownCount = assigneeUserIds.length - selected.length;

  // A task can't block itself, and the blocker has to be in the list for the
  // ComboBox to render its label — one loaded after the task, or since moved
  // out of view, would otherwise leave the field looking empty.
  const blockerOptions = useMemo(() => {
    const options = projectTasks.filter((task) => task.id !== taskId);
    if (blockedBy && !options.some((task) => task.id === blockedBy.id)) {
      options.unshift({ ...blockedBy, boardName: "", parentTaskId: null });
    }
    return options;
  }, [projectTasks, taskId, blockedBy]);

  // Without a DateField.Group to anchor to, the popover would position itself
  // against the viewport origin, so it is pointed at the trigger by hand.
  const dueTriggerRef = useRef<HTMLButtonElement | null>(null);

  let dueValue: CalendarDate | null = null;
  try {
    dueValue = dueDate ? parseDate(dueDate) : null;
  } catch {
    dueValue = null;
  }

  return (
    // Sits above the description, so the rule that separates it from the rest
    // of the task belongs underneath rather than on top.
    <section className="mb-6 shrink-0 border-b border-border pb-4">
      <AttributeRow
        icon={<UserCircleIcon aria-hidden="true" className="size-3.5" />}
        label="Assignee"
      >
        {/* A Dropdown rather than a Select: react-aria's Select is
            single-selection by construction, so a multi-assignee picker has to
            be a Menu, which does take selectionMode="multiple". The menu stays
            open across clicks, so several people can be added in one go. */}
        <Dropdown>
          <Button
            variant="ghost"
            isDisabled={isDisabled}
            className="!w-fit gap-2 !px-2 !bg-transparent !text-current hover:!bg-default"
          >
            {selected.length === 0 && unknownCount === 0 ? (
              <span className="text-muted">Unassigned</span>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                <AssigneeAvatars
                  assignees={selected}
                  max={selected.length > 1 ? 3 : 1}
                />
                <span className="truncate">
                  {selected.length === 1
                    ? fullName(selected[0])
                    : `${assigneeUserIds.length} assignees`}
                </span>
              </span>
            )}
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu
              aria-label="Assignees"
              selectionMode="multiple"
              selectedKeys={new Set(assigneeUserIds)}
              onSelectionChange={(keys) =>
                // "all" arrives only from a select-all affordance this menu does
                // not render, but the type includes it, so it is mapped to every
                // member rather than left to fall through as an empty list.
                onAssigneesChange(
                  keys === "all"
                    ? members.map((member) => member.userId)
                    : [...keys].map(String),
                )
              }
            >
              {members.map((member) => (
                <Dropdown.Item
                  key={member.userId}
                  id={member.userId}
                  textValue={fullName(member)}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar size="sm" className="size-5 shrink-0 text-[10px]">
                      <Avatar.Fallback>{initials(member)}</Avatar.Fallback>
                    </Avatar>
                    <span className="truncate">{fullName(member)}</span>
                  </span>
                  {/* Without this a multi-select menu gives no sign of what is
                      already chosen — the rows look identical whether or not
                      the person is on the task, and only hover distinguishes
                      them. It renders only when the item is selected. */}
                  <Dropdown.ItemIndicator type="checkmark" />
                </Dropdown.Item>
              ))}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </AttributeRow>

      {unknownCount > 0 && (
        <p className="pb-1 pl-[7.5rem] text-xs text-muted">
          {unknownCount === 1
            ? "One assigned user is no longer a member of this project."
            : `${unknownCount} assigned users are no longer members of this project.`}
        </p>
      )}

      <AttributeRow
        icon={<CalendarDaysIcon aria-hidden="true" className="size-3.5" />}
        label="Deadline"
      >
        <div className="flex items-center gap-1">
          <DatePicker
            aria-label="Deadline"
            value={dueValue}
            onChange={(value) =>
              onDueDateChange(value ? value.toString() : null)
            }
            isDisabled={isDisabled}
          >
            <DatePicker.Trigger
              ref={dueTriggerRef}
              className="!w-fit gap-2 !px-2 text-sm"
            >
              {dueValue ? (
                formatDueDate(dueValue)
              ) : (
                <span className="text-muted">Set a deadline</span>
              )}
              <DatePicker.TriggerIndicator />
            </DatePicker.Trigger>
            <DatePicker.Popover triggerRef={dueTriggerRef}>
              <Calendar>
                <Calendar.Header>
                  <Calendar.NavButton slot="previous">
                    <ChevronLeftIcon aria-hidden="true" className="size-4" />
                  </Calendar.NavButton>
                  <Calendar.Heading />
                  <Calendar.NavButton slot="next">
                    <ChevronRightIcon aria-hidden="true" className="size-4" />
                  </Calendar.NavButton>
                </Calendar.Header>
                <Calendar.Grid>
                  <Calendar.GridHeader>
                    {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                  </Calendar.GridHeader>
                  <Calendar.GridBody>
                    {(date) => <Calendar.Cell date={date} />}
                  </Calendar.GridBody>
                </Calendar.Grid>
              </Calendar>
            </DatePicker.Popover>
          </DatePicker>
          {dueValue && (
            <Button
              aria-label="Clear the deadline"
              variant="ghost"
              size="sm"
              isIconOnly
              className="text-muted"
              isDisabled={isDisabled}
              onPress={() => onDueDateChange(null)}
            >
              <XMarkIcon aria-hidden="true" className="size-4" />
            </Button>
          )}
        </div>
      </AttributeRow>

      <AttributeRow
        icon={<CodeBracketSquareIcon aria-hidden="true" className="size-3.5" />}
        label="Branch"
      >
        {!branch ? (
          <span className="px-2 text-xs text-muted">No branch yet</span>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {/* One repository: the name itself is the link. Two: the name can't
                belong to both, so each repository gets its own link — the
                branch may well exist in only one of them. */}
            {linkable.length === 1 ? (
              <a
                href={branchUrl(linkable[0].repository, branch)}
                target="_blank"
                rel="noreferrer noopener"
                className="flex min-w-0 items-center gap-1 px-2 font-mono text-xs text-accent hover:underline"
                title={`${linkable[0].repository.fullName} · ${branch}`}
              >
                <span className="truncate">{branch}</span>
                <ArrowTopRightOnSquareIcon
                  aria-hidden="true"
                  className="size-3 shrink-0"
                />
              </a>
            ) : (
              <>
                <span className="truncate px-2 font-mono text-xs">
                  {branch}
                </span>
                {linkable.map(({ id, role, repository }) => (
                  <a
                    key={id}
                    href={branchUrl(repository, branch)}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex shrink-0 items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/20"
                    title={`${repository.fullName} · ${branch}`}
                  >
                    {role === "single" ? repository.name : role}
                    <ArrowTopRightOnSquareIcon
                      aria-hidden="true"
                      className="size-2.5"
                    />
                  </a>
                ))}
              </>
            )}
          </div>
        )}
      </AttributeRow>

      {/* A dependency crosses boards, so the options are the project's tasks
          rather than this board's — and the picker is searchable, since a
          project of any age has more tasks than a dropdown can list. */}
      <AttributeRow
        icon={<NoSymbolIcon aria-hidden="true" className="size-3.5" />}
        label="Blocked By"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <ComboBox
            aria-label="Blocked by"
            className="min-w-0 max-w-[24rem] flex-1"
            isDisabled={isDisabled}
            selectedKey={blockedBy?.id ?? null}
            onSelectionChange={(key) =>
              onBlockedByChange(key === null ? null : String(key))
            }
          >
            <ComboBox.InputGroup className="w-full">
              {/* Transparent like the Select and DatePicker beside it: the
                  field's own chrome would be the only box in the panel. */}
              <Input
                placeholder="Nothing is blocking this"
                className="!bg-transparent !border-transparent !px-2 text-sm hover:!bg-default"
              />
              <ComboBox.Trigger />
            </ComboBox.InputGroup>
            <ComboBox.Popover>
              <ListBox
                items={blockerOptions}
                renderEmptyState={() => (
                  <p className="px-3 py-2 text-xs text-muted">
                    No other tasks in this project.
                  </p>
                )}
              >
                {(task: ProjectTaskOption) => (
                  <ListBox.Item id={task.id} textValue={taskLabel(task)}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{taskLabel(task)}</span>
                      <span className="truncate text-[11px] text-muted">
                        {[task.boardName, task.columnName]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                )}
              </ListBox>
            </ComboBox.Popover>
          </ComboBox>
          {blockedBy && (
            <>
              {/* A full link, not an in-page open: the blocker may well sit on
                  another board, and one route handles both cases. */}
              <Link
                href={`/projects/${projectId}/kanban/${blockedBy.boardId}?taskId=${blockedBy.id}`}
                className="flex shrink-0 items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/20"
                title={`Open ${taskLabel(blockedBy)} · ${blockedBy.columnName}`}
              >
                Open
                <ArrowTopRightOnSquareIcon
                  aria-hidden="true"
                  className="size-2.5"
                />
              </Link>
              <Button
                aria-label="Clear the blocker"
                variant="ghost"
                size="sm"
                isIconOnly
                className="shrink-0 text-muted"
                isDisabled={isDisabled}
                onPress={() => onBlockedByChange(null)}
              >
                <XMarkIcon aria-hidden="true" className="size-4" />
              </Button>
            </>
          )}
        </div>
      </AttributeRow>
    </section>
  );
}
