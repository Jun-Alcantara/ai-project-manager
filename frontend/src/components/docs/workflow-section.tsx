"use client";

import { Container } from "@/components/docs/container";
import {
  ChatBubbleOvalLeftEllipsisIcon,
  ClipboardDocumentCheckIcon,
  DocumentArrowUpIcon,
  FlagIcon,
  HandRaisedIcon,
  PaperAirplaneIcon,
} from "@heroicons/react/24/outline";

const scenarios = [
  {
    icon: FlagIcon,
    title: "Spec first, always",
    body: "For anything non-trivial, start with /specify. The agent researches the codebase and files a real ticket — a stakeholder-readable description and implementer-facing technical notes. Review it on the board before any code exists.",
  },
  {
    icon: ChatBubbleOvalLeftEllipsisIcon,
    title: "Settle the questions before building",
    body: "/implement refuses to build while a card has unanswered open questions. Answer them once, on the card — the decision is recorded exactly where every future agent will look for it.",
  },
  {
    icon: PaperAirplaneIcon,
    title: "Let the branch be the trail",
    body: "The branch is cut from the remote main line and written back to the card before the first line of code. Anyone — or anyone's agent — can see where the work lives without asking you.",
  },
  {
    icon: ClipboardDocumentCheckIcon,
    title: "Ship end to end when it's small",
    body: "When you already know what you want and the change is contained, /ship does both halves in one run: files the ticket, settles the questions in chat, builds, and pushes.",
  },
  {
    icon: DocumentArrowUpIcon,
    title: "Document what you didn't start at the board",
    body: "Fixed something and never filed a ticket? /document reads the branch, asks what the change was for, and writes it up straight into Done — with the same closing comment a forward run would have left.",
  },
  {
    icon: HandRaisedIcon,
    title: "Hand off with a reference",
    body: "This is the whole point. Send a teammate APRAS-041. Their agent reads the same card, the same comments, the same branch — and continues. The context followed the ticket, not you.",
  },
];

const practices = [
  {
    title: "Keep the three parts of a ticket clean",
    description:
      "A stakeholder-readable description, implementer-facing technical notes, and acceptance criteria as a checklist anyone can sign off. Nothing technical leaks upward; nothing requirement-shaped gets restated downward.",
  },
  {
    title: "Keep every path relative to the project root",
    description:
      "Whoever builds the ticket has the repo checked out somewhere else. An absolute path from your machine is wrong for all of them.",
  },
  {
    title: "Put the reference in the branch and the commit",
    description:
      "The reference never changes and is never reused, which is what makes it safe to bake in. APRAS-041 in a branch name and a commit message links the code back to the card forever.",
  },
  {
    title: "Record decisions in comments, not the description",
    description:
      "The description is the requirement. Decisions made along the way belong in comments, so the next person to open the card gets the whole story rather than a rewritten one.",
  },
];

export function WorkflowSection() {
  return (
    <section
      id="workflow"
      className="scroll-mt-20 border-y border-border bg-surface py-16 md:py-20"
    >
      <Container className="flex flex-col gap-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">
            A workflow worth copying
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Start at the board and let the context flow from there. The commands
            are built to work together, so these habits compound instead of
            competing.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {scenarios.map((scenario) => (
            <div
              key={scenario.title}
              className="rounded-xl border border-border bg-surface p-5"
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex shrink-0 rounded-lg bg-surface-secondary p-2">
                  <scenario.icon
                    aria-hidden="true"
                    className="size-5 text-accent"
                  />
                </span>
                <p className="text-[15px] font-medium leading-snug text-foreground">
                  {scenario.title}
                </p>
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-muted">
                {scenario.body}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-2">
          <h3 className="text-lg font-semibold tracking-tight text-foreground">
            Habits that make hand-offs painless
          </h3>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">
            Most of these are enforced by the commands themselves — follow the
            loop and they happen whether you think about them or not.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {practices.map((practice) => (
              <div
                key={practice.title}
                className="rounded-xl border border-border bg-surface p-4"
              >
                <p className="text-sm font-medium text-foreground">
                  {practice.title}
                </p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                  {practice.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </Container>
    </section>
  );
}
