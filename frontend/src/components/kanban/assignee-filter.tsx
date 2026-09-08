"use client";

import { useMemo, useRef, useState } from "react";
import { Button, ListBox, Popover, SearchField } from "@heroui/react";
import {
  CheckIcon,
  ChevronDownIcon,
  FunnelIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  UserAvatar,
  UserAvatarGroup,
  fullName,
} from "@/components/user-avatar";
import type { ProjectMember } from "@/lib/api";
import { UNASSIGNED_FILTER_KEY } from "@/lib/kanban-view";

/**
 * One row of the picker. `id` is what goes in the URL: a user id, or the
 * unassigned sentinel.
 */
interface AssigneeOption {
  id: string;
  name: string;
  /** Second line, and the other half of what a search matches. */
  detail: string;
  /** Absent for the unassigned row, which is nobody. */
  member: ProjectMember | null;
}

/**
 * A checkbox drawn by hand rather than a HeroUI `Checkbox`.
 *
 * The row is already the click target — a real checkbox inside it would be a
 * second focusable control fighting the ListBox for the same keystroke, and
 * clicking it would toggle the row twice. This one is a picture of the row's
 * own selection state, which is what `isSelected` is for.
 */
function OptionCheckbox({ isSelected }: { isSelected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
        isSelected
          ? "border-accent bg-accent text-accent-foreground"
          : "border-border bg-surface"
      }`}
    >
      {isSelected && <CheckIcon className="size-3" strokeWidth={3} />}
    </span>
  );
}

/**
 * Filters the board down to the people picked here.
 *
 * A Popover rather than a Dropdown: a Dropdown is a react-aria `MenuTrigger`,
 * which moves focus into the menu and claims every printable key for typeahead
 * — so a search field inside one never sees what is typed. A Popover is a
 * plain dialog, which leaves the field to hold focus and lets the ListBox below
 * it take the selection.
 */
export function KanbanAssigneeFilter({
  members,
  selectedUserIds,
  onChange,
}: {
  members: ProjectMember[];
  /** User ids, plus the unassigned sentinel. Empty means no filter. */
  selectedUserIds: string[];
  /** Called with the whole new list — an empty array clears the filter. */
  onChange: (userIds: string[]) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const options = useMemo<AssigneeOption[]>(
    () => [
      {
        id: UNASSIGNED_FILTER_KEY,
        name: "Unassigned",
        detail: "Cards with nobody on them",
        member: null,
      },
      ...members.map((member) => ({
        id: member.userId,
        name: fullName(member) || member.email,
        detail: member.email,
        member,
      })),
    ],
    [members],
  );

  // Name *and* email: a team with two Anas is found by address, and the address
  // is on screen, so it should be searchable.
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (option) =>
        option.name.toLowerCase().includes(needle) ||
        option.detail.toLowerCase().includes(needle),
    );
  }, [options, query]);

  // The people picked who can still be drawn. A filter can name someone who has
  // since left the project: they stay in the selection, because the board really
  // is filtered by them and quietly widening what is on screen is worse — but
  // there is no avatar for them, so the trigger falls back to counting.
  const selectedMembers = useMemo(
    () => members.filter((member) => selectedUserIds.includes(member.userId)),
    [members, selectedUserIds],
  );
  const hasUnassigned = selectedUserIds.includes(UNASSIGNED_FILTER_KEY);
  const count = selectedUserIds.length;

  /** What the trigger says at a glance: who, or how many. */
  let label = <span className="text-muted">Assignee</span>;
  if (count === 1 && selectedMembers.length === 1) {
    label = <span className="truncate">{fullName(selectedMembers[0])}</span>;
  } else if (count === 1 && hasUnassigned) {
    label = <span className="truncate">Unassigned</span>;
  } else if (count === 1) {
    // Someone filtered on who is no longer a member. Still a live filter, so
    // the trigger has to say so rather than reading as "no filter".
    label = <span className="truncate">1 person</span>;
  } else if (count > 1) {
    label = <span className="truncate">{count} people</span>;
  }

  return (
    <div className="flex items-center">
      <Popover
        isOpen={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          // A stale search is the one thing that makes a reopened picker look
          // broken: the people who are ticked are filtered out of the list they
          // were ticked in, so the panel reads as empty.
          if (!open) setQuery("");
        }}
      >
        <Button
          variant="secondary"
          size="sm"
          aria-label={
            count === 0
              ? "Filter by assignee"
              : `Filter by assignee, ${count} selected`
          }
          // The clear button tucks against this one when there is a filter, so
          // the pair reads as one control rather than two buttons.
          className={`max-w-[14rem] gap-1.5 ${
            count > 0 ? "!rounded-r-none !border-r-0" : ""
          }`}
        >
          <FunnelIcon aria-hidden="true" className="size-4 shrink-0" />
          {selectedMembers.length > 0 && (
            <UserAvatarGroup users={selectedMembers} max={3} />
          )}
          {label}
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>

        <Popover.Content placement="bottom end">
          <Popover.Dialog
            aria-label="Filter by assignee"
            className="w-[17rem] !p-0"
          >
            <div className="border-b border-border p-2">
              <SearchField
                aria-label="Search people"
                value={query}
                onChange={setQuery}
                fullWidth
              >
                <SearchField.Group>
                  <SearchField.SearchIcon />
                  <SearchField.Input
                    placeholder="Search people..."
                    autoFocus
                    // The field holds the popover's focus, so the list has to
                    // be reachable from it — Down walks into the options and
                    // the ListBox's own keyboard handling takes over from
                    // there. On the input rather than the SearchField, which
                    // is a wrapper that does not forward key handlers;
                    // react-aria merges this with its own Escape/Enter
                    // handling rather than replacing it.
                    onKeyDown={(event) => {
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        listRef.current?.focus();
                      }
                    }}
                  />
                  <SearchField.ClearButton />
                </SearchField.Group>
              </SearchField>
            </div>

            <ListBox
              ref={listRef}
              aria-label="Filter by assignee"
              selectionMode="multiple"
              // Toggling never closes the popover: the whole point of a
              // multi-select is picking several without reopening it.
              selectedKeys={new Set(selectedUserIds)}
              onSelectionChange={(keys) => {
                // "all" arrives only from a select-all affordance this list
                // does not render, but the type includes it.
                if (keys === "all") {
                  onChange(options.map((option) => option.id));
                  return;
                }
                // A search narrows the list, and the ListBox only reports on
                // the rows it is rendering. Anyone ticked who has since been
                // typed out of view is carried across by hand, so searching for
                // a second person cannot silently drop the first.
                const visible = new Set(filtered.map((option) => option.id));
                const offscreen = selectedUserIds.filter(
                  (id) => !visible.has(id),
                );
                const onscreen = [...keys]
                  .map(String)
                  .filter((id) => visible.has(id));
                onChange([...offscreen, ...onscreen]);
              }}
              items={filtered}
              className="max-h-64 overflow-y-auto !border-0 !shadow-none"
              renderEmptyState={() => (
                <p className="px-3 py-4 text-center text-xs text-muted">
                  No one matches &ldquo;{query.trim()}&rdquo;.
                </p>
              )}
            >
              {(option: AssigneeOption) => (
                <ListBox.Item id={option.id} textValue={option.name}>
                  {({ isSelected }) => (
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <OptionCheckbox isSelected={isSelected} />
                      {option.member ? (
                        <UserAvatar user={option.member} size="xs" />
                      ) : (
                        // Placeholder circle, so the names line up whether or
                        // not the row has a face.
                        <span className="size-5 shrink-0 rounded-full border border-dashed border-border" />
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm">{option.name}</span>
                        <span className="truncate text-[11px] text-muted">
                          {option.detail}
                        </span>
                      </span>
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

      {/* Outside the Popover, so it clears the filter instead of opening it. */}
      {count > 0 && (
        <Button
          variant="secondary"
          size="sm"
          isIconOnly
          aria-label="Clear the assignee filter"
          className="!rounded-l-none text-muted"
          onPress={() => onChange([])}
        >
          <XMarkIcon aria-hidden="true" className="size-4" />
        </Button>
      )}
    </div>
  );
}
