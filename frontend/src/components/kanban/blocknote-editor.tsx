"use client";

import "@blocknote/mantine/style.css";
import type { PartialBlock } from "@blocknote/core";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { api } from "@/lib/api";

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

/** The rich-text surface behind both of a task's bodies: description and notes. */
export function BlockNoteEditor({
  initialMarkdown,
  initialJson,
  onChange,
}: BlockNoteEditorProps) {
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

  const handleChange = useCallback(() => {
    if (!editor || hydrating.current) return;
    onChange(editor.blocksToMarkdownLossy(), editor.document);
  }, [editor, onChange]);

  return (
    // An empty document collapses to a single line, leaving nothing to aim at
    // on a brand-new task. The wrapper guarantees a visible editing surface and
    // hands focus to the editor when you click the blank space below the text.
    //
    // Only the wrapper's own blank area should refocus: BlockNote's popups
    // (file panel, toolbars) render inside this div rather than in a portal,
    // so focusing on bubbled clicks would dismiss them mid-interaction.
    <div
      className="w-full shrink-0 cursor-text min-h-[12rem]"
      onClick={(event) => {
        if (event.target === event.currentTarget) editor?.focus();
      }}
    >
      <BlockNoteView
        editor={editor}
        theme={theme}
        onChange={handleChange}
        className="[&_.bn-editor]:!bg-transparent"
        formattingToolbar
        linkToolbar
        slashMenu
        sideMenu
        filePanel
      />
    </div>
  );
}
