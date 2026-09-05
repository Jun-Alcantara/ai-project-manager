/**
 * Server-side reader for a task's link-preview data.
 *
 * Separate from `lib/api.ts` on purpose: everything in there authenticates
 * from `localStorage`, which does not exist on the server. This runs inside
 * `generateMetadata`, where there is no session to speak of — the endpoint it
 * calls is unauthenticated for exactly that reason
 * (`backend/src/kanban/task-preview.controller.ts`).
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

/**
 * How long metadata generation will wait on the API. `generateMetadata` blocks
 * the page's own response, so a wedged or cold-starting backend must cost the
 * reader a plain title, not a hung tab.
 */
const PREVIEW_TIMEOUT_MS = 2500;

/** Mirrors `TaskPreview` in `backend/src/kanban/kanban.service.ts`. */
export interface TaskPreview {
  reference: string | null;
  title: string;
  /** Plain-text lead-in from the description. Empty when there is none. */
  excerpt: string;
  boardName: string | null;
  projectName: string | null;
}

/**
 * Returns null for every failure — no task, bad id, API down, timeout. The
 * caller's fallback is the app's default metadata, which is a perfectly good
 * answer; throwing here would turn a missing link preview into a broken page.
 */
export async function fetchTaskPreview(
  taskId: string,
): Promise<TaskPreview | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/kanban/tasks/${encodeURIComponent(taskId)}/preview`,
      {
        // The card should say what the ticket says now, not what it said the
        // first time someone shared it.
        cache: "no-store",
        signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as TaskPreview;
  } catch {
    return null;
  }
}
