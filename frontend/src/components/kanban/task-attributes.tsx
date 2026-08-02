"use client";

import { useRef, useState, type ReactNode } from "react";
import { CalendarDate, parseDate } from "@internationalized/date";
import {
  Avatar,
  Button,
  Calendar,
  DatePicker,
  Input,
  ListBox,
  Select,
  TextField,
} from "@heroui/react";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeBracketSquareIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import type { ProjectMember } from "@/lib/api";

/** Sentinel key: Select can't carry null, and "" collapses to no selection. */
const UNASSIGNED = "__unassigned__";

interface TaskAttributesProps {
  members: ProjectMember[];
  assigneeUserId: string | null;
  onAssigneeChange: (userId: string | null) => void;
  /** Calendar day as YYYY-MM-DD, or null when there is no deadline. */
  dueDate: string | null;
  onDueDateChange: (dueDate: string | null) => void;
  /** Git branch the work lives on, or null when none has been cut yet. */
  branch: string | null;
  onBranchChange: (branch: string | null) => void;
  isDisabled?: boolean;
}

/**
 * One attribute per line: name on the left, its control right-aligned — the
 * same shape as the subtask section header, so the whole block reads as one
 * list of task properties.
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
    <div className="flex min-h-9 items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        {icon}
        {label}
      </span>
      {children}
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
  onBranchChange,
  isDisabled,
}: TaskAttributesProps) {
  // Typing is local; the server hears about it once, on blur or Enter. Saving
  // per keystroke would fire a request for every character of a branch name.
  const [branchDraft, setBranchDraft] = useState(branch ?? "");
  // Adjusted during render rather than in an effect: the draft has to follow
  // the prop when a save lands or another task is opened, and doing it here
  // avoids rendering the previous task's branch for a frame first.
  const [syncedBranch, setSyncedBranch] = useState(branch);
  if (syncedBranch !== branch) {
    setSyncedBranch(branch);
    setBranchDraft(branch ?? "");
  }

  const commitBranch = () => {
    const next = branchDraft.trim();
    if (next === (branch ?? "")) return;
    onBranchChange(next || null);
  };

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
    <section className="mt-6 border-t border-border pt-4">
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
          <Select.Trigger className="min-w-44 !bg-transparent !text-current hover:!bg-transparent">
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
        <p className="pb-1 text-right text-xs text-muted">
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
            <DatePicker.Trigger ref={dueTriggerRef} className="gap-2 text-sm">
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
        <div className="flex items-center gap-1">
          <TextField
            aria-label="Branch"
            value={branchDraft}
            onChange={setBranchDraft}
            isDisabled={isDisabled}
          >
            {/* Borderless until focused, so an empty branch reads as a
                placeholder rather than an empty form field. */}
            <Input
              placeholder="No branch yet"
              autoComplete="off"
              spellCheck={false}
              className="min-w-44 !bg-transparent px-2 text-right font-mono text-xs focus:!bg-field"
              onBlur={commitBranch}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  setBranchDraft(branch ?? "");
                  event.currentTarget.blur();
                }
              }}
            />
          </TextField>
          {!!branch && (
            <Button
              aria-label="Clear the branch"
              variant="ghost"
              size="sm"
              isIconOnly
              className="text-muted"
              isDisabled={isDisabled}
              onPress={() => onBranchChange(null)}
            >
              <XMarkIcon aria-hidden="true" className="size-4" />
            </Button>
          )}
        </div>
      </AttributeRow>
    </section>
  );
}
