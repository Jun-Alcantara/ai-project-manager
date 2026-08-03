import type { Metadata } from "next";
import { DocsShell } from "@/components/docs/docs-shell";

export const metadata: Metadata = {
  title: "AI Project Manager — the kanban board your coding agent works from",
  description:
    "Connect Claude Code to a shared kanban board. Your agent researches the feature, files a real ticket, cuts the branch, builds against the acceptance criteria, and reports back on the card.",
};

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DocsShell>{children}</DocsShell>;
}
