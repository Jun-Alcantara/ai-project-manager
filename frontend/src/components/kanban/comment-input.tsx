"use client";

import { useState } from "react";
import { Button, TextArea, TextField } from "@heroui/react";

export function KanbanCommentInput({
  onSubmit,
  submitting,
}: {
  onSubmit: (content: string) => void;
  submitting: boolean;
}) {
  const [content, setContent] = useState("");

  const handleSubmit = () => {
    if (!content.trim()) return;
    onSubmit(content.trim());
    setContent("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <TextField fullWidth name="comment" value={content} onChange={setContent}>
        <TextArea
          placeholder="Write a comment... (Ctrl+Enter to submit)"
          rows={3}
          className="border border-border font-mono text-sm"
          onKeyDown={handleKeyDown}
        />
      </TextField>
      <div className="flex justify-end">
        <Button
          variant="primary"
          size="sm"
          isPending={submitting}
          onPress={handleSubmit}
        >
          {submitting ? "Posting..." : "Comment"}
        </Button>
      </div>
    </div>
  );
}
