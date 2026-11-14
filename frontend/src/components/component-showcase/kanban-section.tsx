"use client";

import { useState } from "react";
import { Button, Chip, ListBox, Popover, SearchField } from "@heroui/react";
import {
  CheckIcon,
  ChevronDownIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { Block } from "./helpers";

const FILTER_OPTIONS = [
  { id: "sprint", label: "Sprint board" },
  { id: "hotfix", label: "Hotfix" },
  { id: "discovery", label: "Discovery" },
  { id: "backlog", label: "Backlog" },
];

export function KanbanSection() {
  const [selectedBoards, setSelectedBoards] = useState<string[]>(["sprint"]);
  const [query, setQuery] = useState("");

  return (
    <div className="grid gap-6">
      <Block title="Task card">
        <div className="grid max-w-72 gap-3">
          <KanbanTaskCard title="Set up CI pipeline" />
          <KanbanTaskCard title="Write onboarding docs" reference="APRAS-012" />
          <KanbanTaskCard title="Dragging state" isDragging />
        </div>
      </Block>
      <Block title="Board columns">
        <div className="flex gap-4 overflow-x-auto pb-2">
          <KanbanColumnShell
            name="To Do"
            count={2}
            footer={
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                className="justify-start gap-1.5 text-muted"
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                Add task
              </Button>
            }
          >
            <KanbanTaskCard title="Design login screen" />
            <KanbanTaskCard title="Fix flaky test" />
          </KanbanColumnShell>
          <KanbanColumnShell name="In Progress" count={1} isDraggingOver>
            <KanbanTaskCard title="Implement kanban board" isDragging />
          </KanbanColumnShell>
          <KanbanColumnShell name="Done" count={0}>
            <p className="px-1 py-2 text-center text-xs text-muted">
              No tasks
            </p>
          </KanbanColumnShell>
        </div>
      </Block>
      <Block title="Filter popover">
        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <Button
              variant="secondary"
              size="sm"
              aria-label={
                selectedBoards.length === 0
                  ? "Board"
                  : `Board, ${selectedBoards.length} selected`
              }
              className="shrink-0 gap-1.5"
            >
              <span className={selectedBoards.length > 0 ? "" : "text-muted"}>
                Board
              </span>
              {selectedBoards.length > 0 && (
                <Chip color="default" size="sm">
                  {selectedBoards.length}
                </Chip>
              )}
              <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
            </Button>
            <Popover.Content placement="bottom start">
              <Popover.Dialog aria-label="Board" className="w-[15rem] !p-0">
                <ListBox
                  aria-label="Board"
                  selectionMode="multiple"
                  selectedKeys={new Set(selectedBoards)}
                  onSelectionChange={(keys) => {
                    if (keys === "all") {
                      setSelectedBoards(
                        FILTER_OPTIONS.map((option) => option.id),
                      );
                      return;
                    }
                    setSelectedBoards([...keys].map(String));
                  }}
                  items={FILTER_OPTIONS}
                  className="max-h-64 overflow-y-auto !border-0 !shadow-none"
                >
                  {(option: { id: string; label: string }) => (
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
                          <span className="truncate text-sm">
                            {option.label}
                          </span>
                        </span>
                      )}
                    </ListBox.Item>
                  )}
                </ListBox>
                {selectedBoards.length > 0 && (
                  <div className="border-t border-border p-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      fullWidth
                      className="justify-center text-muted"
                      onPress={() => setSelectedBoards([])}
                    >
                      Clear filter
                    </Button>
                  </div>
                )}
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
        </div>
        <p className="mt-4 text-xs text-muted">
          A multi-select filter is a <code>Popover</code>, not a{" "}
          <code>Dropdown</code>: a Dropdown is a react-aria{" "}
          <code>MenuTrigger</code>, which claims printable keys for typeahead, so
          a search box embedded in one never sees a keystroke. The trigger keeps
          its count chip when the toolbar goes icon-only, so you can always see
          what is filtered without opening anything.
        </p>
      </Block>
      <Block title="Search field">
        <SearchField
          aria-label="Search tasks"
          value={query}
          onChange={setQuery}
          className="max-w-sm"
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder="Search tasks..." />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
      </Block>
    </div>
  );
}
