"use client";

import { Accordion, Button } from "@heroui/react";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { Container } from "@/components/docs/container";

const scrollTo = (id: string) => {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
};

const faqs = [
  {
    id: "agents",
    question: "Which coding agents does this work with?",
    answer:
      "The plugin is built for Claude Code — its commands, skills, and MCP server all install through Claude Code's plugin system. The board itself is just a project with an API behind it, so nothing about it is Claude-specific.",
  },
  {
    id: "pr",
    question: "Does it open pull requests?",
    answer:
      "No. /implement pushes the branch and comments on the card, and stops there — opening a PR is a decision about your review process, not something the plugin makes for you. Ask for one and Claude will open it.",
  },
  {
    id: "existing-board",
    question: "Do I have to restructure my board?",
    answer:
      "No. The commands read your real columns before they write anything and never invent a board, a column, or an ID. /specify files into whatever your leftmost intake column is, whether that's Backlog, To Do, or something you named yourself.",
  },
  {
    id: "reference",
    question: "What is a reference like APRAS-041, exactly?",
    answer:
      "A short, permanent, human-readable ID for a task. It is never changed and never reused, which is what makes it safe to put in a branch name and a commit message — and short enough to say out loud when you hand work over. The kanban tools resolve it across every board in the project, so the agent only needs the reference.",
  },
  {
    id: "team",
    question: "How does this work across a team?",
    answer:
      "A project has members, and everyone's agent reads and writes the same boards. Comments written over MCP are attributed to the token that wrote them, so you can tell an agent's note from a person's. Handing work over is sending someone the reference.",
  },
  {
    id: "credentials",
    question: "Where do my credentials live?",
    answer:
      "Approving a machine writes the credential to ~/.ai-project-manager/token with 0600 permissions. The plugin writes it itself and never prints it, so it can't leak into a transcript. Revoke it any time under Settings → MCP.",
  },
  {
    id: "selfhost",
    question: "Can I point it at my own backend?",
    answer:
      "Yes — launch Claude Code with AIPM_API_URL set and the plugin talks to that instead. Ask Claude to run diagnostics and it reports which URL is in effect and where that value came from.",
  },
  {
    id: "no-ticket",
    question: "What if I already built the thing?",
    answer:
      "Run /document. It reads the branch, asks what the change was for — the one thing a diff can't tell it — files the ticket straight into Done, records the branch, and leaves the same closing comment a forward run would have. It refuses to run on a branch that's already merged.",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="scroll-mt-20 py-16 md:py-20">
      <Container className="flex flex-col gap-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">
            Questions people actually ask
          </h2>
        </header>

        <div className="rounded-xl border border-border bg-surface px-5 py-2">
          <Accordion>
            {faqs.map((faq) => (
              <Accordion.Item key={faq.id} id={faq.id}>
                <Accordion.Heading>
                  <Accordion.Trigger>{faq.question}</Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel className="text-sm leading-relaxed text-muted">
                  {faq.answer}
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        </div>

        {/* Closing CTA */}
        <div className="gradient-border-active mt-2 rounded-2xl p-px">
          <div className="rounded-[calc(1rem-1px)] bg-surface p-8">
            <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-lg">
                <p className="text-xl font-semibold tracking-tight text-foreground">
                  Put your agent on the board.
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Three commands and one click in the browser, and the next
                  feature you ask for lands as a ticket instead of a scrollback.
                </p>
              </div>
              <Button
                variant="primary"
                className="shrink-0 gap-1.5"
                onPress={() => scrollTo("install")}
              >
                Install the plugin
                <ArrowRightIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
