"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button, Dropdown, ListBox, Popover } from "@heroui/react";
import {
  CheckIcon,
  ChevronDownIcon,
  FunnelIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";

/** One value a filter can be set to — a board, a status, a person. */
export interface FilterOption {
  id: string;
  label: string;
  /** Drawn before the label — a tag's own colour, a person's avatar. */
  swatch?: ReactNode;
}

/**
 * One thing that can be filtered on, and the URL state behind it.
 *
 * The values live where they already lived: each field owns one query
 * parameter and reads and writes it through `selectedIds`/`onChange`. The
 * builder only decides which fields are on screen and in what order.
 */
export interface FilterFieldSpec {
  id: string;
  /** What the field dropdown says: "Status", "Tag". */
  label: string;
  options: FilterOption[];
  selectedIds: string[];
  /** Called with the whole new list — an empty array clears the field. */
  onChange: (ids: string[]) => void;
  /** One value at a time: the due buckets are mutually exclusive. */
  single?: boolean;
  /** What the value control says while nothing is picked. */
  placeholder: string;
  /** Shown in place of the list when the project has nothing to filter by. */
  emptyText?: string;
}

interface Row {
  /** Stable across re-orders, so React keeps each row's open popover. */
  key: string;
  /** Null while the row is still asking which field it is. */
  fieldId: string | null;
}

/**
 * A control that looks like a dropdown but is only a label.
 *
 * The row reads `Where <field> Is <value>` because that is the shape this is
 * copied from, but only the field and the value are choices here — every row
 * is ANDed and the only operator is "is". Drawing those two as real dropdowns
 * would promise a choice that does not exist, and dropping them would lose the
 * sentence, so they are drawn flat and muted instead.
 */
function StaticCell({ children, title }: { children: ReactNode; title: string }) {
  return (
    <span
      title={title}
      className="flex h-8 shrink-0 cursor-default items-center gap-1 rounded-lg border border-border/60 bg-surface-secondary px-2.5 text-[13px] text-muted"
    >
      {children}
      <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-40" />
    </span>
  );
}

/** The checkbox each value row draws for itself — see `KanbanAssigneeFilter`. */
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

/** What the value control says once something is picked: the first, plus a count. */
function valueSummary(field: FilterFieldSpec): string | null {
  if (field.selectedIds.length === 0) return null;
  const [first, ...rest] = field.selectedIds;
  const label =
    field.options.find((option) => option.id === first)?.label ?? first;
  return rest.length > 0 ? `${label} +${rest.length}` : label;
}

/**
 * The value picker, a Popover rather than a Dropdown for the reason
 * `KanbanAssigneeFilter` gives: a Dropdown moves focus into the menu and claims
 * printable keys, which a list sitting inside another dialog should not do.
 */
function ValueCell({ field }: { field: FilterFieldSpec }) {
  const summary = valueSummary(field);
  // Held here rather than left to the trigger, because Escape has to be taken
  // off the list before it reaches it — see the handler below.
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Popover isOpen={isOpen} onOpenChange={setIsOpen}>
      <Button
        variant="secondary"
        size="sm"
        aria-label={`${field.label} value`}
        className="h-8 min-w-0 flex-1 justify-between gap-1.5"
      >
        <span className={`truncate ${summary ? "" : "text-muted"}`}>
          {summary ?? field.placeholder}
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
      </Button>

      <Popover.Content placement="bottom end">
        <Popover.Dialog aria-label={field.label} className="w-[16rem] !p-0">
          {/* react-aria reads Escape inside a multi-select list as "clear the
              selection", which here would throw the filter away and leave the
              list open — the opposite of what Escape is pressed for. Caught on
              the way down so the list never sees it, and the popover is closed
              by hand instead. */}
          <div
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setIsOpen(false);
            }}
          >
            <ListBox
              aria-label={field.label}
              selectionMode={field.single ? "single" : "multiple"}
              selectedKeys={new Set(field.selectedIds)}
              onSelectionChange={(keys) => {
                if (keys === "all") {
                  field.onChange(field.options.map((option) => option.id));
                  return;
                }
                field.onChange([...keys].map(String));
              }}
              items={field.options}
              className="max-h-64 overflow-y-auto !border-0 !shadow-none"
              renderEmptyState={() => (
                <p className="px-3 py-4 text-center text-xs text-muted">
                  {field.emptyText ?? "Nothing to filter by."}
                </p>
              )}
            >
              {(option: FilterOption) => (
                <ListBox.Item id={option.id} textValue={option.label}>
                  {({ isSelected }) => (
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <OptionCheckbox isSelected={isSelected} />
                      {option.swatch}
                      <span className="truncate text-sm">{option.label}</span>
                    </span>
                  )}
                </ListBox.Item>
              )}
            </ListBox>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/**
 * The filter panel: one row per thing being filtered on, built up by hand.
 *
 * Every row is joined with AND and the only operator is "is", because the
 * filters underneath are still a flat set of query parameters — one list of
 * ids per field. That is also why a field can only appear once: a second
 * "Status" row would be writing the same parameter as the first, so a field
 * already in use is disabled in the field dropdown rather than silently
 * overwriting.
 */
export function KanbanFilterBuilder({
  fields,
  onClearAll,
}: {
  fields: FilterFieldSpec[];
  /** Also clears the search box, matching what the chips row's button did. */
  onClearAll: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => [{ key: "row-0", fieldId: null }]);
  // Fields this panel has just emptied. Clearing a filter writes the URL, and
  // the URL does not come back on the same tick, so without this the row would
  // be re-added from values that are on their way out and a removed row would
  // reappear. An id leaves the list once the URL agrees it is empty.
  const [dismissed, setDismissed] = useState<string[]>([]);
  const nextKey = useRef(1);
  const makeKey = () => `row-${nextKey.current++}`;

  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const activeCount = fields.filter(
    (field) => field.selectedIds.length > 0,
  ).length;
  const valuesOf = (id: string) => fieldById.get(id)?.selectedIds.length ?? 0;

  // Adjusted during render, not in an effect, so the panel never paints a row
  // short or a row too many.
  const unsettled = dismissed.filter((id) => valuesOf(id) > 0);
  if (unsettled.length !== dismissed.length) setDismissed(unsettled);

  // A filter can also arrive from outside the panel — a link with `?status=`,
  // or Back — so the rows are reconciled against the URL rather than owning it.
  // Missing fields fill a blank row before adding one, which is what makes a
  // bookmarked filter open as filled-in rows.
  const unrowed = fields.filter(
    (field) =>
      field.selectedIds.length > 0 &&
      !dismissed.includes(field.id) &&
      !rows.some((row) => row.fieldId === field.id),
  );
  if (unrowed.length > 0) {
    const next = [...rows];
    for (const field of unrowed) {
      const blank = next.findIndex((row) => row.fieldId === null);
      if (blank >= 0) next[blank] = { ...next[blank], fieldId: field.id };
      // Keyed off the field rather than the counter: a field holds at most one
      // row, so the id is already unique, and the counter is a ref that must
      // not be read while rendering.
      else next.push({ key: `field-${field.id}`, fieldId: field.id });
    }
    setRows(next);
  }

  /** Empties a field and holds its row back until the URL has caught up. */
  const clearField = (fieldId: string) => {
    fieldById.get(fieldId)?.onChange([]);
    setDismissed((current) =>
      current.includes(fieldId) ? current : [...current, fieldId],
    );
  };

  const setRowField = (key: string, fieldId: string) => {
    const previous = rows.find((row) => row.key === key)?.fieldId;
    // The row is changing what it asks about, so whatever it was holding is
    // not an answer to the new question.
    if (previous) clearField(previous);
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, fieldId } : row)),
    );
  };

  const removeRow = (key: string) => {
    const row = rows.find((entry) => entry.key === key);
    if (row?.fieldId) clearField(row.fieldId);
    setRows((current) => {
      const next = current.filter((entry) => entry.key !== key);
      // The panel is never empty: the last row removed leaves a fresh blank
      // one, so there is always something to pick a field from.
      return next.length > 0 ? next : [{ key: makeKey(), fieldId: null }];
    });
  };

  const clearAll = () => {
    setDismissed(
      fields.filter((field) => field.selectedIds.length > 0).map((f) => f.id),
    );
    setRows([{ key: makeKey(), fieldId: null }]);
    onClearAll();
  };

  return (
    <Popover>
      <Button
        variant="secondary"
        size="sm"
        aria-label={
          activeCount === 0 ? "Filter" : `Filter, ${activeCount} applied`
        }
        className="shrink-0 gap-1.5"
      >
        <FunnelIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className={activeCount > 0 ? "" : "text-muted"}>Filter</span>
        {/* Solid accent rather than a neutral chip: the count is the one thing
            on the toolbar that says the list on screen is not the whole list,
            so it has to read before the labels around it do. */}
        {activeCount > 0 && (
          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-foreground">
            {activeCount}
          </span>
        )}
      </Button>

      <Popover.Content placement="bottom start">
        <Popover.Dialog
          aria-label="Filters"
          className="w-[34rem] max-w-[calc(100vw-2rem)] !p-0"
        >
          <div className="border-b border-border px-3 py-2.5">
            <p className="text-sm font-medium text-foreground">Filters</p>
          </div>

          <div className="flex max-h-[22rem] flex-col gap-2 overflow-y-auto p-3">
            {rows.map((row, index) => {
              const field = row.fieldId ? fieldById.get(row.fieldId) : null;
              return (
                <div key={row.key} className="flex items-center gap-2">
                  {index === 0 ? (
                    <span className="w-12 shrink-0 text-right text-[13px] text-muted">
                      Where
                    </span>
                  ) : (
                    <span className="w-12 shrink-0 text-right">
                      <StaticCell title="Every filter has to match">
                        AND
                      </StaticCell>
                    </span>
                  )}

                  <Dropdown>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label="Filter by"
                      className="h-8 w-32 shrink-0 justify-between gap-1.5"
                    >
                      <span className={`truncate ${field ? "" : "text-muted"}`}>
                        {field?.label ?? "Select filter"}
                      </span>
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                      />
                    </Button>
                    <Dropdown.Popover>
                      <Dropdown.Menu
                        selectionMode="single"
                        selectedKeys={row.fieldId ? [row.fieldId] : []}
                        disabledKeys={fields
                          .filter(
                            (candidate) =>
                              candidate.id !== row.fieldId &&
                              rows.some(
                                (other) => other.fieldId === candidate.id,
                              ),
                          )
                          .map((candidate) => candidate.id)}
                        onSelectionChange={(keys) => {
                          if (keys === "all") return;
                          const [next] = Array.from(keys);
                          if (next) setRowField(row.key, String(next));
                        }}
                      >
                        {fields.map((candidate) => (
                          <Dropdown.Item
                            key={candidate.id}
                            id={candidate.id}
                            textValue={candidate.label}
                          >
                            {candidate.label}
                            <Dropdown.ItemIndicator />
                          </Dropdown.Item>
                        ))}
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>

                  <StaticCell title="Rows match on “is”">Is</StaticCell>

                  {field ? (
                    <ValueCell field={field} />
                  ) : (
                    <span className="min-w-0 flex-1" />
                  )}

                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    aria-label="Remove this filter"
                    className="shrink-0 text-muted"
                    onPress={() => removeRow(row.key)}
                  >
                    <TrashIcon aria-hidden="true" className="size-4" />
                  </Button>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2.5">
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              // A blank row at the end is already the invitation to add one, so
              // a second would just be a row that cannot be filled.
              isDisabled={
                rows.some((row) => row.fieldId === null) ||
                rows.length >= fields.length
              }
              onPress={() =>
                setRows((current) => [
                  ...current,
                  { key: makeKey(), fieldId: null },
                ])
              }
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              Add filter
            </Button>

            <Button
              variant="ghost"
              size="sm"
              className="text-danger"
              isDisabled={activeCount === 0}
              onPress={clearAll}
            >
              Clear all
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
