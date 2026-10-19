"use client";

import "@blocknote/mantine/style.css";
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import {
  SuggestionMenuController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { offset, shift, size } from "@floating-ui/react";
import { Button } from "@heroui/react";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type ProjectMember } from "@/lib/api";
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

  const editor = useCreateBlockNote({
    // Presence of this option is what makes BlockNote accept a pasted or
    // dropped image — the same upload path the task bodies use.
    uploadFile: async (file: File) => (await api.uploadFile(file)).url,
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

  // Kept in a ref so the Enter handler, which is bound once, always sees the
  // current submit callback rather than the one from its first render.
  const submitRef = useRef<() => void>(() => {});

  const isDocumentEmpty = useCallback(
    (ed: BlockNoteEditor) => ed.blocksToMarkdownLossy().trim().length === 0,
    [],
  );

  const handleSubmit = useCallback(() => {
    if (!editor || submitting) return;
    const content = editor.blocksToMarkdownLossy().trim();
    if (!content) return;

    onSubmit({ content, contentJson: editor.document });

    // Edit mode hands the comment back to the thread and unmounts; the
    // composer stays put and has to clear itself for the next one.
    if (!onCancel) {
      editor.replaceBlocks(editor.document, [{ type: "paragraph" }]);
      setIsEmpty(true);
      onDraftChange?.(null);
    }
  }, [editor, submitting, onSubmit, onCancel, onDraftChange]);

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
    onDraftChange?.(empty ? null : editor.document);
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
      className="rounded-md border border-border bg-surface focus-within:border-primary"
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

      <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
        <p className="text-[11px] text-muted">
          {onCancel
            ? "Enter to save · Escape to cancel"
            : "Enter to send · Shift+Enter for a new line · @ people · # tickets"}
        </p>
        <div className="flex items-center gap-1">
          {onCancel && (
            <Button variant="ghost" size="sm" onPress={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            variant={onCancel ? "primary" : "ghost"}
            size="sm"
            isIconOnly={!onCancel}
            isDisabled={isEmpty}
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
