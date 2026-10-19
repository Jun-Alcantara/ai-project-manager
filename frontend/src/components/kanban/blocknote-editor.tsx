"use client";

import "@blocknote/mantine/style.css";
import type {
  BlockNoteEditor as CoreBlockNoteEditor,
  PartialBlock,
} from "@blocknote/core";
import { BlockNoteView } from "@blocknote/mantine";
import {
  SuggestionMenuController,
  useCreateBlockNote,
} from "@blocknote/react";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import {
  personMentionItems,
  taskMentionItems,
} from "@/components/mention-menu-items";
import { useMentionSources } from "@/contexts/mention-sources-context";

interface BlockNoteEditorProps {
  /** Markdown fallback, used only when there is no stored block document. */
  initialMarkdown: string | null;
  /** The stored block document. Preferred over the markdown when present. */
  initialJson?: unknown[] | null;
  /**
   * Called on every content change with both representations: the JSON is the
   * lossless one to persist, the markdown is what the AI and MCP tools read.
   */
  onChange: (markdown: string, json: unknown[]) => void;
  /**
   * False renders the same document as a read-only preview: BlockNote drops its
   * toolbars, side menu and slash menu on its own, so the content is all that
   * is left. Defaults to an editable surface.
   */
  editable?: boolean;
  /**
   * Hands out the editor instance once it exists, for callers that need to
   * change blocks from outside (e.g. `editor.updateBlock`).
   */
  onEditorReady?: (editor: BlockNoteEditorInstance) => void;
}

/** The editor instance this component creates (BlockNote's default schema). */
export type BlockNoteEditorInstance = CoreBlockNoteEditor;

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

/** The rich-text surface behind both of a task's bodies: description and notes. */
export function BlockNoteEditor({
  initialMarkdown,
  initialJson,
  onChange,
  editable = true,
  onEditorReady,
}: BlockNoteEditorProps) {
  // `@` and `#` come from whatever page this editor is on — see the context.
  const mentions = useMentionSources();
  const theme = useSyncExternalStore(
    themeSubscribe,
    themeGetSnapshot,
    themeGetServerSnapshot,
  );

  const editor = useCreateBlockNote({
    // Presence of this option is what makes BlockNote render the "Upload" tab
    // in the image/video/audio/file panel, and what enables paste and drop.
    uploadFile: async (file: File) => (await api.uploadFile(file)).url,
    initialContent: initialJson?.length
      ? (initialJson as PartialBlock[])
      : undefined,
  });
  const initialized = useRef(false);
  // Loading markdown into the editor edits the document, which fires onChange.
  // Callers must not see that as a user edit, or merely opening a task would
  // mark it dirty and trigger a save.
  const hydrating = useRef(false);

  useEffect(() => {
    if (initialized.current || !editor) return;
    initialized.current = true;

    // Only tasks last written by a markdown-only tool need parsing; anything
    // with a block document was already loaded through initialContent.
    if (initialJson?.length || !initialMarkdown) return;

    const blocks = editor.tryParseMarkdownToBlocks(initialMarkdown);
    if (blocks.length > 0) {
      hydrating.current = true;
      editor.replaceBlocks(editor.document, blocks);
      hydrating.current = false;
    }
  }, [editor, initialMarkdown, initialJson]);

  useEffect(() => {
    if (editor) onEditorReady?.(editor);
  }, [editor, onEditorReady]);

  const handleChange = useCallback(() => {
    if (!editor || hydrating.current) return;
    onChange(editor.blocksToMarkdownLossy(), editor.document);
  }, [editor, onChange]);

  const getPersonItems = useCallback(
    (query: string) =>
      Promise.resolve(
        !editor || !mentions
          ? []
          : personMentionItems(editor, mentions.members, query, {
              currentUserId: mentions.currentUserId,
            }),
      ),
    [editor, mentions],
  );

  const getTaskItems = useCallback(
    (query: string) =>
      Promise.resolve(
        !editor || !mentions
          ? []
          : taskMentionItems(editor, mentions.tasks, mentions.projectId, query),
      ),
    [editor, mentions],
  );

  /**
   * Tab while a suggestion menu is open takes the highlighted entry, the same
   * as in the comment composer. BlockNote only answers to Enter on the editor
   * element, so this hands it that Enter rather than tracking the row itself.
   * Captured on the wrapper so it runs before ProseMirror's own Tab (indent).
   */
  const handleKeyDown = (event: React.KeyboardEvent) => {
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
    }
  };

  return (
    // An empty document collapses to a single line, leaving nothing to aim at
    // on a brand-new task. The wrapper guarantees a visible editing surface and
    // hands focus to the editor when you click the blank space below the text.
    //
    // Only the wrapper's own blank area should refocus: BlockNote's popups
    // (file panel, toolbars) render inside this div rather than in a portal,
    // so focusing on bubbled clicks would dismiss them mid-interaction.
    <div
      className={`w-full shrink-0 ${editable ? "cursor-text min-h-[12rem]" : ""}`}
      onClick={(event) => {
        if (!editable) return;
        if (event.target === event.currentTarget) editor?.focus();
      }}
      onKeyDownCapture={handleKeyDown}
    >
      <BlockNoteView
        editor={editor}
        editable={editable}
        theme={theme}
        onChange={handleChange}
        // BlockNote reserves ~54px of inline padding for the drag handles it
        // shows on hover. Nothing hovers a preview, so the gutter is dropped
        // and the text lines up with everything else in the pane.
        className={`[&_.bn-editor]:!bg-transparent ${
          editable ? "" : "[&_.bn-editor]:!px-0"
        }`}
        formattingToolbar
        linkToolbar
        slashMenu
        sideMenu
        filePanel
      >
        {/* Only while editing: a preview has nothing to type into, and a
            mounted controller there would listen for a trigger that can
            never arrive. */}
        {mentions && editable && (
          <>
            <SuggestionMenuController
              triggerCharacter="@"
              getItems={getPersonItems}
            />
            <SuggestionMenuController
              triggerCharacter="#"
              getItems={getTaskItems}
            />
          </>
        )}
      </BlockNoteView>
    </div>
  );
}
