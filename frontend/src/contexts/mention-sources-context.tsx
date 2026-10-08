"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ProjectMember, ProjectTaskOption } from "@/lib/api";

/**
 * What the `@` and `#` menus offer, for every editor on the page at once.
 *
 * A context rather than props because of where the editors are: a comment
 * composer sits four components below the board — list, row, thread — and each
 * of those would otherwise carry two props it has no use for. The lists
 * themselves are per-page, not per-editor, so there is nothing an individual
 * editor would want to say about them anyway.
 *
 * No provider means no menus. That is the honest default for a surface with no
 * project behind it, and it is what a read-only preview gets.
 */
export interface MentionSources {
  projectId: string;
  /** Offered by `@`. */
  members: ProjectMember[];
  /** Offered by `#`: every ticket in the project, across every board. */
  tasks: ProjectTaskOption[];
  /** Left off the `@` menu — mentioning yourself files a notice nobody sends. */
  currentUserId?: string;
}

const MentionSourcesContext = createContext<MentionSources | null>(null);

export function MentionSourcesProvider({
  value,
  children,
}: {
  value: MentionSources;
  children: ReactNode;
}) {
  return (
    <MentionSourcesContext.Provider value={value}>
      {children}
    </MentionSourcesContext.Provider>
  );
}

/** The page's mention lists, or null when there is no project behind it. */
export function useMentionSources(): MentionSources | null {
  return useContext(MentionSourcesContext);
}
