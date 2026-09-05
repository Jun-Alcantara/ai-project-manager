import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { fetchTaskPreview } from "@/lib/task-preview";

/**
 * Where a short link lands. Resolves the code on the server and redirects.
 *
 * Outside the `(dashboard)` group on purpose: this page has no session and no
 * chrome, it is a signpost. The page it forwards to does the authenticating,
 * so a stranger following a shared link arrives at `/login?next=…` and ends up
 * on the ticket once they sign in.
 *
 * Server-side rather than a client redirect so the hop costs no render and no
 * flash of an empty page.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

/** How long to wait on the API before giving up and showing the 404. */
const RESOLVE_TIMEOUT_MS = 5000;

interface ResolvedLink {
  url: string;
  taskId: string;
}

/**
 * Returns null for every failure — unknown code, API down, timeout. The two
 * callers below both treat that as "nothing to show here".
 *
 * `generateMetadata` and the page body each call this, so it runs twice per
 * request. Deliberate: caching it would mean caching a destination that is
 * meant to track the task's current board, and the second call is a local
 * round trip on a page whose whole job is to leave.
 */
async function resolveCode(code: string): Promise<ResolvedLink | null> {
  try {
    const res = await fetch(`${API_BASE}/api/s/${encodeURIComponent(code)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as ResolvedLink;
  } catch {
    return null;
  }
}

/**
 * og: tags for the ticket the code stands for.
 *
 * Slack and Facebook follow the redirect below and would read the board page's
 * own tags, so this is for the crawlers that do not — without it they unfurl
 * the site's generic card, which says nothing about the ticket that was
 * actually shared.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const link = await resolveCode(code);
  if (!link) return {};

  const preview = await fetchTaskPreview(link.taskId);
  if (!preview) return {};

  const title = preview.reference
    ? `${preview.reference} · ${preview.title}`
    : preview.title;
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

export default async function ShortLinkPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const link = await resolveCode(code);

  // Better a plain "not found" than a spinner on a page whose only job is to
  // leave.
  if (!link) notFound();

  // Outside any try: redirect() signals by throwing, and catching it would
  // turn every successful redirect into a 404.
  redirect(link.url);
}
