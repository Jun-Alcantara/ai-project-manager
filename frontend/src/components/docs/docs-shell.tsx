"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Chip, Separator } from "@heroui/react";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  ArrowDownTrayIcon,
  ArrowsRightLeftIcon,
  CommandLineIcon,
  QuestionMarkCircleIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";

const navItems = [
  { id: "overview", label: "Overview", icon: SparklesIcon },
  { id: "install", label: "Install", icon: ArrowDownTrayIcon },
  { id: "commands", label: "Commands", icon: CommandLineIcon },
  { id: "workflow", label: "Workflow", icon: ArrowsRightLeftIcon },
  { id: "faq", label: "FAQ", icon: QuestionMarkCircleIcon },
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
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-foreground">
          AI Project Manager
        </span>
        <span className="block truncate text-xs text-muted">
          Docs & plugin guide
        </span>
      </span>
    </span>
  );
}

export function DocsShell({ children }: { children: React.ReactNode }) {
  const [activeId, setActiveId] = useState<string>(navItems[0].id);

  useEffect(() => {
    // Track every section that is in the reading band and highlight the
    // top-most one, so scrolling up doesn't leave a lower section marked.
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
      { rootMargin: "-10% 0px -60% 0px" },
    );

    navItems.forEach((item) => {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex min-h-screen flex-1 bg-background">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-surface p-4 md:flex">
        <Link href="/docs" className="px-2 pb-4">
          <Wordmark />
        </Link>
        <Separator />
        <nav className="mt-4 flex flex-1 flex-col gap-1">
          {navItems.map((item) => {
            const isActive = item.id === activeId;
            return (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={isActive ? "true" : undefined}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  isActive
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                <item.icon aria-hidden="true" className="size-4" />
                {item.label}
              </a>
            );
          })}
        </nav>
        <Separator />
        <div className="flex flex-col gap-3 pt-4">
          <Link href="/login" className="block">
            <Button variant="outline" size="sm" fullWidth>
              Sign in to the app
            </Button>
          </Link>
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-muted">Theme</span>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto scroll-smooth">
        <div className="mx-auto w-full max-w-4xl p-6 md:p-10">
          {/* Mobile header & nav */}
          <div className="mb-5 flex items-center justify-between gap-3 md:hidden">
            <Link href="/docs">
              <Wordmark />
            </Link>
            <ThemeToggle />
          </div>
          <div className="mb-8 flex flex-wrap gap-2 md:hidden">
            {navItems.map((item) => (
              <a key={item.id} href={`#${item.id}`}>
                <Chip
                  color={item.id === activeId ? "accent" : "default"}
                  className="cursor-pointer"
                >
                  {item.label}
                </Chip>
              </a>
            ))}
          </div>

          {children}
        </div>
      </main>
    </div>
  );
}
