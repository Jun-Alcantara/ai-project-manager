export type Accent = "accent" | "success" | "warning" | "danger";

export type Section = {
  id: string;
  label: string;
  description: string;
  accent: Accent;
};

export const dotColor: Record<Accent, string> = {
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

export const sections: Section[] = [
  { id: "buttons", label: "Buttons", description: "Actions and triggers in every variant and size.", accent: "accent" },
  { id: "inputs", label: "Text inputs", description: "Fields for collecting free-form text.", accent: "success" },
  { id: "date-time", label: "Date & time", description: "Date fields, pickers, time and range selection.", accent: "accent" },
  { id: "selection", label: "Selection", description: "Checkboxes, radios, switches and selects.", accent: "warning" },
  { id: "data-display", label: "Data display", description: "Avatars, badges and chips for compact info.", accent: "danger" },
  { id: "feedback", label: "Feedback", description: "Alerts, progress and loading indicators.", accent: "success" },
  { id: "navigation", label: "Navigation", description: "Tabs and accordions for organizing content.", accent: "accent" },
  { id: "tables", label: "Tables", description: "Structured data with sorting and selection.", accent: "warning" },
  { id: "kanban", label: "Kanban", description: "Board columns and draggable task cards.", accent: "accent" },
];

export function getSection(id: string): Section | undefined {
  return sections.find((s) => s.id === id);
}

export function getSectionOrThrow(id: string): Section {
  const section = getSection(id);
  if (!section) throw new Error(`Unknown section: ${id}`);
  return section;
}
