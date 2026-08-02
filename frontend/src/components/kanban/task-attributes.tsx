"use client";

import { useRef, type ReactNode } from "react";
import { CalendarDate, parseDate } from "@internationalized/date";
import {
  Avatar,
  Button,
  Calendar,
  DatePicker,
  ListBox,
  Select,
} from "@heroui/react";
import {
  ArrowTopRightOnSquareIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeBracketSquareIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type { ProjectMember, ProjectRepository, Repository } from "@/lib/api";

/** Sentinel key: Select can't carry null, and "" collapses to no selection. */
const UNASSIGNED = "__unassigned__";

interface TaskAttributesProps {
  members: ProjectMember[];
  assigneeUserId: string | null;
  onAssigneeChange: (userId: string | null) => void;
  /** Calendar day as YYYY-MM-DD, or null when there is no deadline. */
  dueDate: string | null;
  onDueDateChange: (dueDate: string | null) => void;
  /** Git branch the work lives on, or null when none has been cut yet. Set by
   *  whoever cuts the branch — the plugin — so it is shown, not edited. */
  branch: string | null;
  /** The project's repositories, used to turn the branch into a link. */
  repositories: ProjectRepository[];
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

function initials(member: Pick<ProjectMember, "firstName" | "lastName">) {
  return `${member.firstName.charAt(0)}${member.lastName.charAt(0)}`.toUpperCase();
}

function formatDueDate(value: CalendarDate): string {
  // Built from the parts rather than the epoch so the label can't slide a day
  // in a timezone behind UTC.
  return new Date(value.year, value.month - 1, value.day).toLocaleDateString(
    undefined,
    { year: "numeric", month: "long", day: "numeric" },
  );
}

export function TaskAttributes({
  members,
  assigneeUserId,
  onAssigneeChange,
  dueDate,
  onDueDateChange,
  branch,
  repositories,
  isDisabled,
}: TaskAttributesProps) {
  // A repository row without its repository loaded can't produce a URL, and a
  // half-rendered link is worse than plain text.
  const linkable = repositories.filter((r) => r.repository?.htmlUrl);

  // A stale assignee (member since removed from the project) would otherwise
  // leave the trigger blank, hiding that anyone is assigned at all.
  const isKnownMember =
    assigneeUserId !== null && members.some((m) => m.userId === assigneeUserId);
  const selectedKey =
    assigneeUserId === null || !isKnownMember ? UNASSIGNED : assigneeUserId;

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
        <Select
          aria-label="Assignee"
          selectedKey={selectedKey}
          onSelectionChange={(key) =>
            onAssigneeChange(String(key) === UNASSIGNED ? null : String(key))
          }
          isDisabled={isDisabled}
        >
          {/* Tailwind utilities sit in a layer below HeroUI's component CSS, so
              the trigger's `bg-field`/`text-field-foreground` only yield to an
              important override. Inheriting the color keeps the value the same
              weight as the Deadline value beside it. */}
          <Select.Trigger className="!w-fit gap-2 !px-2 !bg-transparent !text-current hover:!bg-transparent">
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id={UNASSIGNED} textValue="Unassigned">
                <span className="text-muted">Unassigned</span>
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {members.map((member) => (
                <ListBox.Item
                  key={member.userId}
                  id={member.userId}
                  textValue={`${member.firstName} ${member.lastName}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar size="sm" className="size-5 shrink-0 text-[10px]">
                      <Avatar.Fallback>{initials(member)}</Avatar.Fallback>
                    </Avatar>
                    <span className="truncate">
                      {member.firstName} {member.lastName}
                    </span>
                  </span>
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </AttributeRow>

      {assigneeUserId !== null && !isKnownMember && (
        <p className="pb-1 pl-[7.5rem] text-xs text-muted">
          The assigned user is no longer a member of this project.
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
    </section>
  );
}
