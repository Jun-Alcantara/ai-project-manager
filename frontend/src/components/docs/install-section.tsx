"use client";

import { Accordion, Alert, Card } from "@heroui/react";
import { CheckCircleIcon } from "@heroicons/react/24/outline";
import {
  CommandBlock,
  TerminalBlock,
  type TerminalLine,
} from "@/components/docs/code-block";
import { Container } from "@/components/docs/container";

const steps = [
  {
    title: "Add the marketplace",
    body: "Tell Claude Code where the plugin lives. Once per machine.",
    command: "/plugin marketplace add Jun-Alcantara/cloud-context",
  },
  {
    title: "Install the plugin",
    body: "Then restart Claude Code — commands, skills, and the MCP server all load at startup.",
    command: "/plugin install thedevelofurr@junalcantara",
  },
  {
    title: "Connect and link",
    body: "Setup approves the machine and binds this directory to a project. Two clicks and one word — see below for exactly what it looks like.",
    command: "/thedevelofurr:setup",
  },
];

const setupTranscript: TerminalLine[] = [
  { kind: "input", text: "/thedevelofurr:setup" },
  { kind: "output", text: "  Approve this machine to connect:" },
  { kind: "muted", text: "  https://thedevelofurr.online/connect/cli?code=6B7C-3RHZ" },
  { kind: "blank" },
  { kind: "input", text: "approved" },
  { kind: "output", text: "  Connected as you@example.com." },
  { kind: "output", text: "  This directory is ~/parlon/api." },
  { kind: "output", text: "  Link it to Parlon API (3 boards)?" },
  { kind: "blank" },
  { kind: "input", text: "yes" },
  { kind: "success", text: "  Linked. Boards: Backlog, In Progress, Shipped." },
];

const requirements = [
  "Claude Code",
  "Node.js — the MCP server uses core modules only, so there is nothing to npm install",
  "An AI Project Manager account",
];

export function InstallSection() {
  return (
    <section
      id="install"
      className="relative scroll-mt-20 overflow-hidden border-y border-border bg-surface py-16 md:py-20"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-grid-sm mask-fade-y text-border opacity-60"
      />
      <Container className="relative flex flex-col gap-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight text-foreground">
            Install in under a minute
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Three commands and one click in the browser. There is no token to
            copy and no project ID to paste, and it works in any repo you open
            with Claude Code.
          </p>
        </header>

        <Alert status="accent" style={{ backgroundColor: "var(--accent-soft)" }}>
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Nothing is copied or pasted</Alert.Title>
            <Alert.Description>
              The whole credential flow happens in your browser. The plugin writes
              the token to ~/.ai-project-manager/token (mode 600) itself and never
              prints it, so it can&apos;t end up in a chat log or a screenshot.
              Revoke it any time under Settings → MCP.
            </Alert.Description>
          </Alert.Content>
        </Alert>

        <div className="flex flex-col gap-7">
          {steps.map((step, index) => (
            <div key={step.title} className="flex gap-4">
              <div className="flex flex-col items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-success text-xs font-semibold text-accent-foreground">
                  {index + 1}
                </span>
                {index < steps.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="w-px flex-1 bg-border"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 pb-1">
                <p className="text-sm font-medium text-foreground">
                  {step.title}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  {step.body}
                </p>
                <CommandBlock command={step.command} label="claude" />
              </div>
            </div>
          ))}
        </div>

        <div>
          <p className="mb-3 text-sm font-medium text-foreground">
            What setup looks like
          </p>
          <TerminalBlock title="claude" lines={setupTranscript} />
          <p className="mt-3 text-[13px] leading-relaxed text-muted">
            The directory-to-project link is stored on the server against this
            path, so it survives restarts, reinstalls, and new machines. Moving or
            renaming the directory breaks it — run setup again.
          </p>
        </div>

        <Card className="p-5">
          <Card.Header>
            <Card.Title className="text-base">Requirements</Card.Title>
          </Card.Header>
          <Card.Content className="pt-2">
            <ul className="flex flex-col gap-2.5">
              {requirements.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-muted"
                >
                  <CheckCircleIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-success"
                  />
                  {item}
                </li>
              ))}
            </ul>
          </Card.Content>
        </Card>

        <Card className="p-5">
          <Card.Header>
            <Card.Title className="text-base">
              Different environments
            </Card.Title>
            <Card.Description>
              Same plugin — a few things change when there is no browser, or no
              hosted backend.
            </Card.Description>
          </Card.Header>
          <Card.Content className="pt-2">
            <Accordion>
              <Accordion.Item id="headless">
                <Accordion.Heading>
                  <Accordion.Trigger>
                    Headless machines — CI, containers, no browser
                  </Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel className="text-sm leading-relaxed text-muted">
                  Nowhere to click Approve? Create a token in the web app under
                  Settings → MCP and pass it to Claude Code on launch:
                  <CommandBlock
                    command="AIPM_API_TOKEN=ppt_... claude"
                    label="terminal"
                  />
                </Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item id="backend">
                <Accordion.Heading>
                  <Accordion.Trigger>
                    Pointing at your own backend
                  </Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel className="text-sm leading-relaxed text-muted">
                  Self-hosting, or developing against a local backend? Launch
                  Claude Code with the URL in effect, then ask it to run
                  diagnostics — that reports the api_url alongside where the value
                  came from.
                  <CommandBlock
                    command="AIPM_API_URL=http://localhost:3001 claude"
                    label="terminal"
                  />
                </Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item id="troubleshoot">
                <Accordion.Heading>
                  <Accordion.Trigger>When something is off</Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel className="text-sm leading-relaxed text-muted">
                  Ask Claude to run diagnostics — it reports connectivity, token
                  health, and what this directory is linked to. read_log surfaces
                  the MCP server&apos;s own log, and reset_connection recovers
                  from a stale session. All three run locally, so they keep
                  working even when the backend doesn&apos;t.
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          </Card.Content>
        </Card>
      </Container>
    </section>
  );
}
