"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import {
  DragDropContext,
  Draggable,
  Droppable,
  type DraggableProvided,
} from "@hello-pangea/dnd";
import { Button } from "@heroui/react";
import {
  Bars2Icon,
  Bars3BottomLeftIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import type { KanbanTask } from "@/lib/api";

interface KanbanSubtaskListProps {
  subtasks: KanbanTask[];
  onOpen: (taskId: string) => void;
  onCreate: (title: string) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  /** Both indexes are into the current list order. */
  onReorder: (fromIndex: number, toIndex: number) => void;
}

/* eslint-disable react-hooks/refs -- `provided` is @hello-pangea/dnd's render
   prop; the rule reads its ref-carrying props as refs of our own. */
function SubtaskRow({
  subtask,
  provided,
  isDragging,
  onOpen,
  onDelete,
}: {
  subtask: KanbanTask;
  provided: DraggableProvided;
  isDragging: boolean;
  onOpen: (taskId: string) => void;
  onDelete: (taskId: string) => Promise<void>;
}) {
  return (
    <div
      ref={provided.innerRef}
      {...provided.draggableProps}
      className={`group flex items-center gap-2 bg-surface px-2 py-1.5 transition-colors hover:bg-default ${
        isDragging ? "rounded-md border border-border shadow-lg" : ""
      }`}
    >
      <span
        {...provided.dragHandleProps}
        aria-label={`Reorder subtask ${subtask.title}`}
        className="shrink-0 cursor-grab text-muted opacity-0 transition-opacity group-hover:opacity-100 active:cursor-grabbing"
      >
        <Bars2Icon aria-hidden="true" className="size-3.5" />
      </span>
      <button
        type="button"
        onClick={() => onOpen(subtask.id)}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <span className="truncate text-sm text-foreground">
          {subtask.title}
        </span>
        {subtask.description && (
          <Bars3BottomLeftIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted"
          />
        )}
      </button>
      <Button
        variant="ghost"
        size="sm"
        isIconOnly
        aria-label={`Delete subtask ${subtask.title}`}
        className="shrink-0 text-muted opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
        onPress={() => onDelete(subtask.id)}
      >
        <TrashIcon aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  );
}
/* eslint-enable react-hooks/refs */

export function KanbanSubtaskList({
  subtasks,
  onOpen,
  onCreate,
  onDelete,
  onReorder,
}: KanbanSubtaskListProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    const trimmed = title.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreate(trimmed);
      setTitle("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    // No heading of its own: the tab this fills is the heading, and repeating
    // it under itself reads as a second, nested section.
    <section>
      <div className="mb-2 flex min-h-9 items-center justify-between gap-3">
        <p className="text-xs text-muted">
          Smaller pieces of this card, each with a card of its own.
        </p>
        {!isAdding && (
          <Button
            variant="ghost"
            size="sm"
            className="gap-1 text-muted"
            onPress={() => setIsAdding(true)}
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            Add subtask
          </Button>
        )}
      </div>

      {subtasks.length === 0 && !isAdding && (
        // Given some height: an empty tab that holds one line of grey text
        // reads as a pane that failed to load rather than one with nothing in
        // it yet.
        <p className="rounded-md border border-dashed border-border py-8 text-center text-sm text-muted">
          No subtasks yet. Break this task down into smaller pieces.
        </p>
      )}

      {subtasks.length > 0 && (
        <DragDropContext
          onDragEnd={(result) => {
            if (!result.destination) return;
            onReorder(result.source.index, result.destination.index);
          }}
        >
          <Droppable
            droppableId="subtasks"
            // The modal animates with a transform, which breaks the fixed
            // positioning of an in-place drag preview — so the item being
            // dragged is cloned into the body instead.
            renderClone={(provided, snapshot, rubric) => {
              const subtask = subtasks[rubric.source.index];
              return createPortal(
                <SubtaskRow
                  subtask={subtask}
                  provided={provided}
                  isDragging={snapshot.isDragging}
                  onOpen={onOpen}
                  onDelete={onDelete}
                />,
                document.body,
              );
            }}
          >
            {(dropProvided) => (
              <ul
                ref={dropProvided.innerRef}
                {...dropProvided.droppableProps}
                className="divide-y divide-border overflow-hidden rounded-md border border-border"
              >
                {subtasks.map((subtask, index) => (
                  <Draggable
                    key={subtask.id}
                    draggableId={subtask.id}
                    index={index}
                  >
                    {(dragProvided, dragSnapshot) => (
                      <li>
                        <SubtaskRow
                          subtask={subtask}
                          provided={dragProvided}
                          isDragging={dragSnapshot.isDragging}
                          onOpen={onOpen}
                          onDelete={onDelete}
                        />
                      </li>
                    )}
                  </Draggable>
                ))}
                {dropProvided.placeholder}
              </ul>
            )}
          </Droppable>
        </DragDropContext>
      )}

      {isAdding && (
        <div className="mt-2 flex items-center gap-2">
          <input
            autoFocus
            value={title}
            placeholder="What needs to be done?"
            disabled={submitting}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                setTitle("");
                setIsAdding(false);
              }
            }}
            className="flex-1 rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm text-foreground outline-none placeholder:text-muted focus:border-accent"
          />
          <Button
            variant="primary"
            size="sm"
            isPending={submitting}
            onPress={submit}
          >
            Add
          </Button>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={submitting}
            onPress={() => {
              setTitle("");
              setIsAdding(false);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
    </section>
  );
}
