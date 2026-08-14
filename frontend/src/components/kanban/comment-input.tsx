"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { PaperAirplaneIcon, SparklesIcon } from "@heroicons/react/24/outline";

/**
 * Who can be mentioned. One entry today — the mention is what wakes the AI up,
 * and nothing else in the thread listens for one.
 */
const MENTION_TARGETS = [
  {
    handle: "ai",
    label: "AI",
    hint: "Answers from the codebase",
  },
];

/**
 * An `@` that starts a mention, plus whatever has been typed after it. Anchored
 * to the caret, and refuses to fire mid-word so an email address is left alone.
 */
const MENTION_QUERY = /(?:^|[^\w@/])@(\w*)$/;

export function KanbanCommentInput({
  onSubmit,
  submitting,
}: {
  onSubmit: (content: string) => void;
  submitting: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  // The `@…` fragment under the caret, or null when the menu should be closed.
  const [query, setQuery] = useState<string | null>(null);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, []);

  useEffect(() => {
    autoResize();
  }, [autoResize, value]);

  const matches =
    query === null
      ? []
      : MENTION_TARGETS.filter((target) =>
          target.handle.startsWith(query.toLowerCase()),
        );
  const isMenuOpen = matches.length > 0;

  const syncQuery = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    // Only the text before the caret can be a mention in progress.
    const found = MENTION_QUERY.exec(el.value.slice(0, el.selectionStart));
    setQuery(found ? found[1] : null);
  }, []);

  const insertMention = useCallback(
    (handle: string) => {
      const el = textareaRef.current;
      if (!el) return;
      const caret = el.selectionStart;
      const before = el.value.slice(0, caret);
      const found = MENTION_QUERY.exec(before);
      if (!found) return;

      // Replace just the `@partial` the caret sits on, leaving the rest alone.
      const start = before.length - found[1].length - 1;
      const next = `${before.slice(0, start)}@${handle} ${el.value.slice(caret)}`;
      setValue(next);
      setQuery(null);

      // The caret has to land after the inserted handle, which only exists
      // once React has written the new value out.
      const position = start + handle.length + 2;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(position, position);
      });
    },
    [],
  );

  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    setValue("");
    setQuery(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isMenuOpen) {
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(matches[0].handle);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="relative">
      {isMenuOpen && (
        // Above the box rather than below it: the composer sits at the bottom
        // of the modal, and a menu below would open off-screen.
        <div className="absolute bottom-full left-0 z-20 mb-1 w-64 overflow-hidden rounded-md border border-border bg-surface shadow-lg">
          {matches.map((target) => (
            <button
              key={target.handle}
              type="button"
              // onMouseDown, not onClick: a click would blur the textarea
              // first and take the caret position with it.
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(target.handle);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-foreground/[0.06]"
            >
              <SparklesIcon aria-hidden="true" className="size-4 text-accent" />
              <span className="min-w-0">
                <span className="block text-xs font-medium text-foreground">
                  @{target.handle}
                </span>
                <span className="block text-[11px] text-muted">
                  {target.hint}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="relative flex items-end rounded-md border border-border bg-background focus-within:border-primary">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          placeholder="Write a comment… type @ai to ask the AI"
          onChange={(e) => {
            setValue(e.target.value);
            syncQuery();
          }}
          onKeyUp={syncQuery}
          onClick={syncQuery}
          onBlur={() => setQuery(null)}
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
    </div>
  );
}
