"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@heroui/react";
import { CommandLineIcon } from "@heroicons/react/24/outline";
import { ThemeToggle } from "@/components/theme-toggle";
import { Container } from "@/components/docs/container";

const navItems = [
  { id: "overview", label: "Overview" },
  { id: "install", label: "Install" },
  { id: "commands", label: "Commands" },
  { id: "workflow", label: "Workflow" },
  { id: "faq", label: "FAQ" },
];

function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-success">
        <CommandLineIcon
          aria-hidden="true"
          className="size-4 text-accent-foreground"
        />
      </span>
      <span className="text-sm font-semibold tracking-tight text-foreground">
        AI Project Manager
      </span>
    </span>
  );
}

export function DocsShell({ children }: { children: React.ReactNode }) {
  const [activeId, setActiveId] = useState<string>(navItems[0].id);

  useEffect(() => {
    // Track every section in the reading band and highlight the top-most one,
    // so scrolling up doesn't leave a lower section marked as current.
    const visible = new Set<string>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const topMost = navItems.find((item) => visible.has(item.id));
        if (topMost) setActiveId(topMost.id);
      },
      { rootMargin: "-15% 0px -60% 0px" },
    );

    navItems.forEach((item) => {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background">
      <header className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur-md">
        <Container className="flex h-16 items-center justify-between gap-4">
          <Link href="/docs" aria-label="AI Project Manager docs">
            <Wordmark />
          </Link>

          <nav className="hidden items-center gap-0.5 md:flex">
            {navItems.map((item) => {
              const isActive = item.id === activeId;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  aria-current={isActive ? "true" : undefined}
                  className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
                    isActive
                      ? "bg-surface-secondary font-medium text-foreground"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <Link href="/login" className="hidden sm:block">
              <Button variant="primary" size="sm">
                Sign in
              </Button>
            </Link>
          </div>
        </Container>

        {/* Mobile section nav — scrolls horizontally rather than wrapping */}
        <div className="border-t border-border md:hidden">
          <div className="flex gap-1 overflow-x-auto px-5 py-2">
            {navItems.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-sm transition-colors ${
                  item.id === activeId
                    ? "bg-surface-secondary font-medium text-foreground"
                    : "text-muted"
                }`}
              >
                {item.label}
              </a>
            ))}
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-border bg-surface">
        <Container className="flex flex-col gap-4 py-10 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Wordmark />
            <p className="mt-2.5 max-w-md text-[13px] leading-relaxed text-muted">
              A Claude Code plugin and a shared kanban board, so the work your
              agent does is visible to the people you do it with.
            </p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
            <a
              href="#install"
              className="text-muted transition-colors hover:text-foreground"
            >
              Install
            </a>
            <a
              href="#commands"
              className="text-muted transition-colors hover:text-foreground"
            >
              Commands
            </a>
            <a
              href="#faq"
              className="text-muted transition-colors hover:text-foreground"
            >
              FAQ
            </a>
            <Link
              href="/login"
              className="text-muted transition-colors hover:text-foreground"
            >
              Sign in
            </Link>
          </div>
        </Container>
      </footer>
    </div>
  );
}
