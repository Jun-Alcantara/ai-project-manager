"use client";

import { useRef, useState } from "react";
import {
  Button,
  ButtonGroup,
  Chip,
  Dropdown,
  Label,
  Modal,
  Spinner,
  TextArea,
  TextField,
} from "@heroui/react";
import {
  ChevronDownIcon,
  PaperClipIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { api } from "@/lib/api";

/** Matches MAX_UPLOAD_BYTES on the uploads controller. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Matches MAX_ATTACHMENTS on the task-draft service. */
const MAX_ATTACHMENTS = 20;

/** Matches the column's own cap in CreateTaskDto. */
const MAX_TITLE_CHARS = 200;

interface Attachment {
  url: string;
  name: string;
}

interface CreateTaskModalProps {
  /** The column the task lands in. Null closes the modal. */
  column: { id: string; name: string } | null;
  projectId: string;
  boardId: string;
  projectName: string;
  boardName: string;
  /**
   * Whether the AI can write the card: it reads the board's cloned
   * repositories, so a board with none cloned cannot generate. Null while the
   * clone status is still loading.
   */
  aiAvailable: boolean | null;
  onClose: () => void;
  /** Called once the task exists, with its id. Opens the finished card. */
  onCreated: (taskId: string) => void | Promise<void>;
  /**
   * Called once a drafted card has been filed and the agent has been set
   * going. Separate from `onCreated` because there is nothing to open yet —
   * the card is on the board saying it is being written.
   */
  onDrafting: () => void | Promise<void>;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/**
 * Attachments are turned into markdown here as well as on the draft path: the
 * card is the same either way, and only the client knows the urls when the AI
 * is skipped.
 */
function attachmentsMarkdown(attachments: Attachment[]): string {
  if (attachments.length === 0) return "";

  const lines = ["## Attachments", ""];
  for (const attachment of attachments) {
    lines.push(
      IMAGE_EXTENSIONS.test(attachment.name)
        ? `![${attachment.name}](${attachment.url})`
        : `- [${attachment.name}](${attachment.url})`,
    );
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * One note in, one card out.
 *
 * The default is to hand the note to the project assistant, which reads the
 * project and writes a real title, description and acceptance criteria. "Create
 * as is" skips that and files the note verbatim — its first line becomes the
 * title and the rest the description, which is the shape a one-line note and a
 * pasted paragraph both land in sensibly.
 *
 * On a board with no cloned repository the AI has nothing to read, so the
 * order flips: "Create task" is the default and Generate is offered but
 * disabled, with a hint saying what unlocks it.
 */
export function CreateTaskModal({
  column,
  projectId,
  boardId,
  projectName,
  boardName,
  aiAvailable,
  onClose,
  onCreated,
  onDrafting,
}: CreateTaskModalProps) {
  const [note, setNote] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<"generate" | "asis" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setNote("");
    setAttachments([]);
    setUploading(false);
    setPending(null);
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) {
      setError(`Up to ${MAX_ATTACHMENTS} attachments per task.`);
      return;
    }

    const picked = Array.from(files).slice(0, room);
    const tooBig = picked.find((file) => file.size > MAX_UPLOAD_BYTES);
    if (tooBig) {
      setError(
        `"${tooBig.name}" is over the ${MAX_UPLOAD_BYTES / 1024 / 1024}MB limit.`,
      );
      return;
    }

    setUploading(true);
    setError(null);
    try {
      // Uploaded on pick rather than on submit: the draft call needs real
      // urls, and a failed upload should surface while the modal is still
      // the thing being looked at.
      const uploaded = await Promise.all(
        picked.map((file) => api.uploadFile(file)),
      );
      setAttachments((current) => [...current, ...uploaded]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      // Without this, picking the same file twice in a row fires no change
      // event the second time.
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const removeAttachment = (url: string) => {
    setAttachments((current) => current.filter((a) => a.url !== url));
  };

  const generate = async () => {
    if (!column) return;
    const brief = note.trim();
    if (!brief) {
      setError("Describe the issue or idea first.");
      return;
    }
    setPending("generate");
    setError(null);
    try {
      // Returns as soon as the card exists; the agent keeps writing after this
      // resolves. Only the note's limits can still fail here, which is why the
      // dialog is worth keeping open for the one round trip.
      await api.projects.createDraftedKanbanTask(projectId, boardId, {
        columnId: column.id,
        brief,
        attachments,
      });
      reset();
      // Closed rather than left on the finished card: there is no finished
      // card yet. The board picks the run up from here.
      await onDrafting();
    } catch (err) {
      // The note is left in the field on purpose — it is the one thing here
      // that was typed by hand, and a failed draft should not cost it.
      setError(err instanceof Error ? err.message : "Failed to generate task");
      setPending(null);
    }
  };

  const createAsIs = async () => {
    if (!column) return;
    const text = note.trim();
    if (!text) {
      setError("Write something first, or attach the files to a new note.");
      return;
    }

    // First line titles the card, the rest becomes its body. A one-liner is
    // the common case and lands as a plain title with no body at all.
    const [firstLine, ...rest] = text.split("\n");
    const title = firstLine.trim().slice(0, MAX_TITLE_CHARS);
    const body = [rest.join("\n").trim(), attachmentsMarkdown(attachments)]
      .filter(Boolean)
      .join("\n\n");

    setPending("asis");
    setError(null);
    try {
      const created = await api.projects.createKanbanTask(projectId, boardId, {
        columnId: column.id,
        title,
        description: body || undefined,
      });
      reset();
      await onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create task");
      setPending(null);
    }
  };

  const busy = pending !== null || uploading;

  return (
    <Modal.Backdrop
      isOpen={!!column}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Modal.Container placement="center">
        <Modal.Dialog className="!w-[34rem] !max-w-[calc(var(--modal-vw)*0.9)] !p-0">
          <Modal.CloseTrigger className="!top-3" />
          <Modal.Header className="border-b border-border px-6 py-4 !mb-0">
            <nav className="flex items-center gap-1.5 text-xs text-muted">
              <span>{projectName || "Project"}</span>
              <span className="text-[10px]">&rsaquo;</span>
              <span>{boardName || "Board"}</span>
              <span className="text-[10px]">&rsaquo;</span>
              <span className="text-foreground">{column?.name}</span>
            </nav>
            <Modal.Heading className="sr-only">
              New task in {column?.name}
            </Modal.Heading>
          </Modal.Header>

          <Modal.Body className="flex-1 overflow-hidden !p-0 !m-0 -mt-px">
            <div className="flex flex-col gap-4 p-6">
              <TextField
                fullWidth
                name="taskNote"
                value={note}
                onChange={(value) => {
                  setNote(value);
                  if (error) setError(null);
                }}
                isDisabled={pending !== null}
              >
                <Label>What happened, or what do you want?</Label>
                <TextArea
                  placeholder={
                    'Paste the complaint, describe the bug, or sketch the idea.\n\ne.g. "Sarah says the invoice PDF comes out blank when the client has no billing address"'
                  }
                  className="resize-none border border-border"
                  rows={6}
                  autoFocus
                />
              </TextField>

              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(event) => void handleFiles(event.target.files)}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    isDisabled={busy}
                    onPress={() => fileInputRef.current?.click()}
                  >
                    <PaperClipIcon aria-hidden="true" className="size-4" />
                    Attach files
                  </Button>
                  {uploading && <Spinner size="sm" />}
                  <span className="text-xs text-muted">
                    Screenshots, logs, mockups — they go on the card.
                  </span>
                </div>

                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {attachments.map((attachment) => (
                      <Chip key={attachment.url} size="sm">
                        <span className="max-w-[12rem] truncate">
                          {attachment.name}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${attachment.name}`}
                          disabled={busy}
                          onClick={() => removeAttachment(attachment.url)}
                          className="ml-1 text-muted transition-colors hover:text-foreground disabled:opacity-50"
                        >
                          <XMarkIcon aria-hidden="true" className="size-3" />
                        </button>
                      </Chip>
                    ))}
                  </div>
                )}
              </div>

              {/* Only the one round trip that files the card, which is quick.
                  The writing happens afterwards, on the board. */}
              {pending === "generate" && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <Spinner size="sm" />
                  Filing the card — the assistant writes it on the board.
                </p>
              )}

              {aiAvailable === false && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <SparklesIcon aria-hidden="true" className="size-4" />
                  Link and clone a repository to use AI.
                </p>
              )}

              {error && <p className="text-xs text-danger">{error}</p>}
            </div>
          </Modal.Body>

          <Modal.Footer className="px-6 pb-6 pt-4">
            <Button variant="secondary" isDisabled={busy} onPress={close}>
              Cancel
            </Button>
            {aiAvailable === false ? (
              // No clone, so nothing for the AI to read: filing the note as is
              // is the default, and Generate stays visible but disabled.
              <ButtonGroup>
                <Button
                  variant="primary"
                  isPending={pending === "asis"}
                  isDisabled={busy || !note.trim()}
                  onPress={createAsIs}
                >
                  {pending === "asis" ? "Creating..." : "Create task"}
                </Button>
                <Dropdown>
                  <Button
                    variant="primary"
                    isIconOnly
                    aria-label="Other ways to create this task"
                    isDisabled={busy || !note.trim()}
                  >
                    <ChevronDownIcon aria-hidden="true" className="size-4" />
                  </Button>
                  <Dropdown.Popover>
                    <Dropdown.Menu disabledKeys={["generate"]}>
                      <Dropdown.Item
                        id="generate"
                        textValue="Generate with AI. Link and clone a repository to use AI."
                      >
                        <span className="flex flex-col">
                          <span>Generate with AI</span>
                          <span className="text-xs text-muted">
                            Link and clone a repository to use AI
                          </span>
                        </span>
                      </Dropdown.Item>
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown>
              </ButtonGroup>
            ) : (
            /* A split button: the AI draft is the default, and filing the
                note verbatim is the deliberate second choice behind it.
                While the clone status loads, Generate waits for it. */
            <ButtonGroup>
              <Button
                variant="primary"
                isPending={pending === "generate"}
                isDisabled={busy || !note.trim() || aiAvailable === null}
                onPress={generate}
              >
                <SparklesIcon aria-hidden="true" className="size-4" />
                {pending === "generate" ? "Generating..." : "Generate Task"}
              </Button>
              <Dropdown>
                <Button
                  variant="primary"
                  isIconOnly
                  aria-label="Other ways to create this task"
                  isDisabled={busy || !note.trim()}
                >
                  <ChevronDownIcon aria-hidden="true" className="size-4" />
                </Button>
                <Dropdown.Popover>
                  <Dropdown.Menu
                    onAction={(key) => {
                      if (key === "asis") void createAsIs();
                    }}
                  >
                    <Dropdown.Item
                      id="asis"
                      textValue="Create the task as is, without the AI"
                    >
                      Create the task as is
                    </Dropdown.Item>
                  </Dropdown.Menu>
                </Dropdown.Popover>
              </Dropdown>
            </ButtonGroup>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
