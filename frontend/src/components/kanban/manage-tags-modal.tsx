"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  TextField,
} from "@heroui/react";
import {
  CheckIcon,
  PencilSquareIcon,
  PlusIcon,
  TagIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { TagChip } from "@/components/kanban/tag-chip";
import { api, type KanbanTag } from "@/lib/api";
import { DEFAULT_TAG_COLOR, TAG_COLORS, isHexColor } from "@/lib/tag-color";

/** Matches MaxLength on CreateTagDto. */
const MAX_NAME_CHARS = 50;

interface ManageTagsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  boardId: string;
  /** The board's tags as the page last loaded them — the opening list. */
  tags: KanbanTag[];
  /**
   * Called after any write lands, so the board behind the dialog can reload.
   * Tags are drawn on cards, and a rename the board never hears about would
   * leave the old name on every card wearing it.
   */
  onChanged: () => void;
}

/**
 * The swatch row plus a hex field. Both edit the same value, so picking a
 * swatch fills the field and typing a hex lights the matching swatch — there
 * is one colour here, shown two ways, rather than two controls to reconcile.
 */
function ColorPicker({
  value,
  onChange,
  idPrefix,
}: {
  value: string;
  onChange: (color: string) => void;
  /** Keeps the label's `htmlFor` unique when both forms are on screen. */
  idPrefix: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${idPrefix}-color`} className="text-sm">
        Colour
      </Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {TAG_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            // Pressed rather than just outlined: the swatches are colours, so a
            // colour cannot mark the selected one without reading as part of
            // the palette. A ring in the page's own accent sits outside it.
            aria-pressed={value.toLowerCase() === color}
            onClick={() => onChange(color)}
            className={`size-6 rounded-full transition-transform hover:scale-110 ${
              value.toLowerCase() === color
                ? "ring-2 ring-accent ring-offset-2 ring-offset-surface"
                : ""
            }`}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <input
          id={`${idPrefix}-color`}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="#7c3aed"
          spellCheck={false}
          className="h-8 w-28 rounded-md border border-border bg-surface px-2 font-mono text-xs text-foreground"
        />
        <span
          aria-hidden="true"
          className="size-6 shrink-0 rounded-md border border-border"
          style={{
            backgroundColor: isHexColor(value) ? value : "transparent",
          }}
        />
      </div>
    </div>
  );
}

export function ManageTagsModal({
  isOpen,
  onClose,
  projectId,
  boardId,
  tags,
  onChanged,
}: ManageTagsModalProps) {
  // Held locally rather than read straight from the prop: this dialog writes
  // several times before it closes, and waiting for the board behind it to
  // reload between each one would make the list lag a keystroke behind.
  const [rows, setRows] = useState<KanbanTag[]>(tags);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(DEFAULT_TAG_COLOR);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<string>(DEFAULT_TAG_COLOR);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Reopening starts from whatever the board now holds, and drops any
  // half-typed tag from the previous visit.
  useEffect(() => {
    if (!isOpen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(tags);
    setName("");
    setColor(DEFAULT_TAG_COLOR);
    setEditingId(null);
    setPendingDeleteId(null);
    setError(null);
  }, [isOpen, tags]);

  /**
   * Runs a write, then refreshes both this list and the board behind it.
   *
   * The reload is from the server rather than a local splice: the server
   * trims the name and owns the ordering, so echoing what was typed would show
   * a list that is subtly not what was saved.
   */
  const run = async (write: () => Promise<unknown>) => {
    setSubmitting(true);
    setError(null);
    try {
      await write();
      setRows(await api.projects.listKanbanTags(projectId, boardId));
      onChanged();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreate = async () => {
    if (!name.trim()) {
      setError("Give the tag a name");
      return;
    }
    if (!isHexColor(color)) {
      setError("Pick a colour, or type one as #rrggbb");
      return;
    }
    const ok = await run(() =>
      api.projects.createKanbanTag(projectId, boardId, {
        name: name.trim(),
        color: color.toLowerCase(),
      }),
    );
    if (ok) {
      setName("");
      setColor(DEFAULT_TAG_COLOR);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    if (!editName.trim()) {
      setError("Give the tag a name");
      return;
    }
    if (!isHexColor(editColor)) {
      setError("Pick a colour, or type one as #rrggbb");
      return;
    }
    const ok = await run(() =>
      api.projects.updateKanbanTag(projectId, boardId, editingId, {
        name: editName.trim(),
        color: editColor.toLowerCase(),
      }),
    );
    if (ok) setEditingId(null);
  };

  const handleDelete = async (tagId: string) => {
    const ok = await run(() =>
      api.projects.removeKanbanTag(projectId, boardId, tagId),
    );
    if (ok) setPendingDeleteId(null);
  };

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container placement="center">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-default text-foreground">
              <TagIcon aria-hidden="true" className="size-5" />
            </Modal.Icon>
            <Modal.Heading>Manage tags</Modal.Heading>
            <p className="mt-1.5 text-sm leading-5 text-muted">
              Tags belong to this board. Every card on it can wear any of them.
            </p>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-5">
            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            <div className="flex flex-col">
              {rows.length === 0 && (
                <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted">
                  No tags yet. Add the first one below.
                </p>
              )}

              {rows.map((tag) =>
                editingId === tag.id ? (
                  <div
                    key={tag.id}
                    className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-surface-secondary/40 p-3"
                  >
                    <TextField
                      fullWidth
                      value={editName}
                      onChange={setEditName}
                      maxLength={MAX_NAME_CHARS}
                    >
                      <Label>Name</Label>
                      <Input
                        className="border border-border"
                        autoComplete="off"
                      />
                    </TextField>
                    <ColorPicker
                      value={editColor}
                      onChange={setEditColor}
                      idPrefix={`edit-${tag.id}`}
                    />
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        isDisabled={submitting}
                        onPress={() => {
                          setEditingId(null);
                          setError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        className="gap-1.5"
                        isPending={submitting}
                        onPress={handleSaveEdit}
                      >
                        <CheckIcon aria-hidden="true" className="size-4" />
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={tag.id}
                    className="group flex items-center gap-3 border-b border-border/60 py-2 last:border-b-0"
                  >
                    <TagChip name={tag.name} color={tag.color} />
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      {pendingDeleteId === tag.id ? (
                        <>
                          {/* Confirmed in place rather than in a second modal:
                              a dialog on top of a dialog is a lot of ceremony
                              for a label, and the warning fits on the row. */}
                          <span className="mr-1 text-[11px] text-muted">
                            Remove from every card?
                          </span>
                          <Button
                            variant="secondary"
                            size="sm"
                            isDisabled={submitting}
                            onPress={() => setPendingDeleteId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            isPending={submitting}
                            onPress={() => handleDelete(tag.id)}
                          >
                            Delete
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            aria-label={`Edit ${tag.name}`}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            isDisabled={submitting}
                            onPress={() => {
                              setEditingId(tag.id);
                              setEditName(tag.name);
                              setEditColor(tag.color);
                              setPendingDeleteId(null);
                              setError(null);
                            }}
                          >
                            <PencilSquareIcon
                              aria-hidden="true"
                              className="size-4"
                            />
                          </Button>
                          <Button
                            aria-label={`Delete ${tag.name}`}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            className="text-danger"
                            isDisabled={submitting}
                            onPress={() => {
                              setPendingDeleteId(tag.id);
                              setEditingId(null);
                              setError(null);
                            }}
                          >
                            <TrashIcon aria-hidden="true" className="size-4" />
                          </Button>
                        </>
                      )}
                    </span>
                  </div>
                ),
              )}
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-secondary/40 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                New tag
              </p>
              <TextField
                fullWidth
                value={name}
                onChange={setName}
                maxLength={MAX_NAME_CHARS}
              >
                <Label>Name</Label>
                <Input
                  placeholder="e.g. Bug"
                  className="border border-border"
                  autoComplete="off"
                />
                <FieldError />
              </TextField>
              <ColorPicker value={color} onChange={setColor} idPrefix="new" />
              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  className="gap-1.5"
                  isPending={submitting}
                  onPress={handleCreate}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  Add tag
                </Button>
              </div>
            </div>
          </Modal.Body>

          <Modal.Footer>
            <Button slot="close" variant="secondary" className="gap-1.5">
              <XMarkIcon aria-hidden="true" className="size-4" />
              Done
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
