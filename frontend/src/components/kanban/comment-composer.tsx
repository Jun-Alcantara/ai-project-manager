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
import {
  api,
  ApiError,
  MAX_UPLOAD_BYTES,
  type ProjectMember,
} from "@/lib/api";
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

/**
 * How many files one comment can carry. The same figure a new card takes on
 * its attachments (create-task-modal.tsx), but its own setting: the two
 * limits only happen to agree.
 */
const MAX_ATTACHMENTS = 20;

const ATTACHMENT_LIMIT_MESSAGE = `Up to ${MAX_ATTACHMENTS} attachments per comment — the rest were not attached.`;

/** Blocks that hold an uploaded file rather than text. */
const FILE_BLOCK_TYPES = new Set(["image", "video", "audio", "file"]);

function isEmptyFile(block: Block): boolean {
  return (
    FILE_BLOCK_TYPES.has(block.type) && !(block.props as { url?: string }).url
  );
}

/** Files that arrived, nested ones included: a file can sit in a list item. */
function countFiles(blocks: Block[]): number {
  return blocks.reduce(
    (count, block) =>
      count +
      (FILE_BLOCK_TYPES.has(block.type) && !isEmptyFile(block) ? 1 : 0) +
      countFiles(block.children),
    0,
  );
}

/**
 * The document without file blocks that never got a file: a placeholder
 * `/image` left unfilled, or one whose upload has not come back. Neither has
 * anything to show once posted, and a saved draft that kept one would reopen
 * with an empty "Add image" box in it. Anything nested under one is kept,
 * moved up into its place.
 */
function withoutEmptyFiles(blocks: Block[]): Block[] {
  return blocks.flatMap((block) =>
    isEmptyFile(block)
      ? withoutEmptyFiles(block.children)
      : [{ ...block, children: withoutEmptyFiles(block.children) }],
  );
}

/**
 * The block a file goes into. Only an image gets a block of its own kind;
 * anything else — a video and a voice note included — goes in as a file,
 * which posts as a link under its name. The video and audio blocks do not
 * survive the trip to markdown: a video comes out as `![name](url)`, which
 * the thread would draw as a broken picture, and audio as raw `<audio>`
 * markup, which it would print as text.
 */
function blockTypeFor(file: File): "image" | "file" {
  return file.type.startsWith("image/") ? "image" : "file";
}

/**
 * The files a drop or a paste is carrying, when files are what it is about.
 *
 * Read straight off the event, all at once: the browser empties a drop's or
 * a paste's data the moment the event is over, which is why BlockNote's own
 * handler — reading one file, awaiting its upload, then reaching for the
 * next — only ever got the first.
 *
 * Rich content outranks the files riding along with it, as BlockNote ranks
 * it: an image copied from a web page, or cells copied from a spreadsheet,
 * arrive as HTML with a picture of themselves attached, and the HTML is what
 * was meant.
 */
function transferredFiles(data: DataTransfer | null): File[] {
  if (!data || data.files.length === 0) return [];
  const isRich = ["vscode-editor-data", "blocknote/html", "text/html"].some(
    (type) => data.types.includes(type),
  );
  return isRich ? [] : Array.from(data.files);
}

/**
 * Takes out a file block whose file never came. Swapped for an empty line
 * instead when anything is nested under it, which removing would take along,
 * or when it is the only block, since the document always has to hold one.
 */
function removePlaceholder(editor: BlockNoteEditor, blockId: string) {
  const block = editor.getBlock(blockId);
  if (!block) return;
  if (block.children.length > 0 || editor.document.length === 1) {
    editor.replaceBlocks(
      [blockId],
      [{ type: "paragraph", children: block.children }],
    );
  } else {
    editor.removeBlocks([blockId]);
  }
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
  // Seeded from what the box opens with — a reopened draft or a comment being
  // edited — since BlockNote reports no change for its initial content.
  const [isEmpty, setIsEmpty] = useState(() => !initialJson?.length);
  // The blocks whose file is on its way up. While any of them is still in the
  // box the comment cannot be sent: such a block has no url yet, so posting
  // would drop it from the comment without a word. Kept by block rather than
  // as a running count so that deleting a tile that is stuck uploading frees
  // the comment up again.
  const pendingUploads = useRef(new Set<string>());
  const [uploadCount, setUploadCount] = useState(0);
  // One line per file that did not attach, naming it and saying why.
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // For the upload callback, which BlockNote is handed before the editor it
  // belongs to exists.
  const editorRef = useRef<BlockNoteEditor | null>(null);
  // Uploads outlive the box when a card is closed mid-upload; what comes back
  // after that has no editor left to land in.
  const isMounted = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const reportUploadError = useCallback((message: string) => {
    setUploadErrors((current) =>
      current.includes(message) ? current : [...current, message],
    );
  }, []);

  /** Uploads still running whose block is still in the box. */
  const livePendingCount = useCallback((editor: BlockNoteEditor | null) => {
    let live = 0;
    for (const blockId of pendingUploads.current) {
      if (editor?.getBlock(blockId)) live += 1;
    }
    return live;
  }, []);

  const syncUploadCount = useCallback(() => {
    setUploadCount(livePendingCount(editorRef.current));
  }, [livePendingCount]);

  /** Files in the box, counting the ones still uploading. */
  const attachmentCount = useCallback(
    (editor: BlockNoteEditor) =>
      countFiles(editor.document) + livePendingCount(editor),
    [livePendingCount],
  );

  /**
   * Puts one file on the server for the block waiting on it, and hands back
   * its url — or reports, by name, why it did not make it and hands back
   * null. Every file reaching this comment comes through here, so the checks
   * and the wording are the same however it arrived.
   *
   * Only refs and stable callbacks in here: BlockNote keeps the copy of the
   * `uploadFile` below from the first render, and this is what it calls.
   */
  const uploadInto = async (
    file: File,
    blockId: string,
  ): Promise<string | null> => {
    if (file.size > MAX_UPLOAD_BYTES) {
      reportUploadError(
        `"${file.name}" was not attached. It is over the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB limit.`,
      );
      return null;
    }

    pendingUploads.current.add(blockId);
    syncUploadCount();
    try {
      return (await api.uploadFile(file)).url;
    } catch (error) {
      reportUploadError(`"${file.name}" was not attached. ${uploadFailure(error)}`);
      return null;
    } finally {
      pendingUploads.current.delete(blockId);
      syncUploadCount();
    }
  };

  /**
   * The upload BlockNote runs for a file block: one that `attachFiles` below
   * has just made, or one BlockNote's own file panel is filling — `/image`
   * and the "Add image" box it leaves. Either way the block already exists.
   *
   * A file that does not make it resolves to an empty url rather than
   * throwing, which the panel would only answer with a generic error that
   * clears itself. The failure is reported by name instead and the
   * placeholder is taken out — on the next tick, since the panel writes the
   * returned url onto the block as soon as this resolves and would throw on
   * one already gone.
   */
  const uploadFile = async (file: File, blockId?: string): Promise<string> => {
    const editor = editorRef.current;
    if (!editor || !blockId) return "";
    let url: string | null = null;
    if (attachmentCount(editor) >= MAX_ATTACHMENTS) {
      reportUploadError(ATTACHMENT_LIMIT_MESSAGE);
    } else {
      url = await uploadInto(file, blockId);
    }
    if (url) return url;
    setTimeout(() => {
      if (isMounted.current) removePlaceholder(editor, blockId);
    }, 0);
    return "";
  };

  const editor = useCreateBlockNote({
    // Presence of this option is what lets BlockNote's file panel upload at
    // all — the same upload endpoint the task bodies use.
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
   * Files from the paperclip, a drop, or a paste. Each gets its block straight
   * away, where BlockNote shows it uploading, and they upload side by side.
   */
  const attachFiles = async (files: File[]) => {
    if (!editor || files.length === 0) return;
    // A fresh batch starts a fresh list: what is shown is about this one.
    setUploadErrors([]);

    const room = MAX_ATTACHMENTS - attachmentCount(editor);
    const taken = files.slice(0, Math.max(0, room));
    if (taken.length < files.length) reportUploadError(ATTACHMENT_LIMIT_MESSAGE);
    if (taken.length === 0) return;

    const fileBlocks = taken.map(
      (file) =>
        ({ type: blockTypeFor(file), props: { name: file.name } }) as PartialBlock,
    );
    const cursor = editor.getTextCursorPosition().block;
    // Only a line with nothing in it and nothing nested under it is taken
    // over by the files: replacing a block takes its children with it.
    const isBlankLine =
      cursor.type === "paragraph" &&
      Array.isArray(cursor.content) &&
      cursor.content.length === 0 &&
      cursor.children.length === 0;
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
        // Through the editor rather than straight to `uploadFile`: BlockNote
        // only shows a block as uploading for an upload it started.
        const url = await editor.uploadFile?.(taken[index], block.id);
        // Left alone if it failed (`uploadFile` takes its block out), if the
        // person removed it while it was on its way, or if the box is gone.
        if (
          typeof url === "string" &&
          url &&
          isMounted.current &&
          editor.getBlock(block.id)
        ) {
          editor.updateBlock(block.id, { props: { url } } as PartialBlock);
        }
      }),
    );
  };

  /**
   * A drop or a paste that is carrying files is taken off BlockNote and run
   * through `attachFiles`, so it gets every file, the same checks, and a line
   * to keep typing on — see `transferredFiles` for why BlockNote's own handler
   * got only the first. Caught on the way down, before the editor sees it.
   */
  const handleTransfer = (
    event: React.ClipboardEvent | React.DragEvent,
    data: DataTransfer | null,
  ) => {
    const files = transferredFiles(data);
    if (files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "drop") {
      // The editor never sees this drop, so its drop cursor is never told the
      // drag is over and would hang in the box for a few seconds.
      editor?.domElement?.dispatchEvent(new Event("dragend"));
    }
    void attachFiles(files);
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
    // A tile deleted while it was still uploading stops holding the comment.
    syncUploadCount();
    onDraftChange?.(empty ? null : withoutEmptyFiles(editor.document));
  }, [editor, isDocumentEmpty, syncUploadCount, onDraftChange]);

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
    // The rest is about typing. Enter on one of the buttons along the
    // bottom — the paperclip, Cancel — is that button's to answer.
    if (!editor?.domElement?.contains(event.target as Node)) return;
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
      onPasteCapture={(event) => handleTransfer(event, event.clipboardData)}
      onDropCapture={(event) => handleTransfer(event, event.dataTransfer)}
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
