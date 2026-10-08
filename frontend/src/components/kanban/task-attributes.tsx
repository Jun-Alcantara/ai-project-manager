"use client";

import { useMemo, useRef, type ReactNode } from "react";
import Link from "next/link";
import { CalendarDate, parseDate } from "@internationalized/date";
import {
  Button,
  Calendar,
  ComboBox,
  DatePicker,
  Dropdown,
  Input,
  ListBox,
} from "@heroui/react";
import {
  ArrowTopRightOnSquareIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeBracketSquareIcon,
  NoSymbolIcon,
  PencilSquareIcon,
  TagIcon,
  ViewColumnsIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { UserAvatar, UserAvatarGroup, fullName } from "@/components/user-avatar";
import { TagChip } from "@/components/kanban/tag-chip";
import type {
  KanbanTag,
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
  /** The board's columns, in board order — these are the statuses. */
  columns: { id: string; name: string }[];
  /** The column the task sits in. */
  columnId: string;
  /** Moves the task to another column, which is what changing status means. */
  onStatusChange: (columnId: string) => void;
  /** Who filed the ticket. Null when it predates the record, or the account is gone. */
  createdBy: KanbanTask["createdBy"];
  /** The MCP token an agent filed it through, when one did. */
  createdByAgentName: string | null;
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
  /** The tags on this task, name and colour resolved by the server. */
  tags: KanbanTask["tags"];
  /** Everything this board defines, including tags no card wears yet. */
  boardTags: KanbanTag[];
  /** Called with the full new list, not a delta — an empty array untags. */
  onTagsChange: (tagIds: string[]) => void;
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
 * The shared shape of an editable value: reads as plain text, takes a soft
 * fill on hover and focus to say it can be clicked.
 *
 * Four values here come from three different HeroUI primitives, each shipping
 * its own field chrome — a boxed select, a bare date trigger and a full-width
 * input. One definition is what keeps them from drifting apart again.
 *
 * The `!` prefixes are load-bearing: Tailwind utilities sit in a layer below
 * HeroUI's component CSS, so an unprefixed background loses to the control's
 * own.
 */
const VALUE_CONTROL_BASE =
  "!h-auto min-h-7 !w-fit !max-w-full gap-1.5 !rounded-md !border-transparent " +
  "!bg-transparent !pl-2 !py-0.5 !font-sans text-sm !font-normal !leading-5 " +
  "!text-foreground !shadow-none transition-colors hover:!bg-default " +
  "data-[focused]:!bg-default data-[pressed]:!bg-default";

/** For controls whose indicator sits in the flex row, like the DatePicker. */
const VALUE_CONTROL = `${VALUE_CONTROL_BASE} !pr-2`;

/**
 * HeroUI positions the Select's chevron absolutely instead of laying it out in
 * the row, so the trigger has to reserve the space itself. With a plain
 * `pr-2` the chevron is painted straight over the end of the assignee's name.
 */
const VALUE_CONTROL_INSET_INDICATOR = `${VALUE_CONTROL_BASE} !pr-7`;

/**
 * Chevrons, calendar glyphs and clear buttons are what made these rows read as
 * form controls rather than facts. They stay out of the way until the pointer
 * is on the row, so at rest each line is a label and its value.
 *
 * Opacity rather than `hidden`: the space stays reserved, so nothing shifts as
 * they appear. Below `md` they are always shown — there is no hover on a
 * touch screen, and an invisible-but-tappable control is worse than a visible
 * one.
 */
const VALUE_AFFORDANCE =
  "shrink-0 !text-muted opacity-0 transition-opacity group-hover:opacity-100 " +
  "group-focus-within:opacity-100 max-md:opacity-100";

/**
 * A value that has no editor behind it. Matches the metrics of VALUE_CONTROL
 * so the column edge holds, but takes no hover fill — nothing happens on
 * click, and pretending otherwise is worse than looking inert.
 */
const VALUE_STATIC =
  "inline-flex min-h-7 items-center px-2 py-0.5 font-sans text-sm font-normal leading-5";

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
          back by the same amount to line the text up with the grid edge.
          `group` is what lets the row's affordances wait for a hover. */}
      <div className="group -ml-2 flex min-w-0 items-center">{children}</div>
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
  columns,
  columnId,
  onStatusChange,
  createdBy,
  createdByAgentName,
  assigneeUserIds,
  onAssigneesChange,
  dueDate,
  onDueDateChange,
  branch,
  repositories,
  blockedBy,
  projectTasks,
  onBlockedByChange,
  tags,
  boardTags,
  onTagsChange,
  isDisabled,
}: TaskAttributesProps) {
  // A repository row without its repository loaded can't produce a URL, and a
  // half-rendered link is worse than plain text.
  const linkable = repositories.filter((r) => r.repository?.htmlUrl);

  // Assignees who have since been removed from the project. They stay assigned
  // on the server, but the menu only lists current members, so without counting
  // them the row would silently under-report who is on the task.
  const selected = useMemo(
    () => members.filter((member) => assigneeUserIds.includes(member.userId)),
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

  const tagIds = useMemo(() => tags.map((tag) => tag.id), [tags]);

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
      {/* First, because it is the attribute most often changed and the one
          anyone opening a card looks for. A board's columns *are* its
          statuses, so this picker is the board's columns and changing it moves
          the card — the same move a drag across the board makes, which is why
          it files the same notice. */}
      <AttributeRow
        icon={<ViewColumnsIcon aria-hidden="true" className="size-3.5" />}
        label="Status"
      >
        <Dropdown>
          <Button
            variant="ghost"
            isDisabled={isDisabled || columns.length === 0}
            className={VALUE_CONTROL_INSET_INDICATOR}
          >
            {/* A column deleted underneath an open card leaves an id matching
                nothing. Saying so beats rendering an empty control. */}
            <span className="truncate">
              {columns.find((column) => column.id === columnId)?.name ?? (
                <span className="text-muted">No status</span>
              )}
            </span>
            <ChevronDownIcon aria-hidden="true" className={VALUE_AFFORDANCE} />
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu
              aria-label="Status"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={new Set([columnId])}
              onSelectionChange={(keys) => {
                if (keys === "all") return;
                const [next] = [...keys];
                if (next && String(next) !== columnId) {
                  onStatusChange(String(next));
                }
              }}
            >
              {columns.map((column) => (
                <Dropdown.Item
                  key={column.id}
                  id={column.id}
                  textValue={column.name}
                >
                  {column.name}
                  <Dropdown.ItemIndicator />
                </Dropdown.Item>
              ))}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </AttributeRow>

      {/* A fact about the ticket, not a setting on it: who filed it cannot be
          changed, so this row takes the static treatment — no hover fill, no
          chevron, nothing that reads as clickable. */}
      <AttributeRow
        icon={<PencilSquareIcon aria-hidden="true" className="size-3.5" />}
        label="Created By"
      >
        {createdBy ? (
          <span className={`${VALUE_STATIC} flex min-w-0 items-center gap-2`}>
            <UserAvatar user={createdBy} />
            <span className="truncate">{fullName(createdBy)}</span>
            {/* An agent spends somebody's token, so both are named: the card
                was filed by Claude, on this person's behalf. */}
            {createdByAgentName && (
              <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                via {createdByAgentName}
              </span>
            )}
          </span>
        ) : (
          <span className={`${VALUE_STATIC} text-muted`}>
            {createdByAgentName ? `via ${createdByAgentName}` : "Unknown"}
          </span>
        )}
      </AttributeRow>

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
            className={VALUE_CONTROL_INSET_INDICATOR}
          >
            {selected.length === 0 && unknownCount === 0 ? (
              <span className="text-muted">Unassigned</span>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                <UserAvatarGroup
                  users={selected}
                  max={selected.length > 1 ? 3 : 1}
                />
                <span className="truncate">
                  {selected.length === 1
                    ? fullName(selected[0])
                    : `${assigneeUserIds.length} assignees`}
                </span>
              </span>
            )}
            <ChevronDownIcon aria-hidden="true" className={VALUE_AFFORDANCE} />
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu
              aria-label="Assignees"
              selectionMode="multiple"
              selectedKeys={new Set(assigneeUserIds)}
              onSelectionChange={(keys) =>
                // "all" arrives only from a select-all affordance this menu does
                // not render, but the type includes it, so it is mapped to every
                // member rather than falling through as an empty list.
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
                    <UserAvatar user={member} size="xs" />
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
            <DatePicker.Trigger ref={dueTriggerRef} className={VALUE_CONTROL}>
              {dueValue ? (
                formatDueDate(dueValue)
              ) : (
                <span className="text-muted">Set a deadline</span>
              )}
              <DatePicker.TriggerIndicator className={VALUE_AFFORDANCE} />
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
              className={VALUE_AFFORDANCE}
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
          // Cut by whoever makes the branch, never typed here, so this one is
          // read-only — it gets the metrics of the others and none of the
          // click affordance.
          <span className={`${VALUE_STATIC} text-muted`}>No branch yet</span>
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
                className={`${VALUE_STATIC} min-w-0 gap-1.5 rounded-md text-accent transition-colors hover:bg-default`}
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
                <span className={`${VALUE_STATIC} min-w-0 text-foreground`}>
                  <span className="truncate">{branch}</span>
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
            className="min-w-0 max-w-[24rem]"
            isDisabled={isDisabled}
            selectedKey={blockedBy?.id ?? null}
            onSelectionChange={(key) =>
              onBlockedByChange(key === null ? null : String(key))
            }
          >
            {/* The chrome lives on the group, not the input — flattening only
                the input leaves the box that made this row the odd one out. */}
            {/* Its chevron is absolutely placed like the Select's, so it needs
                the same reserved gutter — otherwise a long blocker title runs
                underneath it. */}
            <ComboBox.InputGroup
              className={`${VALUE_CONTROL_INSET_INDICATOR} min-w-0 max-md:!w-full`}
            >
              {/* From `md` up, `field-sizing: content` lets this hug its text
                  the way the trigger rows above do, so the chevron sits beside
                  the value instead of stranded at a box's edge. Where that is
                  unsupported the width falls back to the basis, which is the
                  old fixed-width field — no worse than before.
                  On a phone it fills the cell and shrinks instead: hugging
                  there pushes the text under the Open chip beside it. */}
              <Input
                placeholder="Nothing is blocking this"
                className="!h-auto !min-h-0 w-full min-w-0 max-w-full !border-transparent !bg-transparent !px-0 !py-0 !font-sans text-sm !font-normal !leading-5 !text-foreground !shadow-none placeholder:!text-muted md:w-[13rem] md:min-w-[10rem] md:[field-sizing:content]"
              />
              <ComboBox.Trigger className={VALUE_AFFORDANCE} />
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
                className={VALUE_AFFORDANCE}
                isDisabled={isDisabled}
                onPress={() => onBlockedByChange(null)}
              >
                <XMarkIcon aria-hidden="true" className="size-4" />
              </Button>
            </>
          )}
        </div>
      </AttributeRow>

      {/* Tags are board-scoped, so this offers what the board defines and
          nothing else. A board with none says so and points at where they are
          made, rather than opening an empty menu with no way out of it. */}
      <AttributeRow
        icon={<TagIcon aria-hidden="true" className="size-3.5" />}
        label="Tags"
      >
        {boardTags.length === 0 ? (
          <span className={`${VALUE_STATIC} text-muted`}>
            No tags on this board yet — add some under Board Settings.
          </span>
        ) : (
          // A Dropdown rather than a Select, for the same reason the assignee
          // row is one: react-aria's Select cannot do multiple selection, and
          // the menu staying open is what lets several tags go on in one go.
          <Dropdown>
            <Button
              variant="ghost"
              isDisabled={isDisabled}
              className={VALUE_CONTROL_INSET_INDICATOR}
            >
              {tags.length === 0 ? (
                <span className="text-muted">No tags</span>
              ) : (
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  {tags.map((tag) => (
                    <TagChip key={tag.id} name={tag.name} color={tag.color} />
                  ))}
                </span>
              )}
              <ChevronDownIcon aria-hidden="true" className={VALUE_AFFORDANCE} />
            </Button>
            <Dropdown.Popover>
              <Dropdown.Menu
                aria-label="Tags"
                selectionMode="multiple"
                selectedKeys={new Set(tagIds)}
                onSelectionChange={(keys) =>
                  // "all" arrives only from a select-all affordance this menu
                  // does not render, but the type includes it, so it is mapped
                  // to every tag rather than falling through as an empty list.
                  onTagsChange(
                    keys === "all"
                      ? boardTags.map((tag) => tag.id)
                      : [...keys].map(String),
                  )
                }
              >
                {boardTags.map((tag) => (
                  <Dropdown.Item key={tag.id} id={tag.id} textValue={tag.name}>
                    <TagChip name={tag.name} color={tag.color} />
                    <Dropdown.ItemIndicator />
                  </Dropdown.Item>
                ))}
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        )}
      </AttributeRow>
    </section>
  );
}
