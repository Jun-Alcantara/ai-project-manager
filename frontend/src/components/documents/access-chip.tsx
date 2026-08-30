"use client";

import { Chip } from "@heroui/react";
import type { DocumentAccessLevel } from "@/lib/api";

/**
 * How much the current user can do with a document or folder. 'owner' is the
 * creator (full access), 'edit' and 'view' come from being shared in.
 */
export function AccessChip({ level }: { level: DocumentAccessLevel }) {
  if (level === "owner") {
    return (
      <Chip size="sm" color="accent" variant="soft">
        Owner
      </Chip>
    );
  }
  if (level === "edit") {
    return (
      <Chip size="sm" color="success" variant="soft">
        Can edit
      </Chip>
    );
  }
  return (
    <Chip size="sm" variant="soft">
      Can view
    </Chip>
  );
}
