"use client";

import "@blocknote/mantine/style.css";
import type { Block, BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import {
  SuggestionMenuController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { offset, shift, size } from "@floating-ui/react";
import { Button } from "@heroui/react";
import {
  PaperAirplaneIcon,
  PaperClipIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError, type ProjectMember } from "@/lib/api";
import {
  personMentionItems,
  taskMentionItems,
} from "@/components/mention-menu-items";
import { useMentionSources } from "@/contexts/mention-sources-context";

/**
 * Blocks where Enter has a job of its own — continuing a list, adding a line
 * of code. Everywhere else Enter posts the comment, which is how the plain
 * `<textarea>` this replaced behaved and what people still expect.
 */
const ENTER_IS_NATIVE = new Set([
  "codeBlock",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
]);

/**
 * The `@` / `#` menus open upwards here. BlockNote picks above or below by
 * measuring the space inside the composer's own little scroll box, which is
 * small both ways, so it chose below — and the composer sits at the very
 * bottom of the panel, where the menu was clipped to a sliver. Above is the
 * only side with room, so it is fixed there, and the height is capped by the
 * viewport rather than by that scroll box.
 */
const SUGGESTION_MENU_FLOATING = {
  useFloatingOptions: {
    placement: "top-start" as const,
    middleware: [
      offset(10),
      shift(),
      size({
        boundary: typeof document === "undefined" ? undefined : document.body,
        padding: 10,
        apply({ elements, availableHeight }) {
          elements.floating.style.maxHeight = `${Math.max(0, Math.min(availableHeight, 320))}px`;
        },
      }),
    ],
  },
};

/** The server's ceiling for one file (backend/src/uploads/uploads.service.ts). */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** The same cap a new card takes on its attachments (create-task-modal.tsx). */
const MAX_ATTACHMENTS = 20;

const ATTACHMENT_LIMIT_MESSAGE = `Up to ${MAX_ATTACHMENTS} attachments per comment — the rest were not attached.`;

/** Blocks that hold an uploaded file rather than text. */
const FILE_BLOCK_TYPES = new Set(["image", "video", "audio", "file"]);

/** Nested blocks included: a file can sit inside a list item. */
function countAttachments(blocks: Block[]): number {
  return blocks.reduce(
    (count, block) =>
      count +
      (FILE_BLOCK_TYPES.has(block.type) ? 1 : 0) +
      countAttachments(block.children),
    0,
  );
}

/**
 * The document without file blocks that never got a file: a placeholder
 * `/image` left unfilled, or one whose upload has not come back. Neither has
 * anything to show once posted, and a saved draft that kept one would reopen
 * with an empty "Add image" box in it.
 */
function withoutEmptyFiles(blocks: Block[]): Block[] {
  return blocks.filter(
    (block) =>
      !FILE_BLOCK_TYPES.has(block.type) ||
      !!(block.props as { url?: string }).url,
  );
}

/** The block a picked file goes into, the same way a dropped one is chosen. */
function blockTypeFor(file: File): string {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "file";
}

/** Why a file did not attach, to follow its name. */
function uploadFailure(error: unknown): string {
  // A refusal from the server already says why ("Unsupported file type:
  // .svg"). Anything else is the request never arriving, whose own message
  // names the API's address — no help to someone attaching a screenshot.
  return error instanceof ApiError
    ? error.message
    : "The upload did not finish — check your connection and try again.";
}

function themeSubscribe(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

function themeGetSnapshot(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function themeGetServerSnapshot(): "light" | "dark" {
  return "dark";
}

export interface ComposerValue {
  /** Markdown — the canonical body. */
  content: string;
  /** The block tree it was rendered from, stored alongside it. */
  contentJson: unknown[];
}

/**
 * The comment box: the same BlockNote surface the Description and Technical
 * tabs use, so a person's side of the thread can be as formatted as the AI's,
 * with an `@` menu that offers the project's members as well as the AI.
 */
export function KanbanCommentComposer({
  members,
  currentUserId,
  submitting,
  onSubmit,
  initialJson,
  submitLabel,
  onCancel,
  autoFocus = false,
  onDraftChange,
}: {
  members: ProjectMember[];
  currentUserId: string;
  submitting: boolean;
  onSubmit: (value: ComposerValue) => void;
  /** Seeds the editor when reopening a draft or editing an existing comment. */
  initialJson?: unknown[] | null;
  submitLabel?: string;
  /** Present only in edit mode; its absence is what makes this the composer. */
  onCancel?: () => void;
  autoFocus?: boolean;
  /**
   * Fires on every keystroke with the current block tree, or null once the
   * editor is empty. Used to keep an unsent comment across a card being closed.
   */
  onDraftChange?: (json: unknown[] | null) => void;
}) {
  // Tickets for the `#` menu. From the page rather than a prop: this composer
  // is mounted four layers below the board in a thread or an edited row.
  const mentions = useMentionSources();
  const theme = useSyncExternalStore(
    themeSubscribe,
    themeGetSnapshot,
    themeGetServerSnapshot,
  );
  const [isEmpty, setIsEmpty] = useState(true);
  // How many files are on their way up. While any are, the comment cannot be
  // sent: the block a file is going into has no url yet, so posting would
  // drop it from the comment without a word.
  const [uploadCount, setUploadCount] = useState(0);
  // One line per file that did not attach, naming it and saying why.
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // For the upload callback, which BlockNote is handed before the editor it
  // belongs to exists.
  const editorRef = useRef<BlockNoteEditor | null>(null);

  const reportUploadError = useCallback((message: string) => {
    setUploadErrors((current) =>
      current.includes(message) ? current : [...current, message],
    );
  }, []);

  /**
   * Every file that reaches this comment comes through here — picked with the
   * paperclip, dropped, pasted, or chosen from `/image` — so the checks and
   * the reporting are the same whichever way it arrived.
   *
   * A file that does not make it resolves to an empty url rather than
   * throwing. BlockNote's drop and paste handlers fire this without anyone
   * awaiting the result, so a throw went nowhere and left an empty "Add image"
   * box behind. Instead the failure is reported by name and the placeholder is
   * taken out — on the next tick, once BlockNote has finished writing the
   * empty url onto it, since it would throw on a block that was already gone.
   */
  const uploadFile = async (file: File, blockId?: string): Promise<string> => {
    const refuse = (message: string) => {
      reportUploadError(message);
      const editor = editorRef.current;
      if (editor && blockId) {
        setTimeout(() => {
          if (!editor.getBlock(blockId)) return;
          // The only block in the box becomes an empty line instead: the
          // document always has to hold one.
          if (editor.document.length === 1) {
            editor.replaceBlocks([blockId], [{ type: "paragraph" }]);
          } else {
            editor.removeBlocks([blockId]);
          }
        }, 0);
      }
      return "";
    };

    // The block this file is going into is already in the document, so a
    // count over the cap means this is the file that went over it.
    if (
      editorRef.current &&
      countAttachments(editorRef.current.document) > MAX_ATTACHMENTS
    ) {
      return refuse(ATTACHMENT_LIMIT_MESSAGE);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return refuse(
        `"${file.name}" was not attached. It is over the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit.`,
      );
    }

    setUploadCount((count) => count + 1);
    try {
      return (await api.uploadFile(file)).url;
    } catch (error) {
      return refuse(`"${file.name}" was not attached. ${uploadFailure(error)}`);
    } finally {
      setUploadCount((count) => count - 1);
    }
  };

  const editor = useCreateBlockNote({
    // Presence of this option is what makes BlockNote accept a pasted or
    // dropped file — the same upload endpoint the task bodies use.
    uploadFile,
    initialContent: initialJson?.length
      ? (initialJson as PartialBlock[])
      : undefined,
    // BlockNote's default talks about the slash menu. The thread's own hint is
    // the mention, which is the thing people come here to do.
    dictionary: {
      ...en,
      placeholders: {
        ...en.placeholders,
        default: "Write a comment… @ for people, # for tickets",
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Kept in a ref so the Enter handler, which is bound once, always sees the
  // current submit callback rather than the one from its first render.
  const submitRef = useRef<() => void>(() => {});

  const isDocumentEmpty = useCallback(
    (ed: BlockNoteEditor) =>
      ed.blocksToMarkdownLossy(withoutEmptyFiles(ed.document)).trim()
        .length === 0,
    [],
  );

  const handleSubmit = useCallback(() => {
    if (!editor || submitting || uploadCount > 0) return;
    const blocks = withoutEmptyFiles(editor.document);
    const content = editor.blocksToMarkdownLossy(blocks).trim();
    if (!content) return;

    onSubmit({ content, contentJson: blocks });
    setUploadErrors([]);

    // Edit mode hands the comment back to the thread and unmounts; the
    // composer stays put and has to clear itself for the next one.
    if (!onCancel) {
      editor.replaceBlocks(editor.document, [{ type: "paragraph" }]);
      setIsEmpty(true);
      onDraftChange?.(null);
    }
  }, [editor, submitting, uploadCount, onSubmit, onCancel, onDraftChange]);

  /**
   * Files from the paperclip. Each gets its block straight away, where
   * BlockNote shows it as loading, and they upload side by side — the same
   * blocks a drop or a paste produces, so the comment reads the same either
   * way.
   */
  const attachFiles = async (files: File[]) => {
    if (!editor || files.length === 0) return;
    // A fresh pick starts a fresh list: what is shown is about this batch.
    setUploadErrors([]);

    const room = MAX_ATTACHMENTS - countAttachments(editor.document);
    const taken = files.slice(0, Math.max(0, room));
    if (taken.length < files.length) reportUploadError(ATTACHMENT_LIMIT_MESSAGE);
    if (taken.length === 0) return;

    const fileBlocks = taken.map(
      (file) =>
        ({ type: blockTypeFor(file), props: { name: file.name } }) as PartialBlock,
    );
    const cursor = editor.getTextCursorPosition().block;
    const isBlankLine =
      cursor.type === "paragraph" &&
      Array.isArray(cursor.content) &&
      cursor.content.length === 0;
    // Files at the very end of the box would leave nowhere to put the caret
    // after them — the trailing strip BlockNote offers for that is switched
    // off here — so a line to carry on typing on comes with them.
    const tail: PartialBlock[] =
      editor.document.at(-1)?.id === cursor.id ? [{ type: "paragraph" }] : [];
    const inserted = isBlankLine
      ? editor.replaceBlocks([cursor], [...fileBlocks, ...tail]).insertedBlocks
      : editor.insertBlocks([...fileBlocks, ...tail], cursor, "after");
    if (tail.length > 0) {
      editor.setTextCursorPosition(inserted[inserted.length - 1], "end");
    }
    editor.focus();

    await Promise.all(
      inserted.slice(0, taken.length).map(async (block, index) => {
        const url = await editor.uploadFile?.(taken[index], block.id);
        // Left alone if it failed (the upload took its block out) or if the
        // person removed it while it was still on its way.
        if (typeof url === "string" && url && editor.getBlock(block.id)) {
          editor.updateBlock(block.id, { props: { url } } as PartialBlock);
        }
      }),
    );
  };

  // Written in an effect rather than during render: the Enter handler is bound
  // once and has to see the current callback, but a ref must not be touched
  // mid-render.
  useEffect(() => {
    submitRef.current = handleSubmit;
  }, [handleSubmit]);

  useEffect(() => {
    if (autoFocus) editor?.focus();
  }, [autoFocus, editor]);

  const handleChange = useCallback(() => {
    if (!editor) return;
    const empty = isDocumentEmpty(editor);
    setIsEmpty(empty);
    onDraftChange?.(empty ? null : withoutEmptyFiles(editor.document));
  }, [editor, isDocumentEmpty, onDraftChange]);

  /**
   * Enter posts, Shift+Enter breaks the line, Cmd/Ctrl+Enter always posts,
   * and Tab takes whoever the `@` menu is offering.
   * Captured on the wrapper so it runs before ProseMirror's own binding.
   */
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
      return;
    }
    // Tab while the `@` menu is open takes the highlighted entry — the first
    // one, unless the arrows have moved it. BlockNote listens for the menu's
    // keys on the editor element itself and only answers to Enter there, so
    // handing it the Enter it waits for reuses its own selection rather than
    // keeping a second copy of which row is current.
    if (
      event.key === "Tab" &&
      !event.shiftKey &&
      editor &&
      document.querySelector(".bn-suggestion-menu")
    ) {
      event.preventDefault();
      editor.domElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      return;
    }

    if (event.key !== "Enter" || event.shiftKey || !editor) return;

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      submitRef.current();
      return;
    }
    // The suggestion menu owns Enter while it is open — taking it here would
    // post the comment instead of picking whoever is highlighted.
    if (document.querySelector(".bn-suggestion-menu")) return;

    const { block } = editor.getTextCursorPosition();
    if (ENTER_IS_NATIVE.has(block.type)) return;

    event.preventDefault();
    submitRef.current();
  };

  const getMentionItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> =>
      !editor
        ? []
        : // The AI is on the menu here and nowhere else: a thread is the one
          // place a mention actually starts a run.
          personMentionItems(editor, members, query, {
            currentUserId,
            includeAi: true,
          }),
    [editor, members, currentUserId],
  );

  const getTaskItems = useCallback(
    async (query: string): Promise<DefaultReactSuggestionItem[]> =>
      !editor || !mentions
        ? []
        : taskMentionItems(editor, mentions.tasks, mentions.projectId, query),
    [editor, mentions],
  );

  return (
    <div
      // `bg-surface`, the same as a comment card: the column behind it is
      // painted darker than the panel now, and on that ground a box the
      // colour of the background had no edge to speak of.
      //
      // `comment-composer` is the hook for the image tiles in globals.css.
      className="comment-composer rounded-md border border-border bg-surface focus-within:border-primary"
      onKeyDownCapture={handleKeyDown}
    >
      {/* The composer starts exactly one line tall and grows with what is
          typed, up to a few lines, after which it scrolls itself.

          The height lives on this wrapper rather than on BlockNoteView's
          className, because that className is applied to *two* elements — the
          container and an empty inner div BlockNote portals its popups into.
          A min-height there is charged twice, once to a div with nothing in
          it, which is what left a block of dead space under the caret. */}
      <div className="max-h-56 overflow-y-auto">
        <BlockNoteView
          editor={editor}
          theme={theme}
          onChange={handleChange}
          // A few lines at the bottom of a modal, not a page: no hover gutter,
          // tighter padding than a task body gets, and no trailing block.
          //
          // `.bn-trailing-block` is a 30px invisible strip BlockNote puts
          // below the last block so you can click past your content to append
          // another. That earns its space in a full-page editor; in a
          // three-line comment box it is just a gap under the caret, and the
          // whole surface is already one click away. The task bodies keep
          // theirs — this only turns it off here.
          //
          // The size override is on `.bn-editor` because BlockNote's own
          // `.bn-default-styles` puts a hard 16px there, which is a page
          // editor's size, not a comment box's. 14px is what a posted comment
          // renders at, so the words do not change size when they are sent.
          className="[&_.bn-editor]:!bg-transparent [&_.bn-editor]:!px-3 [&_.bn-editor]:!py-2 [&_.bn-editor]:!text-[14px] [&_.bn-trailing-block]:!h-0"
          formattingToolbar
          linkToolbar
          slashMenu
          sideMenu={false}
          filePanel
        >
          <SuggestionMenuController
            triggerCharacter="@"
            getItems={getMentionItems}
            floatingUIOptions={SUGGESTION_MENU_FLOATING}
          />
          <SuggestionMenuController
            triggerCharacter="#"
            getItems={getTaskItems}
            floatingUIOptions={SUGGESTION_MENU_FLOATING}
          />
        </BlockNoteView>
      </div>

      {/* Next to the files they are about rather than in a toast: a batch
          can have several, and each one names its file. They stay until
          dismissed, the next pick, or the comment going out. */}
      {uploadErrors.length > 0 && (
        <div className="flex items-start gap-2 border-t border-border px-3 py-1.5">
          <ul className="min-w-0 flex-1 space-y-0.5 text-[11px] leading-relaxed text-danger">
            {uploadErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          <button
            type="button"
            aria-label="Dismiss upload messages"
            onClick={() => setUploadErrors([])}
            className="mt-0.5 shrink-0 text-muted transition-colors hover:text-foreground"
          >
            <XMarkIcon aria-hidden="true" className="size-3" />
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
        <p className="text-[11px] text-muted">
          {uploadCount > 0
            ? `Uploading ${uploadCount} ${uploadCount === 1 ? "file" : "files"} — you can send once ${uploadCount === 1 ? "it is" : "they are"} done`
            : onCancel
              ? "Enter to save · Escape to cancel"
              : "Enter to send · Shift+Enter for a new line · @ people · # tickets"}
        </p>
        <div className="flex items-center gap-1">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              // Copied out before the reset below, which empties the list.
              const files = Array.from(event.target.files ?? []);
              // Without this, picking the same file twice in a row fires no
              // change event the second time.
              event.target.value = "";
              void attachFiles(files);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            isIconOnly
            aria-label="Attach files"
            onPress={() => fileInputRef.current?.click()}
            className="!size-7 !min-w-0 text-muted"
          >
            <PaperClipIcon aria-hidden="true" className="size-3.5" />
          </Button>
          {onCancel && (
            <Button variant="ghost" size="sm" onPress={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            variant={onCancel ? "primary" : "ghost"}
            size="sm"
            isIconOnly={!onCancel}
            isDisabled={isEmpty || uploadCount > 0}
            isPending={submitting}
            onPress={handleSubmit}
            className={onCancel ? "" : "!size-7 !min-w-0 text-primary"}
          >
            {onCancel ? (
              (submitLabel ?? "Save")
            ) : (
              <PaperAirplaneIcon aria-hidden="true" className="size-3" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
