"use client";

import { Label, ListBox, Select } from "@heroui/react";
import type { KanbanBoard } from "@/lib/api";

/**
 * Every chat runs inside one board: the AI reads that board's cloned
 * repositories, and the backend refuses a session without one. The chat page
 * and the floating widget both ask for it with this picker.
 *
 * The last board picked is remembered per project, per browser. It is only a
 * convenience, so storage that throws (private windows, blocked site data)
 * just means the user picks again.
 */

function lastBoardKey(projectId: string) {
  return `chat-last-board:${projectId}`;
}

export function readLastChatBoard(projectId: string): string | null {
  try {
    return window.localStorage.getItem(lastBoardKey(projectId));
  } catch {
    return null;
  }
}

export function writeLastChatBoard(projectId: string, boardId: string) {
  try {
    window.localStorage.setItem(lastBoardKey(projectId), boardId);
  } catch {
    // Not worth surfacing; see above.
  }
}

/** The remembered board, but only if it still exists in this project. */
export function rememberedBoardIn(
  projectId: string,
  boards: KanbanBoard[],
): string | null {
  const stored = readLastChatBoard(projectId);
  return stored && boards.some((b) => b.id === stored) ? stored : null;
}

export function BoardPicker({
  boards,
  value,
  onChange,
  isDisabled,
  showLabel = true,
  className,
}: {
  boards: KanbanBoard[];
  value: string | null;
  onChange: (boardId: string) => void;
  isDisabled?: boolean;
  /** The widget header has no room for a visible label; it keeps aria-label. */
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <Select
      aria-label="Board"
      placeholder="Pick a board"
      selectedKey={value}
      onSelectionChange={(key) => {
        if (key !== null) onChange(String(key));
      }}
      isDisabled={isDisabled}
      className={className}
    >
      {showLabel && <Label>Board</Label>}
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {boards.map((board) => (
            <ListBox.Item key={board.id} id={board.id} textValue={board.name}>
              {board.name}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
