"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Chip, Separator } from "@heroui/react";
import { ThemeToggle } from "@/components/theme-toggle";
import { sections, dotColor } from "@/components/component-showcase/sections-data";

function useActiveSection() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (last === "component-showcase") return null;
  return sections.find((s) => s.id === last)?.id ?? null;
}

export default function ComponentShowcaseLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const activeId = useActiveSection();

  return (
    <div className="flex min-h-screen flex-1 bg-background">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-surface p-4 md:flex">
        <Link href="/component-showcase" className="flex items-center gap-2 px-2 pb-4">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-accent to-success" />
          <div>
            <p className="text-sm font-semibold text-foreground">Component Showcase</p>
            <p className="text-xs text-muted">HeroUI v3</p>
          </div>
        </Link>
        <Separator />
        <nav className="mt-4 flex flex-1 flex-col gap-1">
          {sections.map((section) => {
            const isActive = section.id === activeId;
            return (
              <Link
                key={section.id}
                href={`/component-showcase/${section.id}`}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  isActive
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${dotColor[section.accent]} ${
                    isActive ? "opacity-100" : "opacity-60"
                  }`}
                />
                {section.label}
              </Link>
            );
          })}
        </nav>
        <Separator />
        <div className="flex items-center justify-between px-2 pt-4">
          <span className="text-xs text-muted">Theme</span>
          <ThemeToggle />
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl p-6 md:p-10">
          {/* Mobile header & nav */}
          <div className="mb-6 flex items-center justify-between md:hidden">
            <Link href="/component-showcase">
              <p className="text-sm font-semibold">Component Showcase</p>
            </Link>
            <ThemeToggle />
          </div>
          <div className="mb-6 flex flex-wrap gap-2 md:hidden">
            {sections.map((section) => (
              <Link key={section.id} href={`/component-showcase/${section.id}`}>
                <Chip
                  color={section.id === activeId ? "accent" : "default"}
                  className="cursor-pointer"
                >
                  {section.label}
                </Chip>
              </Link>
            ))}
          </div>

          {children}
        </div>
      </main>
    </div>
  );
}
