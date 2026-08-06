"use client";

import { Button } from "@heroui/react";
import {
  ArrowRightIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  CodeBracketIcon,
  DocumentTextIcon,
  FingerPrintIcon,
  UserGroupIcon,
  ViewColumnsIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { TerminalBlock, type TerminalLine } from "@/components/docs/code-block";
import { Container } from "@/components/docs/container";
import {
  AgentsCollaboratingIllustration,
  CoworkingIllustration,
} from "@/components/docs/illustrations";

const scrollTo = (id: string) => {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
};

const heroTranscript: TerminalLine[] = [
  { kind: "input", text: "/thedevelofurr:specify rate-limit the public API" },
  { kind: "muted", text: "  reading src/ … 14 files, 3 middleware chains" },
  { kind: "output", text: "  Filed APRAS-041 in To Do" },
  { kind: "output", text: "  4 user stories · 9 acceptance criteria" },
  { kind: "output", text: "  2 open questions at the bottom of the card" },
  { kind: "blank" },
  { kind: "input", text: "/thedevelofurr:implement APRAS-041" },
  { kind: "output", text: "  Open questions answered on the card" },
  { kind: "output", text: "  Branch feature/apras-041-rate-limit-public-api" },
  { kind: "muted", text: "  cut from origin/main, written back to the card" },
  { kind: "output", text: "  6 commits, acceptance criteria checked" },
  { kind: "success", text: "  Pushed. Commented on APRAS-041." },
];

const features = [
  {
    icon: DocumentTextIcon,
    title: "Tickets your agent researched first",
    description:
      "/specify reads your codebase before it writes a word. What lands on the board is a real ticket — user stories and acceptance criteria for the people who asked, technical notes for whoever builds it.",
  },
  {
    icon: CodeBracketIcon,
    title: "Every card carries its branch",
    description:
      "Work always starts on a fresh branch cut from the remote main line, and the branch name is written back to the card before the first line of code. The board never loses track of where the work lives.",
  },
  {
    icon: UserGroupIcon,
    title: "Hand off with a reference",
    description:
      "Send a teammate APRAS-041. Their agent opens the same card, the same technical notes, the same decisions in the comments — and carries on. No hand-over document to write.",
  },
  {
    icon: ChatBubbleLeftRightIcon,
    title: "Decisions get recorded, not remembered",
    description:
      "/implement refuses to build while a card still has unanswered open questions. Answer them once, on the card, and the answer is waiting for every agent that opens it after you.",
  },
  {
    icon: ViewColumnsIcon,
    title: "A board you can read without a terminal",
    description:
      "The web app is a real kanban board. Drag cards between columns, open one to read the spec and its technical notes, and @mention the AI right inside the task.",
  },
  {
    icon: FingerPrintIcon,
    title: "You can tell which agent said what",
    description:
      "Comments written over MCP are attributed to the token that wrote them, so an agent's note on a card is never mistaken for a teammate's.",
  },
];

const loop = [
  {
    command: "/specify",
    title: "Describe it in plain words",
    description:
      "The agent researches the codebase and files a ticket with a permanent reference — APRAS-041 — before any code exists.",
  },
  {
    command: "/implement",
    title: "Point at the reference",
    description:
      "It settles the open questions, cuts the branch, builds against the acceptance criteria, pushes, and comments on the card.",
  },
  {
    command: "the card",
    title: "Hand it to anyone",
    description:
      "The context lives on the ticket, not in your scrollback. Any agent can pick it up from the reference and keep going.",
  },
];

const without = [
  "The spec lives in your scrollback and dies with the terminal",
  "Handing work over means writing a hand-over document first",
  "Branches and tickets drift apart until nobody can match them up",
  "Decisions made mid-build are never written down anywhere",
];

const withApm = [
  "The spec is a card on a shared board, with acceptance criteria",
  "Handing over is one reference: APRAS-041",
  "The branch is recorded on the card before the first commit",
  "Open questions have to be answered on the card before the build starts",
];

export function OverviewSection() {
  return (
    <section id="overview" className="scroll-mt-20">
      {/* Hero */}
      <div className="relative overflow-hidden border-b border-border">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-grid mask-fade-radial text-border"
        />
        <Container className="relative grid grid-cols-1 items-center gap-10 py-16 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:py-24">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent">
              Claude Code plugin
            </p>
            <h1 className="mt-4 text-balance bg-gradient-to-br from-foreground via-foreground to-muted bg-clip-text text-4xl font-semibold leading-[1.08] tracking-tight text-transparent md:text-5xl lg:text-[3.4rem]">
              The kanban board your coding agent actually works from.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-muted md:text-lg">
              AI Project Manager puts Claude Code on the same board as your
              team. Ask for a feature and your agent researches the repo, files
              a real ticket, cuts the branch, builds it against the acceptance
              criteria, and reports back on the card — so the work is visible to
              everyone, not buried in one person&apos;s terminal.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button
                variant="primary"
                onPress={() => scrollTo("install")}
                className="gap-1.5"
              >
                Install the plugin
                <ArrowRightIcon aria-hidden="true" className="size-4" />
              </Button>
              <Button variant="outline" onPress={() => scrollTo("commands")}>
                Browse the commands
              </Button>
            </div>
            <p className="mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
              <span>Works in any repo</span>
              <span aria-hidden="true">·</span>
              <span>No token to copy or paste</span>
              <span aria-hidden="true">·</span>
              <span>Node core only — nothing to npm install</span>
            </p>
          </div>

          <TerminalBlock title="claude" lines={heroTranscript} />
        </Container>
      </div>

      {/* The room this is for */}
      <div className="overflow-hidden border-b border-border bg-surface">
        <Container className="pt-14 text-center">
          <h2 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
            Built for a room where everyone ships
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-muted md:text-base">
            Four people, four agents, one board on the wall. Everything your
            agent decides in the terminal lands somewhere the rest of the room
            can read it.
          </p>
        </Container>
        <CoworkingIllustration className="mt-10 block w-full" />
      </div>

      {/* The loop */}
      <Container className="py-16 md:py-20">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
          One loop, from a sentence to a pushed branch
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Two commands do the work, and the ticket is what connects them. The
          reference is created once, and it never changes and is never reused.
        </p>
        <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
          {loop.map((stage, index) => (
            <div
              key={stage.title}
              className="relative rounded-xl border border-border bg-surface p-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-success text-[11px] font-semibold text-accent-foreground">
                  {index + 1}
                </span>
                <code className="font-mono text-[13px] font-medium text-accent">
                  {stage.command}
                </code>
              </div>
              <p className="mt-4 text-[15px] font-medium text-foreground">
                {stage.title}
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                {stage.description}
              </p>
              {index < loop.length - 1 && (
                <ArrowRightIcon
                  aria-hidden="true"
                  className="absolute -right-3.5 top-1/2 hidden size-5 -translate-y-1/2 text-border md:block"
                />
              )}
            </div>
          ))}
        </div>
        <p className="mt-5 text-[13px] leading-relaxed text-muted">
          <code className="font-mono text-[13px] text-foreground">/ship</code>{" "}
          runs both halves in one sitting, and{" "}
          <code className="font-mono text-[13px] text-foreground">
            /document
          </code>{" "}
          runs the loop backwards for work you finished before you filed
          anything.
        </p>
      </Container>

      {/* Agents collaborating */}
      <div className="border-y border-border bg-surface py-16 md:py-20">
        <Container>
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
              Several agents, one ticket
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted md:text-base">
              Nobody re-explains the work. Each machine opens the same card and
              reads the same spec, the same decisions, and the same branch —
              then writes back to it.
            </p>
          </div>
          <div className="relative mt-10 overflow-hidden rounded-2xl border border-border bg-background p-4 sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-dots text-border"
            />
            <AgentsCollaboratingIllustration className="relative block w-full" />
          </div>
        </Container>
      </div>

      {/* Feature grid */}
      <Container className="py-16 md:py-20">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
          What you get
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Project management your agent participates in, rather than one you
          keep up to date on its behalf.
        </p>
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature) => (
            <div
              key={feature.title}
              className="gradient-border-hover rounded-xl border border-border bg-surface p-6"
            >
              <span className="inline-flex rounded-lg bg-surface-secondary p-2">
                <feature.icon
                  aria-hidden="true"
                  className="size-5 text-accent"
                />
              </span>
              <p className="mt-4 text-[15px] font-medium leading-snug text-foreground">
                {feature.title}
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                {feature.description}
              </p>
            </div>
          ))}
        </div>
      </Container>

      {/* Comparison */}
      <Container className="pb-16 md:pb-20">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
          The difference it makes
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">
          Agents are good at building. What they lose is everything that
          happened around the build.
        </p>
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface p-6">
            <p className="text-[15px] font-medium text-foreground">
              An agent working alone
            </p>
            <ul className="mt-4 flex flex-col gap-3">
              {without.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-[13px] leading-relaxed text-muted"
                >
                  <XMarkIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-danger"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-accent bg-surface p-6 shadow-lg shadow-accent/5">
            <p className="text-[15px] font-medium text-foreground">
              An agent on the board
            </p>
            <ul className="mt-4 flex flex-col gap-3">
              {withApm.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-[13px] leading-relaxed text-foreground"
                >
                  <CheckIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-success"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Container>
    </section>
  );
}
