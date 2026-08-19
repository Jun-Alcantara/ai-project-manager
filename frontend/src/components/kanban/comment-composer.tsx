"use client";

import "@blocknote/mantine/style.css";
import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";
import { filterSuggestionItems } from "@blocknote/core/extensions";
import { BlockNoteView } from "@blocknote/mantine";
import {
  SuggestionMenuController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { Button } from "@heroui/react";
import { PaperAirplaneIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type ProjectMember } from "@/lib/api";
import { mentionHref } from "@/lib/mentions";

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
   * Enter posts, Shift+Enter breaks the line, Cmd/Ctrl+Enter always posts.
   * Captured on the wrapper so it runs before ProseMirror's own binding.
   */
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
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
    async (query: string): Promise<DefaultReactSuggestionItem[]> => {
      if (!editor) return [];

      const aiItem: DefaultReactSuggestionItem = {
        title: "AI",
        subtext: "Answers from the codebase",
        aliases: ["ai", "claude", "assistant"],
        group: "Ask",
        icon: <SparklesIcon aria-hidden="true" className="size-4 text-accent" />,
        onItemClick: () => {
          // Plain text, not a link: `@ai` is the grammar an agent posting over
          // MCP can also type, and the server matches on exactly that.
          editor.insertInlineContent(["@ai "]);
        },
      };

      const memberItems: DefaultReactSuggestionItem[] = members
        // Mentioning yourself files a notice you would never be sent anyway.
        .filter((member) => member.userId !== currentUserId)
        .map((member) => {
          const name = `${member.firstName} ${member.lastName}`.trim();
          return {
            title: name || member.email,
            subtext: member.email,
            aliases: [member.email],
            group: "People",
            onItemClick: () => {
              // A markdown link rather than bare text: it survives the
              // markdown round-trip and carries the user id, so the server
              // never has to match a display name back to a person.
              editor.insertInlineContent([
                {
                  type: "link",
                  href: mentionHref(member.userId),
                  content: `@${name || member.email}`,
                },
                " ",
              ]);
            },
          };
        });

      return filterSuggestionItems([aiItem, ...memberItems], query);
    },
    [editor, members, currentUserId],
  );

  return (
    <div
      className="rounded-md border border-border bg-background focus-within:border-primary"
      onKeyDownCapture={handleKeyDown}
    >
      <BlockNoteView
        editor={editor}
        theme={theme}
        onChange={handleChange}
        // The composer is a few lines at the bottom of a modal, not a page:
        // it drops BlockNote's hover gutter and grows only as far as it can
        // before scrolling itself.
        className="max-h-56 min-h-[3rem] overflow-y-auto [&_.bn-editor]:!bg-transparent [&_.bn-editor]:!px-3 [&_.bn-editor]:!py-2"
        formattingToolbar
        linkToolbar
        slashMenu
        sideMenu={false}
        filePanel
      >
        <SuggestionMenuController
          triggerCharacter="@"
          getItems={getMentionItems}
        />
      </BlockNoteView>

      <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
        <p className="text-[11px] text-muted">
          {onCancel
            ? "Enter to save · Escape to cancel"
            : "Enter to send · Shift+Enter for a new line · @ to mention"}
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
