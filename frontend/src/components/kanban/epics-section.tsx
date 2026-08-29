"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  PencilIcon,
  PlusIcon,
  RectangleStackIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type KanbanEpic, type KanbanEpicColor } from "@/lib/api";
import {
  DEFAULT_EPIC_COLOR,
  EPIC_COLORS,
  EPIC_COLOR_CLASSES,
} from "@/lib/kanban-epics";

/**
 * Epics live on the project's kanban page rather than on a board, because that
 * is what they are: one epic gathers tasks from every board in the project, so
 * there is no board it could sensibly belong to.
 */
export function EpicsSection({ projectId }: { projectId: string }) {
  const [epics, setEpics] = useState<KanbanEpic[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // One form for both: an epic being edited, or null while creating.
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [epicToEdit, setEpicToEdit] = useState<KanbanEpic | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState<KanbanEpicColor>(DEFAULT_EPIC_COLOR);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [epicToDelete, setEpicToDelete] = useState<KanbanEpic | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadEpics = useCallback(async () => {
    setEpics(await api.projects.listKanbanEpics(projectId));
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.listKanbanEpics(projectId);
        if (!cancelled) setEpics(data);
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load epics",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const openCreate = () => {
    setEpicToEdit(null);
    setName("");
    setDescription("");
    setColor(DEFAULT_EPIC_COLOR);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEdit = (epic: KanbanEpic) => {
    setEpicToEdit(epic);
    setName(epic.name);
    setDescription(epic.description ?? "");
    setColor(epic.color);
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      setFormError("Please enter a name.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      if (epicToEdit) {
        await api.projects.updateKanbanEpic(projectId, epicToEdit.id, {
          name: name.trim(),
          color,
          // Empty clears it — the server stores "" as no description.
          description: description.trim(),
        });
      } else {
        await api.projects.createKanbanEpic(projectId, {
          name: name.trim(),
          color,
          description: description.trim() || undefined,
        });
      }
      await loadEpics();
      setIsFormOpen(false);
    } catch (err) {
      // The duplicate-name message belongs on the field, not on the page
      // behind the modal.
      setFormError(err instanceof Error ? err.message : "Failed to save epic");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!epicToDelete) return;
    setDeleting(true);
    try {
      await api.projects.removeKanbanEpic(projectId, epicToDelete.id);
      await loadEpics();
      setEpicToDelete(null);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete epic",
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Epics</h2>
          <p className="mt-0.5 text-sm text-muted">
            Group work that spans more than one card — or more than one board.
          </p>
        </div>
        <Button
          variant="secondary"
          className="shrink-0 gap-1.5"
          onPress={openCreate}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          New Epic
        </Button>
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      ) : epics.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
          No epics yet. An epic gathers tasks from any board in this project.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {epics.map((epic) => (
            <Card key={epic.id} className="p-0">
              <div className="flex items-start gap-3 p-4">
                <span
                  aria-hidden="true"
                  className={`mt-1 size-3 shrink-0 rounded-full ${
                    EPIC_COLOR_CLASSES[epic.color].dot
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {epic.name}
                  </p>
                  {epic.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                      {epic.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-xs text-muted">
                    {epic.taskCount} task{epic.taskCount === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    aria-label={`Edit ${epic.name}`}
                    className="text-muted"
                    onPress={() => openEdit(epic)}
                  >
                    <PencilIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    aria-label={`Delete ${epic.name}`}
                    className="text-muted hover:text-danger"
                    onPress={() => setEpicToDelete(epic)}
                  >
                    <TrashIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal.Backdrop
        isOpen={isFormOpen}
        onOpenChange={(open) => {
          setIsFormOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <RectangleStackIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>
                {epicToEdit ? "Rename epic" : "Create an epic"}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="epicName"
                value={name}
                onChange={(value) => {
                  setName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="e.g. Billing rewrite"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>

              <TextField
                fullWidth
                name="epicDescription"
                value={description}
                onChange={setDescription}
              >
                <Label>Description</Label>
                <Input
                  placeholder="Optional"
                  className="border border-border"
                  autoComplete="off"
                />
              </TextField>

              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium text-foreground">
                  Colour
                </span>
                <div className="flex flex-wrap gap-2">
                  {EPIC_COLORS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-label={option}
                      aria-pressed={color === option}
                      onClick={() => setColor(option)}
                      className={`size-7 rounded-full transition-transform ${
                        EPIC_COLOR_CLASSES[option].dot
                      } ${
                        color === option
                          ? "ring-2 ring-accent ring-offset-2 ring-offset-surface"
                          : "hover:scale-110"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={handleSubmit}
              >
                {submitting
                  ? "Saving..."
                  : epicToEdit
                    ? "Save Epic"
                    : "Create Epic"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!epicToDelete}
        onOpenChange={(open) => {
          if (!open) setEpicToDelete(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete epic</Modal.Heading>
              {/* The opposite of the board warning above it, and the difference
                  matters: deleting an epic destroys nothing. */}
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{epicToDelete?.name}&rdquo; will be deleted. Its{" "}
                {epicToDelete?.taskCount ?? 0} task
                {epicToDelete?.taskCount === 1 ? "" : "s"} will stay exactly
                where they are — they will simply have no epic.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={deleting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={deleting}
                onPress={handleDelete}
              >
                {deleting ? "Deleting..." : "Delete Epic"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </section>
  );
}
