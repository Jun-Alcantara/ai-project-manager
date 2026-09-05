import type { Metadata } from "next";
import { DocsShell } from "@/components/docs/docs-shell";

const DOCS_TITLE =
  "AI Project Manager — the kanban board your coding agent works from";
const DOCS_DESCRIPTION =
  "Connect Claude Code to a shared kanban board. Your agent researches the feature, files a real ticket, cuts the branch, builds against the acceptance criteria, and reports back on the card.";

export const metadata: Metadata = {
  // Absolute so the root layout's "%s · AI Joe" template does not append the
  // product name to a title that already carries it.
  title: { absolute: DOCS_TITLE },
  description: DOCS_DESCRIPTION,
  // Restated rather than inherited: a child that leaves openGraph alone keeps
  // the root's block verbatim, which would share this page as the bare app.
  openGraph: {
    type: "website",
    siteName: "AI Joe",
    title: DOCS_TITLE,
    description: DOCS_DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: DOCS_TITLE,
    description: DOCS_DESCRIPTION,
  },
};

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DocsShell>{children}</DocsShell>;
}
