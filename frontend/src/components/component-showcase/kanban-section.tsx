"use client";

import { Button } from "@heroui/react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { Block } from "./helpers";

export function KanbanSection() {
  return (
    <div className="grid gap-6">
      <Block title="Task card">
        <div className="grid max-w-72 gap-3">
          <KanbanTaskCard title="Set up CI pipeline" />
          <KanbanTaskCard
            title="Write onboarding docs"
            hasDescription
          />
          <KanbanTaskCard title="Dragging state" hasDescription isDragging />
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
            <KanbanTaskCard title="Design login screen" hasDescription />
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
    </div>
  );
}
