"use client";

import { sections, dotColor } from "@/components/component-showcase/sections-data";
import { ButtonsSection } from "@/components/component-showcase/buttons-section";
import { InputsSection } from "@/components/component-showcase/inputs-section";
import { DateTimeSection } from "@/components/component-showcase/date-time-section";
import { SelectionSection } from "@/components/component-showcase/selection-section";
import { DataDisplaySection } from "@/components/component-showcase/data-display-section";
import { FeedbackSection } from "@/components/component-showcase/feedback-section";
import { NavigationSection } from "@/components/component-showcase/navigation-section";
import { KanbanSection } from "@/components/component-showcase/kanban-section";

const sectionComponents: Record<string, () => React.ReactNode> = {
  buttons: ButtonsSection,
  inputs: InputsSection,
  "date-time": DateTimeSection,
  selection: SelectionSection,
  "data-display": DataDisplaySection,
  feedback: FeedbackSection,
  navigation: NavigationSection,
  kanban: KanbanSection,
};

export default function ComponentShowcaseHubPage() {
  return (
    <div className="flex flex-col gap-16">
      <header className="mb-2">
        <h1 className="bg-gradient-to-r from-foreground to-muted bg-clip-text text-3xl font-semibold text-transparent">
          Component Showcase
        </h1>
        <p className="mt-2 text-sm text-muted">
          A reference of every HeroUI v3 component used across the app.
        </p>
      </header>

      {sections.map((section) => {
        const Component = sectionComponents[section.id];
        return (
          <section key={section.id} id={section.id}>
            <div className="mb-6 flex items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${dotColor[section.accent]}`} />
              <span className="text-xs font-medium uppercase tracking-wide text-muted">
                {section.label}
              </span>
            </div>
            <h2 className="mb-1 text-2xl font-semibold text-foreground">{section.label}</h2>
            <p className="mb-6 text-sm text-muted">{section.description}</p>
            {Component && <Component />}
          </section>
        );
      })}
    </div>
  );
}
