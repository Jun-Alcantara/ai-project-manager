"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DropResult,
} from "@hello-pangea/dnd";
import {
  Alert,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  ArrowLeftIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type KanbanBoardDetail,
  type KanbanColumn,
  type KanbanTask,
  type KanbanComment,
} from "@/lib/api";
import { KanbanColumnShell } from "@/components/kanban/column-shell";
import { KanbanTaskCard } from "@/components/kanban/task-card";
import { KanbanCommentList } from "@/components/kanban/comment-list";
import { KanbanCommentInput } from "@/components/kanban/comment-input";
import { MarkdownContent } from "@/components/markdown-content";
import { useAuth } from "@/contexts/auth-context";

const POSITION_STEP = 1024;

function positionBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) / 2;
  if (after === undefined) return before + POSITION_STEP;
  return (before + after) / 2;
}

type ColumnWithTasks = KanbanColumn & { tasks: KanbanTask[] };

export default function KanbanBoardPage() {
  const params = useParams<{ id: string; boardId: string }>();
  const projectId = params.id;
  const boardId = params.boardId;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [board, setBoard] = useState<KanbanBoardDetail | null>(null);
  const [projectName, setProjectName] = useState<string>("");
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isAddColumnOpen, setIsAddColumnOpen] = useState(false);
  const [columnToRename, setColumnToRename] = useState<ColumnWithTasks | null>(
    null,
  );
  const [columnToDelete, setColumnToDelete] = useState<ColumnWithTasks | null>(
    null,
  );
  const [columnName, setColumnName] = useState("");

  const [taskColumn, setTaskColumn] = useState<ColumnWithTasks | null>(null);
  const [openTask, setOpenTask] = useState<KanbanTask | null>(null);
  const [isEditingTask, setIsEditingTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [confirmDeleteTask, setConfirmDeleteTask] = useState(false);

  const openTaskWithUrl = useCallback(
    (task: KanbanTask | null) => {
      setOpenTask(task);
      const params = new URLSearchParams(searchParams.toString());
      if (task) {
        params.set("taskId", task.id);
      } else {
        params.delete("taskId");
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { user } = useAuth();
  const [comments, setComments] = useState<KanbanComment[]>([]);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  const loadComments = useCallback(
    async (taskId: string) => {
      try {
        const data = await api.projects.listKanbanComments(
          projectId,
          boardId,
          taskId,
        );
        setComments(data);
      } catch {
        // silently fail
      }
    },
    [projectId, boardId],
  );

  const handleAddComment = useCallback(
    async (content: string) => {
      if (!openTask) return;
      setIsSubmittingComment(true);
      try {
        const comment = await api.projects.createKanbanComment(
          projectId,
          boardId,
          openTask.id,
          { content },
        );
        setComments((prev) => [...prev, comment]);
      } finally {
        setIsSubmittingComment(false);
      }
    },
    [projectId, boardId, openTask],
  );

  const handleDeleteComment = useCallback(
    async (commentId: string) => {
      if (!openTask) return;
      try {
        await api.projects.removeKanbanComment(
          projectId,
          boardId,
          openTask.id,
          commentId,
        );
        setComments((prev) => prev.filter((c) => c.id !== commentId));
      } catch {
        // silently fail
      }
    },
    [projectId, boardId, openTask],
  );

  const loadBoard = useCallback(async () => {
    const data = await api.projects.getKanbanBoard(projectId, boardId);
    setBoard(data);
  }, [projectId, boardId]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [data, project] = await Promise.all([
          api.projects.getKanbanBoard(projectId, boardId),
          api.projects.get(projectId).catch(() => null),
        ]);
        if (!cancelled) {
          setBoard(data);
          if (project) setProjectName(project.name);
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load board",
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
  }, [projectId, boardId]);

  // Auto-open task from URL param on initial load
  const didOpenFromUrl = useRef(false);
  useEffect(() => {
    if (didOpenFromUrl.current) return;
    const taskId = searchParams.get("taskId");
    if (!taskId || !board) return;
    for (const col of board.columns) {
      const task = col.tasks.find((t) => t.id === taskId);
      if (task) {
        didOpenFromUrl.current = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setOpenTask(task);
        loadComments(task.id);
        return;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board]);

  const revertOnError = useCallback(
    async (err: unknown) => {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to save changes",
      );
      try {
        await loadBoard();
      } catch {
        // keep the original error visible
      }
    },
    [loadBoard],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!board) return;
      const { source, destination, draggableId, type } = result;
      if (!destination) return;
      if (
        destination.droppableId === source.droppableId &&
        destination.index === source.index
      ) {
        return;
      }

      if (type === "COLUMN") {
        const columns = [...board.columns];
        const [moved] = columns.splice(source.index, 1);
        columns.splice(destination.index, 0, moved);
        const newPosition = positionBetween(
          columns[destination.index - 1]?.position,
          columns[destination.index + 1]?.position,
        );
        const updated = columns.map((col) =>
          col.id === moved.id ? { ...col, position: newPosition } : col,
        );
        setBoard({ ...board, columns: updated });
        api.projects
          .updateKanbanColumn(projectId, boardId, moved.id, {
            position: newPosition,
          })
          .catch(revertOnError);
        return;
      }

      const sourceColumn = board.columns.find(
        (col) => col.id === source.droppableId,
      );
      const destColumn = board.columns.find(
        (col) => col.id === destination.droppableId,
      );
      if (!sourceColumn || !destColumn) return;

      const task = sourceColumn.tasks.find((t) => t.id === draggableId);
      if (!task) return;

      const sourceTasks = sourceColumn.tasks.filter(
        (t) => t.id !== draggableId,
      );
      const destTasks =
        sourceColumn.id === destColumn.id
          ? sourceTasks
          : [...destColumn.tasks];
      const newPosition = positionBetween(
        destTasks[destination.index - 1]?.position,
        destTasks[destination.index]?.position,
      );
      const movedTask = {
        ...task,
        columnId: destColumn.id,
        position: newPosition,
      };
      destTasks.splice(destination.index, 0, movedTask);

      setBoard({
        ...board,
        columns: board.columns.map((col) => {
          if (col.id === destColumn.id) return { ...col, tasks: destTasks };
          if (col.id === sourceColumn.id)
            return { ...col, tasks: sourceTasks };
          return col;
        }),
      });

      api.projects
        .moveKanbanTask(projectId, boardId, task.id, {
          columnId: destColumn.id,
          position: newPosition,
        })
        .catch(revertOnError);
    },
    [board, projectId, boardId, revertOnError],
  );

  const handleAddColumn = async () => {
    if (!columnName.trim()) {
      setFormError("Please enter a column name.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.createKanbanColumn(projectId, boardId, {
        name: columnName.trim(),
      });
      await loadBoard();
      setIsAddColumnOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to add column",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameColumn = async () => {
    if (!columnToRename) return;
    if (!columnName.trim()) {
      setFormError("Please enter a column name.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.updateKanbanColumn(
        projectId,
        boardId,
        columnToRename.id,
        { name: columnName.trim() },
      );
      await loadBoard();
      setColumnToRename(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to rename column",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteColumn = async () => {
    if (!columnToDelete) return;
    setSubmitting(true);
    try {
      await api.projects.removeKanbanColumn(
        projectId,
        boardId,
        columnToDelete.id,
      );
      await loadBoard();
      setColumnToDelete(null);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete column",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateTask = async () => {
    if (!taskColumn) return;
    if (!taskTitle.trim()) {
      setFormError("Please enter a task title.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.createKanbanTask(projectId, boardId, {
        columnId: taskColumn.id,
        title: taskTitle.trim(),
        description: taskDescription.trim() || undefined,
      });
      await loadBoard();
      setTaskColumn(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create task",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateTask = async () => {
    if (!openTask) return;
    if (!taskTitle.trim()) {
      setFormError("Please enter a task title.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.updateKanbanTask(projectId, boardId, openTask.id, {
        title: taskTitle.trim(),
        description: taskDescription.trim() || undefined,
      });
      await loadBoard();
      openTaskWithUrl(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to update task",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!openTask) return;
    setSubmitting(true);
    try {
      await api.projects.removeKanbanTask(projectId, boardId, openTask.id);
      await loadBoard();
      openTaskWithUrl(null);
      setConfirmDeleteTask(false);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete task",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!board) {
    return (
      <Alert status="danger">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>
            {globalError ?? "Board not found"}
          </Alert.Description>
        </Alert.Content>
      </Alert>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={`/projects/${projectId}/kanban`}
            className="mb-1 inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
            All boards
          </Link>
          <h1 className="truncate text-2xl font-semibold text-foreground">
            {board.name}
          </h1>
          {board.description && (
            <p className="mt-1 text-sm text-muted">{board.description}</p>
          )}
        </div>
        <Button
          variant="secondary"
          className="shrink-0 gap-1.5"
          onPress={() => {
            setColumnName("");
            setFormError(null);
            setIsAddColumnOpen(true);
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          Add Column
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

      <DragDropContext onDragEnd={handleDragEnd}>
        <Droppable droppableId="board" direction="horizontal" type="COLUMN">
          {(provided) => (
            <div
              ref={provided.innerRef}
              {...provided.droppableProps}
              className="flex flex-1 items-start gap-4 overflow-x-auto pb-4"
            >
              {board.columns.map((column, columnIndex) => (
                <Draggable
                  key={column.id}
                  draggableId={column.id}
                  index={columnIndex}
                >
                  {(colProvided) => (
                    <div
                      ref={colProvided.innerRef}
                      {...colProvided.draggableProps}
                      className="max-h-full"
                    >
                      <Droppable droppableId={column.id} type="TASK">
                        {(dropProvided, dropSnapshot) => (
                          <KanbanColumnShell
                            name={column.name}
                            count={column.tasks.length}
                            isDraggingOver={dropSnapshot.isDraggingOver}
                            dragHandleProps={
                              colProvided.dragHandleProps ?? undefined
                            }
                            actions={
                              <div className="flex items-center">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  isIconOnly
                                  aria-label={`Rename ${column.name}`}
                                  className="text-muted"
                                  onPress={() => {
                                    setColumnName(column.name);
                                    setFormError(null);
                                    setColumnToRename(column);
                                  }}
                                >
                                  <PencilIcon
                                    aria-hidden="true"
                                    className="size-3.5"
                                  />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  isIconOnly
                                  aria-label={`Delete ${column.name}`}
                                  className="text-muted hover:text-danger"
                                  onPress={() => setColumnToDelete(column)}
                                >
                                  <TrashIcon
                                    aria-hidden="true"
                                    className="size-3.5"
                                  />
                                </Button>
                              </div>
                            }
                            footer={
                              <Button
                                variant="ghost"
                                size="sm"
                                fullWidth
                                className="justify-start gap-1.5 text-muted"
                                onPress={() => {
                                  setTaskTitle("");
                                  setTaskDescription("");
                                  setFormError(null);
                                  setTaskColumn(column);
                                }}
                              >
                                <PlusIcon
                                  aria-hidden="true"
                                  className="size-4"
                                />
                                Add task
                              </Button>
                            }
                          >
                            <div
                              ref={dropProvided.innerRef}
                              {...dropProvided.droppableProps}
                              className="flex min-h-2 flex-1 flex-col gap-2"
                            >
                              {column.tasks.map((task, taskIndex) => (
                                <Draggable
                                  key={task.id}
                                  draggableId={task.id}
                                  index={taskIndex}
                                >
                                  {(dragProvided, dragSnapshot) => (
                                    <div
                                      ref={dragProvided.innerRef}
                                      {...dragProvided.draggableProps}
                                      {...dragProvided.dragHandleProps}
                                    >
                                      <KanbanTaskCard
                                        title={task.title}
                                        hasDescription={!!task.description}
                                        isDragging={dragSnapshot.isDragging}
                                        onClick={() => {
                                          setTaskTitle(task.title);
                                          setTaskDescription(
                                            task.description ?? "",
                                          );
                                           setIsEditingTask(false);
                                           setConfirmDeleteTask(false);
                                           setFormError(null);
                                           setComments([]);
                                            openTaskWithUrl(task);
                                            loadComments(task.id);
                                        }}
                                      />
                                    </div>
                                  )}
                                </Draggable>
                              ))}
                              {dropProvided.placeholder}
                            </div>
                          </KanbanColumnShell>
                        )}
                      </Droppable>
                    </div>
                  )}
                </Draggable>
              ))}
              {provided.placeholder}
            </div>
          )}
        </Droppable>
      </DragDropContext>

      <Modal.Backdrop
        isOpen={isAddColumnOpen || !!columnToRename}
        onOpenChange={(open) => {
          if (!open) {
            setIsAddColumnOpen(false);
            setColumnToRename(null);
            setFormError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <ViewColumnsIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>
                {columnToRename ? "Rename column" : "Add a column"}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <TextField
                fullWidth
                name="columnName"
                value={columnName}
                onChange={(value) => {
                  setColumnName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="e.g. In Review"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={columnToRename ? handleRenameColumn : handleAddColumn}
              >
                {columnToRename ? "Save" : "Add Column"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!columnToDelete}
        onOpenChange={(open) => {
          if (!open) setColumnToDelete(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete column</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{columnToDelete?.name}&rdquo; and its{" "}
                {columnToDelete?.tasks.length ?? 0} task(s) will be permanently
                deleted.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={submitting}
                onPress={handleDeleteColumn}
              >
                Delete Column
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!taskColumn}
        onOpenChange={(open) => {
          if (!open) {
            setTaskColumn(null);
            setFormError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-lg">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Heading>New task in {taskColumn?.name}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="taskTitle"
                value={taskTitle}
                onChange={(value) => {
                  setTaskTitle(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Title</Label>
                <Input
                  placeholder="What needs to be done?"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>
              <TextField
                fullWidth
                name="taskDescription"
                value={taskDescription}
                onChange={setTaskDescription}
              >
                <Label>Description</Label>
                <TextArea
                  placeholder="Add details... (markdown supported)"
                  rows={6}
                  className="border border-border font-mono text-sm"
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
                onPress={handleCreateTask}
              >
                {submitting ? "Creating..." : "Create Task"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={!!openTask}
        onOpenChange={(open) => {
          if (!open) {
            openTaskWithUrl(null);
            setIsEditingTask(false);
            setConfirmDeleteTask(false);
            setFormError(null);
            setComments([]);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="!w-[80vw] !h-[80vh] !max-w-[80vw] !p-0">
            <Modal.CloseTrigger className="!top-3" />
            {isEditingTask ? (
              <>
                <Modal.Header className="border-b border-border px-6 py-4 !mb-0">
                  <nav className="flex items-center gap-1.5 text-xs text-muted">
                    <span>{projectName || "Project"}</span>
                    <span className="text-[10px]">&rsaquo;</span>
                    <span>{board?.name ?? "Board"}</span>
                    <span className="text-[10px]">&rsaquo;</span>
                    <span className="text-foreground">{openTask?.title}</span>
                  </nav>
                  <Modal.Heading>Edit task</Modal.Heading>
                </Modal.Header>
                <Modal.Body className="flex-1 overflow-hidden !p-0 !m-0 -mt-px">
                  <div className="grid h-full grid-cols-1 gap-6 md:grid-cols-12">
                    <div className="flex flex-col gap-4 overflow-y-auto md:col-span-7 p-6">
                      <TextField
                        fullWidth
                        name="taskTitle"
                        value={taskTitle}
                        onChange={(value) => {
                          setTaskTitle(value);
                          if (formError) setFormError(null);
                        }}
                        isInvalid={!!formError}
                      >
                        <Label>Title</Label>
                        <Input
                          className="border border-border"
                          autoComplete="off"
                        />
                        {formError && <FieldError>{formError}</FieldError>}
                      </TextField>
                      <TextField
                        fullWidth
                        name="taskDescription"
                        value={taskDescription}
                        onChange={setTaskDescription}
                      >
                        <Label>Description</Label>
                        <TextArea
                          placeholder="Add details... (markdown supported)"
                          rows={12}
                          className="border border-border font-mono text-sm"
                        />
                      </TextField>
                    </div>
                    <div className="flex flex-col md:col-span-5 md:border-l md:border-border md:pl-6 py-6 pr-6">
                      <h3 className="mb-3 shrink-0 text-sm font-semibold text-foreground">
                        Comments
                      </h3>
                      <div className="min-h-0 flex-1 overflow-y-auto">
                        <KanbanCommentList
                          comments={comments}
                          currentUserId={user?.id ?? ""}
                          onDelete={handleDeleteComment}
                        />
                      </div>
                      <div className="mt-4 shrink-0">
                        <KanbanCommentInput
                          onSubmit={handleAddComment}
                          submitting={isSubmittingComment}
                        />
                      </div>
                    </div>
                  </div>
                </Modal.Body>
                <Modal.Footer className="px-6 pb-6 pt-4">
                  <Button
                    variant="secondary"
                    isDisabled={submitting}
                    onPress={() => {
                      setTaskTitle(openTask?.title ?? "");
                      setTaskDescription(openTask?.description ?? "");
                      setIsEditingTask(false);
                      setFormError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    isPending={submitting}
                    onPress={handleUpdateTask}
                  >
                    {submitting ? "Saving..." : "Save"}
                  </Button>
                </Modal.Footer>
              </>
            ) : (
              <>
                <Modal.Header className="border-b border-border px-6 py-4 !mb-0">
                  <nav className="flex items-center gap-1.5 text-xs text-muted">
                    <span>{projectName || "Project"}</span>
                    <span className="text-[10px]">&rsaquo;</span>
                    <span>{board?.name ?? "Board"}</span>
                    <span className="text-[10px]">&rsaquo;</span>
                    <span className="font-medium text-foreground">{openTask?.title}</span>
                  </nav>
                  <Modal.Heading className="sr-only">{openTask?.title}</Modal.Heading>
                </Modal.Header>
                <Modal.Body className="flex-1 overflow-hidden !p-0 !m-0 -mt-px">
                  <div className="grid h-full grid-cols-1 gap-6 md:grid-cols-12">
                    <div className="overflow-y-auto md:col-span-7 p-6">
                      {openTask?.description ? (
                        <MarkdownContent content={openTask.description} />
                      ) : (
                        <p className="text-sm text-muted">No description.</p>
                      )}
                      {confirmDeleteTask && (
                        <Alert status="danger" className="mt-4">
                          <Alert.Indicator />
                          <Alert.Content>
                            <Alert.Description>
                              Delete this task permanently?
                            </Alert.Description>
                          </Alert.Content>
                        </Alert>
                      )}
                      <div className="mt-6 flex items-center gap-2">
                        {confirmDeleteTask ? (
                          <>
                            <Button
                              variant="secondary"
                              isDisabled={submitting}
                              onPress={() => setConfirmDeleteTask(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="danger"
                              isPending={submitting}
                              onPress={handleDeleteTask}
                            >
                              Delete Task
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant="danger-soft"
                              className="gap-1.5"
                              onPress={() => setConfirmDeleteTask(true)}
                            >
                              <TrashIcon aria-hidden="true" className="size-4" />
                              Delete
                            </Button>
                            <Button
                              variant="secondary"
                              className="gap-1.5"
                              onPress={() => setIsEditingTask(true)}
                            >
                              <PencilIcon aria-hidden="true" className="size-4" />
                              Edit
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col md:col-span-5 md:border-l md:border-border md:pl-6 py-6 pr-6">
                      <h3 className="mb-3 shrink-0 text-sm font-semibold text-foreground">
                        Comments
                      </h3>
                      <div className="min-h-0 flex-1 overflow-y-auto">
                        <KanbanCommentList
                          comments={comments}
                          currentUserId={user?.id ?? ""}
                          onDelete={handleDeleteComment}
                        />
                      </div>
                      <div className="mt-4 shrink-0">
                        <KanbanCommentInput
                          onSubmit={handleAddComment}
                          submitting={isSubmittingComment}
                        />
                      </div>
                    </div>
                  </div>
                </Modal.Body>
              </>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
