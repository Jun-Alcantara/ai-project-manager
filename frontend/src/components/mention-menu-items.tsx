"use client";

import { filterSuggestionItems } from "@blocknote/core/extensions";
import type { BlockNoteEditor } from "@blocknote/core";
import type { DefaultReactSuggestionItem } from "@blocknote/react";
import { HashtagIcon, SparklesIcon } from "@heroicons/react/24/outline";
import type { ProjectMember, ProjectTaskOption } from "@/lib/api";
import { mentionHref, taskMentionHref, taskMentionLabel } from "@/lib/mentions";

/**
 * What the `@` and `#` menus offer, built in one place.
 *
 * Three editors raise these menus — the comment composer, a task body and a
 * document — and the grammar they write has to be identical in all three, or a
 * mention would mean one thing in a comment and another in the document that
 * quotes it. Keeping the item builders here is what stops that drifting; see
 * `@/lib/mentions` for the grammar itself.
 */

/** Everyone in the project, plus the AI where it can be summoned. */
export function personMentionItems(
  editor: BlockNoteEditor,
  members: ProjectMember[],
  query: string,
  options: {
    /** Omitted from the list — mentioning yourself files a notice nobody sends. */
    currentUserId?: string;
    /**
     * Whether `@ai` is on the menu. True only in a comment thread, which is
     * the one place a mention actually starts a run — offering it in a
     * document would promise something nothing is listening for.
     */
    includeAi?: boolean;
  } = {},
): DefaultReactSuggestionItem[] {
  const items: DefaultReactSuggestionItem[] = [];

  if (options.includeAi) {
    items.push({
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
    });
  }

  for (const member of members) {
    if (member.userId === options.currentUserId) continue;
    const name = `${member.firstName} ${member.lastName}`.trim();
    items.push({
      title: name || member.email,
      subtext: member.email,
      aliases: [member.email],
      group: "People",
      onItemClick: () => {
        // A markdown link rather than bare text: it survives the markdown
        // round-trip and carries the user id, so the server never has to
        // match a display name back to a person.
        editor.insertInlineContent([
          {
            type: "link",
            href: mentionHref(member.userId),
            content: `@${name || member.email}`,
          },
          " ",
        ]);
      },
    });
  }

  return filterSuggestionItems(items, query);
}

/**
 * Every ticket in the project — a mention crosses boards, the same way a
 * dependency does, because the thing being pointed at does not care which
 * board it was filed on.
 */
export function taskMentionItems(
  editor: BlockNoteEditor,
  tasks: ProjectTaskOption[],
  projectId: string,
  query: string,
): DefaultReactSuggestionItem[] {
  const items: DefaultReactSuggestionItem[] = tasks.map((task) => ({
    title: task.reference ? `${task.reference} · ${task.title}` : task.title,
    subtext: [task.boardName, task.columnName].filter(Boolean).join(" · "),
    // Searchable by either half: people remember "the invoicing one" as often
    // as they remember UNITY-017.
    aliases: [task.title, task.reference ?? ""].filter(Boolean),
    group: "Tickets",
    icon: <HashtagIcon aria-hidden="true" className="size-4 text-accent" />,
    onItemClick: () => {
      editor.insertInlineContent([
        {
          type: "link",
          href: taskMentionHref(projectId, task.boardId, task.id),
          content: taskMentionLabel(task),
        },
        " ",
      ]);
    },
  }));

  return filterSuggestionItems(items, query);
}
