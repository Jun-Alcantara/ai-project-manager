"use client";

import { useRef, useCallback, useEffect } from "react";
import { Button } from "@heroui/react";
import { PaperAirplaneIcon } from "@heroicons/react/24/outline";

export function KanbanCommentInput({
  onSubmit,
  submitting,
}: {
  onSubmit: (content: string) => void;
  submitting: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, []);

  useEffect(() => {
    autoResize();
  }, [autoResize]);

  const handleChange = useCallback(() => {
    autoResize();
  }, [autoResize]);

  const handleSubmit = () => {
    const el = textareaRef.current;
    if (!el) return;
    const value = el.value.trim();
    if (!value) return;
    onSubmit(value);
    el.value = "";
    autoResize();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="relative flex items-end rounded-md border border-border bg-background focus-within:border-primary">
      <textarea
        ref={textareaRef}
        rows={1}
        placeholder="Write a comment..."
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        className="min-h-[2.25rem] max-h-32 w-full resize-none bg-transparent py-2 pl-3 pr-10 text-sm text-foreground outline-none placeholder:text-muted"
      />
      <div className="absolute bottom-1 right-1">
        <Button
          variant="ghost"
          size="sm"
          isIconOnly
          isPending={submitting}
          onPress={handleSubmit}
          className="!size-7 !min-w-0 text-primary"
        >
          <PaperAirplaneIcon aria-hidden="true" className="size-3" />
        </Button>
      </div>
    </div>
  );
}
