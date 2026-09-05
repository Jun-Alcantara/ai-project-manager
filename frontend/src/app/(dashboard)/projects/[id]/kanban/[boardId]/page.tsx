import type { Metadata } from "next";
import { fetchTaskPreview } from "@/lib/task-preview";
import KanbanBoardClient from "./board-client";

/**
 * A server shell around the board, and it exists only for `generateMetadata`.
 *
 * The board itself is a client component — it has to be, the whole thing is
 * drag-and-drop and live updates — and a client component cannot export
 * metadata. Sharing a task link (`?taskId=<uuid>`) needs og: tags in the HTML
 * head, because Slack and Facebook read the page with a plain unauthenticated
 * fetch and never run our JavaScript.
 */

interface BoardPageProps {
  params: Promise<{ id: string; boardId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `?taskId=` twice over is nobody's intent, but it types as an array. */
function firstValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export async function generateMetadata({
  searchParams,
}: BoardPageProps): Promise<Metadata> {
  const taskId = firstValue((await searchParams).taskId);
  // No open task, or we could not read it: inherit the app's own metadata from
  // the root layout rather than inventing something.
  if (!taskId) return {};

  const preview = await fetchTaskPreview(taskId);
  if (!preview) return {};

  const title = preview.reference
    ? `${preview.reference} · ${preview.title}`
    : preview.title;
  // Where the card came from is the next most useful thing after the title, so
  // it stands in when the ticket has no description yet.
  const description =
    preview.excerpt ||
    [preview.projectName, preview.boardName].filter(Boolean).join(" · ") ||
    undefined;

  return {
    title,
    description,
    // Replaces the root layout's openGraph block wholesale rather than merging
    // into it, so siteName has to be repeated here.
    openGraph: {
      type: "article",
      siteName: "AI Joe",
      title,
      description,
    },
    twitter: { card: "summary", title, description },
  };
}

export default function KanbanBoardPage() {
  return <KanbanBoardClient />;
}
