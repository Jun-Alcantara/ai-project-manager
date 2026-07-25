"use client";

import { useRef, useState, useCallback, useEffect } from "react";
import { Button } from "@heroui/react";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";

const MIN_HEIGHT = 40;

export function KanbanCommentInput({
  onSubmit,
  submitting,
}: {
  onSubmit: (content: string) => void;
  submitting: boolean;
}) {
  const [content, setContent] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);

  const autoResize = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    el.style.paddingTop = "";
    el.style.paddingBottom = "";
    el.style.height = "auto";
    const scrollH = el.scrollHeight;
    if (scrollH < MIN_HEIGHT) {
      const pad = (MIN_HEIGHT - scrollH) / 2;
      el.style.paddingTop = pad + "px";
      el.style.paddingBottom = pad + "px";
      el.style.height = MIN_HEIGHT + "px";
    } else {
      el.style.height = scrollH + "px";
    }
  }, []);

  useEffect(() => {
    autoResize();
  }, [autoResize]);

  const handleFocus = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    if (!el.innerText?.trim()) {
      el.innerHTML = "<br>";
      autoResize();
    }
  }, [autoResize]);

  const handleInput = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = el.innerText ?? "";
    setContent(text);
    if (!text) {
      el.innerHTML = "<br>";
    }
    autoResize();
  }, [autoResize]);

  const handleSubmit = () => {
    if (!content.trim()) return;
    onSubmit(content.trim());
    setContent("");
    if (editorRef.current) {
      editorRef.current.innerText = "";
      editorRef.current.style.height = "auto";
      editorRef.current.style.paddingTop = "";
      editorRef.current.style.paddingBottom = "";
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="relative">
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        onInput={handleInput}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        className="min-h-[2.5rem] w-full resize-none overflow-hidden rounded-md border border-border bg-background px-3 pr-10 font-mono text-sm text-foreground outline-none focus:border-primary"
      />
      {!content && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted select-none">
          Write a comment... (Ctrl+Enter to submit)
        </span>
      )}
      <div className="absolute right-2 top-1/2 -translate-y-1/2">
        <Button
          variant="primary"
          size="sm"
          isIconOnly
          isPending={submitting}
          onPress={handleSubmit}
          isDisabled={!content.trim()}
        >
          <PaperAirplaneIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  );
}
