"use client";

import { Button, Dropdown } from "@heroui/react";
import {
  ChevronDownIcon,
  ListBulletIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import {
  TASK_GROUP_BY_OPTIONS,
  type BoardView,
  type TaskGroupBy,
} from "@/lib/kanban-view";

const VIEWS: {
  id: BoardView;
  label: string;
  icon: (props: {
    className?: string;
    "aria-hidden"?: boolean;
  }) => React.ReactNode;
}[] = [
  { id: "board", label: "Board", icon: ViewColumnsIcon },
  { id: "list", label: "List", icon: ListBulletIcon },
];

/**
 * The board's toolbar: which view is showing, and — in the list — what the rows
 * are grouped by. The group-by menu only exists in the list because the board
 * is already grouped, by its columns.
 */
export function KanbanViewControls({
  view,
  onViewChange,
  groupBy,
  onGroupByChange,
}: {
  view: BoardView;
  onViewChange: (view: BoardView) => void;
  groupBy: TaskGroupBy;
  onGroupByChange: (groupBy: TaskGroupBy) => void;
}) {
  const groupLabel =
    TASK_GROUP_BY_OPTIONS.find((option) => option.id === groupBy)?.label ?? "";

  return (
    <div className="flex items-center gap-2">
      <div
        role="group"
        aria-label="View"
        className="flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5"
      >
        {VIEWS.map(({ id, label, icon: Icon }) => {
          const isActive = id === view;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onViewChange(id)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                isActive
                  ? "bg-accent text-accent-foreground"
                  : "text-muted hover:bg-surface-secondary hover:text-foreground"
              }`}
            >
              <Icon aria-hidden className="size-4" />
              {label}
            </button>
          );
        })}
      </div>

      {view === "list" && (
        <Dropdown>
          <Button variant="secondary" size="sm" className="gap-1.5">
            <span className="text-muted">Group by</span>
            {groupLabel}
            <ChevronDownIcon aria-hidden="true" className="size-3.5" />
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[groupBy]}
              onSelectionChange={(keys) => {
                if (keys === "all") return;
                const [next] = Array.from(keys);
                if (next) onGroupByChange(String(next) as TaskGroupBy);
              }}
            >
              {TASK_GROUP_BY_OPTIONS.map((option) => (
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
      )}
    </div>
  );
}
