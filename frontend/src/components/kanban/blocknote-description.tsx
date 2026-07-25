"use client";

import "@blocknote/mantine/style.css";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

interface BlockNoteDescriptionProps {
  /** Markdown string to initialize the editor with. */
  initialMarkdown: string | null;
  /** Called with the markdown representation whenever content changes. */
  onChange: (markdown: string) => void;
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

export function BlockNoteDescription({
  initialMarkdown,
  onChange,
}: BlockNoteDescriptionProps) {
  const theme = useSyncExternalStore(
    themeSubscribe,
    themeGetSnapshot,
    themeGetServerSnapshot,
  );

  const editor = useCreateBlockNote();
  const initialized = useRef(false);

  useEffect(() => {
    if (initialized.current || !editor) return;
    initialized.current = true;

    if (initialMarkdown) {
      const blocks = editor.tryParseMarkdownToBlocks(initialMarkdown);
      if (blocks.length > 0) {
        editor.replaceBlocks(editor.document, blocks);
      }
    }
  }, [editor, initialMarkdown]);

  const handleChange = useCallback(() => {
    if (!editor) return;
    const markdown = editor.blocksToMarkdownLossy();
    onChange(markdown);
  }, [editor, onChange]);

  return (
    <BlockNoteView
      editor={editor}
      theme={theme}
      onChange={handleChange}
      className="[&_.bn-editor]:!bg-transparent"
      formattingToolbar
      linkToolbar
      slashMenu
      sideMenu
    />
  );
}
