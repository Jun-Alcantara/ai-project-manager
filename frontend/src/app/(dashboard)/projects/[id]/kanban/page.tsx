"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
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
import { PlusIcon, TrashIcon, ViewColumnsIcon } from "@heroicons/react/24/outline";
import { api, type KanbanBoard } from "@/lib/api";
import { EpicsSection } from "@/components/kanban/epics-section";

export default function KanbanBoardsPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [boards, setBoards] = useState<KanbanBoard[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [boardToDelete, setBoardToDelete] = useState<KanbanBoard | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadBoards = useCallback(async () => {
    const data = await api.projects.listKanbanBoards(projectId);
    setBoards(data);
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.listKanbanBoards(projectId);
        if (!cancelled) setBoards(data);
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load boards",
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
    setName("");
    setDescription("");
    setFormError(null);
    setIsCreateOpen(true);
  };

  const handleCreate = async () => {
    if (!name.trim()) {
      setFormError("Please enter a board name.");
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      await api.projects.createKanbanBoard(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
      });
      await loadBoards();
      setIsCreateOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create board",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!boardToDelete) return;
    setDeleting(true);
    try {
      await api.projects.removeKanbanBoard(projectId, boardToDelete.id);
      await loadBoards();
      setBoardToDelete(null);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete board",
      );
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Kanban</h1>
          <p className="mt-1 text-sm text-muted">
            Organize this project&apos;s tasks into boards.
          </p>
        </div>

        <Button
          variant="primary"
          className="shrink-0 gap-1.5"
          onPress={openCreate}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          New Board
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

      {boards.length === 0 ? (
        <Card className="p-8">
          <Card.Content className="flex flex-col items-center gap-3 text-center">
            <div className="rounded-full bg-surface-secondary p-3">
              <ViewColumnsIcon
                aria-hidden="true"
                className="size-6 text-muted"
              />
            </div>
            <Card.Title className="text-lg">No boards yet</Card.Title>
            <Card.Description>
              Create your first board to start tracking tasks.
            </Card.Description>
            <Button
              variant="primary"
              className="mt-2 gap-1.5"
              onPress={openCreate}
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              New Board
            </Button>
          </Card.Content>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((board) => (
            <Card key={board.id} className="gradient-border-hover p-0">
              <div className="flex items-start gap-3 p-5">
                <Link
                  href={`/projects/${projectId}/kanban/${board.id}`}
                  className="flex min-w-0 flex-1 items-start gap-3"
                >
                  <div className="rounded-lg bg-surface-secondary p-2">
                    <ViewColumnsIcon
                      aria-hidden="true"
                      className="size-5 text-muted"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {board.name}
                    </p>
                    {board.description && (
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                        {board.description}
                      </p>
                    )}
                  </div>
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  isIconOnly
                  aria-label={`Delete ${board.name}`}
                  className="shrink-0 text-muted hover:text-danger"
                  onPress={() => setBoardToDelete(board)}
                >
                  <TrashIcon aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <EpicsSection projectId={projectId} />

      <Modal.Backdrop
        isOpen={isCreateOpen}
        onOpenChange={(open) => {
          setIsCreateOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <ViewColumnsIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a board</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                A board starts with To Do, In Progress and Done columns.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="name"
                value={name}
                onChange={(value) => {
                  setName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="Sprint board"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>

              <TextField
                fullWidth
                name="description"
                value={description}
                onChange={setDescription}
              >
                <Label>Description</Label>
                <Input
                  placeholder="What is this board for?"
                  className="border border-border"
                  autoComplete="off"
                />
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={handleCreate}
              >
                {submitting ? "Creating..." : "Create Board"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!boardToDelete}
        onOpenChange={(open) => {
          if (!open) setBoardToDelete(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete board</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{boardToDelete?.name}&rdquo; and all of its columns and
                tasks will be permanently deleted.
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
                {deleting ? "Deleting..." : "Delete Board"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
