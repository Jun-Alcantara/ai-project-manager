"use client";

import { DataDisplaySection } from "@/components/component-showcase/data-display-section";
import { getSectionOrThrow, dotColor } from "@/components/component-showcase/sections-data";

const section = getSectionOrThrow("data-display");

export default function DataDisplayPage() {
  return (
    <div>
      <header className="mb-8">
        <div className="mb-3 flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${dotColor[section.accent]}`} />
          <span className="text-xs font-medium uppercase tracking-wide text-muted">
            {section.label}
          </span>
        </div>
        <h1 className="bg-gradient-to-r from-foreground to-muted bg-clip-text text-3xl font-semibold text-transparent">
          {section.label}
        </h1>
        <p className="mt-2 text-sm text-muted">{section.description}</p>
      </header>
      <DataDisplaySection />
    </div>
  );
}
