"use client";

import { Card, Chip } from "@heroui/react";
import { Container } from "@/components/docs/container";
import {
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  ClipboardDocumentIcon,
  CpuChipIcon,
  PencilSquareIcon,
  PlayCircleIcon,
  QueueListIcon,
  RocketLaunchIcon,
  SparklesIcon,
  ViewColumnsIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";

const groups = [
  {
    title: "The build loop",
    caption: "Everything that turns a request into a pushed branch.",
    commands: [
      {
        cmd: "/specify",
        icon: SparklesIcon,
        hint: "plain words in, ticket out",
        description:
          "Research a feature against your codebase and file it as a spec ticket — a stakeholder-readable description with acceptance criteria, plus implementer-facing technical notes. Specifies only: no plan, no code.",
      },
      {
        cmd: "/implement",
        icon: WrenchScrewdriverIcon,
        hint: "ticket in, branch out",
        description:
          "Pick up a ticket by reference, refuse to start while open questions are unanswered, cut a branch from the remote main line, build against the acceptance criteria, push, and comment on the card.",
      },
      {
        cmd: "/ship",
        icon: RocketLaunchIcon,
        hint: "both, in one sitting",
        description:
          "Composes the two above without stopping in between. The ticket is still filed before any code exists; open questions get settled in the chat and written back to the card, then it builds.",
      },
      {
        cmd: "/document",
        icon: ArrowUturnLeftIcon,
        hint: "the loop, backwards",
        description:
          "For work you finished before you filed anything. Reads the branch, asks what the change was for — the one thing a diff can't tell it — files the ticket straight into Done, and closes it out. Refuses to run on an already-merged branch.",
      },
    ],
  },
  {
    title: "The board",
    caption: "Day-to-day kanban, without leaving the terminal.",
    commands: [
      {
        cmd: "/board",
        icon: ViewColumnsIcon,
        hint: "columns and cards",
        description:
          "List the project's boards, render one as columns and tasks, or create a new one.",
      },
      {
        cmd: "/task",
        icon: PencilSquareIcon,
        hint: "the workhorse",
        description:
          "Create, update, or move a task, and add comments to it.",
      },
    ],
  },
  {
    title: "Setup and maintenance",
    caption: "Run once, then rarely.",
    commands: [
      {
        cmd: "/setup",
        icon: PlayCircleIcon,
        hint: "first run",
        description:
          "Approve this machine in the browser, then link the directory to a project picked by name. Also the command to re-run after moving or renaming the directory.",
      },
      {
        cmd: "/update",
        icon: ArrowPathIcon,
        hint: "stay current",
        description:
          "Pull the latest plugin version from its marketplace.",
      },
      {
        cmd: "/reset",
        icon: ClipboardDocumentIcon,
        hint: "start over",
        description:
          "Reset the connection to the backend, or unlink this directory entirely.",
      },
    ],
  },
];

export function CommandsSection() {
  return (
    <section id="commands" className="scroll-mt-20 py-16 md:py-20">
      <Container className="flex flex-col gap-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">
            Commands
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            A full planning-and-shipping loop from one terminal: research a
            feature, file the ticket, build it on a branch, push it, and hand it
            off. Every command is namespaced —{" "}
            <code className="font-mono text-[13px] text-foreground">
              /thedevelofurr:specify
            </code>{" "}
            in full, shortened here for readability.
          </p>
        </header>

        {groups.map((group) => (
          <div key={group.title}>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-base font-semibold text-foreground">
                {group.title}
              </h3>
              <p className="text-[13px] text-muted">{group.caption}</p>
            </div>
            <div className="overflow-hidden rounded-xl border border-border bg-surface">
              {group.commands.map((command, index) => (
                <div
                  key={command.cmd}
                  className={`flex flex-col gap-2 p-4 sm:flex-row sm:gap-5 ${
                    index > 0 ? "border-t border-border" : ""
                  }`}
                >
                  <div className="flex shrink-0 flex-col gap-1 sm:w-40">
                    <span className="flex items-center gap-2">
                      <command.icon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-accent"
                      />
                      <code className="font-mono text-[13px] font-medium text-foreground">
                        {command.cmd}
                      </code>
                    </span>
                    <span className="text-[11px] text-muted sm:pl-6">
                      {command.hint}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed text-muted">
                    {command.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* Skills and tools */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card className="p-5">
            <Card.Header>
              <Card.Title className="text-base">Skills</Card.Title>
              <Card.Description>
                Load on their own, no command needed.
              </Card.Description>
            </Card.Header>
            <Card.Content className="pt-2">
              <ul className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-muted">
                <li className="flex items-start gap-2.5">
                  <CpuChipIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-accent"
                  />
                  <span>
                    <code className="font-mono text-[13px] text-foreground">
                      guide
                    </code>{" "}
                    — task and context management, setup, and troubleshooting.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <QueueListIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-accent"
                  />
                  <span>
                    <code className="font-mono text-[13px] text-foreground">
                      kanban
                    </code>{" "}
                    — board and task workflow reference.
                  </span>
                </li>
              </ul>
            </Card.Content>
          </Card>
          <Card className="p-5">
            <Card.Header>
              <Card.Title className="text-base">MCP tools</Card.Title>
              <Card.Description>
                What Claude can call directly.
              </Card.Description>
            </Card.Header>
            <Card.Content className="flex flex-col gap-3 pt-2">
              <p className="text-[13px] leading-relaxed text-muted">
                <code className="font-mono text-[13px] text-foreground">
                  list_projects
                </code>
                ,{" "}
                <code className="font-mono text-[13px] text-foreground">
                  link_project
                </code>{" "}
                and{" "}
                <code className="font-mono text-[13px] text-foreground">
                  current_project
                </code>{" "}
                are always available.{" "}
                <code className="font-mono text-[13px] text-foreground">
                  get_project_info
                </code>{" "}
                and{" "}
                <code className="font-mono text-[13px] text-foreground">
                  kanban_manage
                </code>{" "}
                appear once the directory is linked.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "get_task",
                  "create_task",
                  "move_task",
                  "create_comment",
                  "create_board",
                  "and more",
                ].map((tool) => (
                  <Chip key={tool} color="accent" size="sm">
                    {tool}
                  </Chip>
                ))}
              </div>
            </Card.Content>
          </Card>
        </div>

        <p className="text-[13px] leading-relaxed text-muted">
          One detail worth knowing:{" "}
          <code className="font-mono text-[13px] text-foreground">
            kanban_manage
          </code>{" "}
          is a single multiplexed tool — the operation is chosen by its{" "}
          <code className="font-mono text-[13px] text-foreground">action</code>{" "}
          argument, covering boards, columns, tasks, and comments. Tasks carry a
          human-readable reference like{" "}
          <code className="font-mono text-[13px] text-foreground">APRAS-041</code>{" "}
          that you can quote straight back at the agent, and the kanban tools
          resolve it across every board in the project.
        </p>
      </Container>
    </section>
  );
}
