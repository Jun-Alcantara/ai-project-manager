"use client";

import { use, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { FeaturesProvider, useFeatures } from "./features-context";
import { ProgressProvider } from "./progress-context";

const sections = [
  { slug: "file-structure", label: "File Structure" },
  { slug: "tech-stack", label: "Tech Stack" },
];

function FeaturesNav({ base }: { base: string }) {
  const pathname = usePathname();
  const { features } = useFeatures();
  const featuresHref = `${base}/features`;
  const isFeaturesActive = pathname === featuresHref;
  const [expanded, setExpanded] = useState(true);

  return (
    <li>
      <div className="flex items-center">
        <Link
          href={featuresHref}
          className={`flex-1 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
            isFeaturesActive
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted hover:bg-surface-secondary hover:text-foreground"
          }`}
        >
          Features
        </Link>
        {features.length > 0 && (
          <button
            type="button"
            aria-label={expanded ? "Collapse features" : "Expand features"}
            onClick={() => setExpanded((v) => !v)}
            className="ml-1 rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform ${
                expanded ? "rotate-90" : ""
              }`}
            />
          </button>
        )}
      </div>

      {expanded && features.length > 0 && (
        <ul className="ml-5 mt-0.5 space-y-0.5 border-l border-border pl-2">
          {features.map((feature) => {
            const href = `${base}/features/${feature.id}`;
            const isActive = pathname === href;
            return (
              <li key={feature.id}>
                <Link
                  href={href}
                  className={`block w-full rounded-lg px-3 py-1.5 text-left text-sm transition-colors ${
                    isActive
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted hover:bg-surface-secondary hover:text-foreground"
                  }`}
                >
                  {feature.name}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

export default function ProjectContextLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const pathname = usePathname();
  const base = `/projects/${id}/project-context`;

  return (
    <FeaturesProvider projectId={id}>
      <ProgressProvider projectId={id}>
        <div className="space-y-6">
          <div>
          <h1 className="text-2xl font-semibold text-foreground">
            Project Context
          </h1>
          <p className="mt-1 text-sm text-muted">
            Manage context files for this project.
          </p>
        </div>

        <div className="flex gap-8">
          <nav className="w-56 shrink-0 self-start sticky top-6">
            <ul className="space-y-0.5">
              {sections.map((section) => {
                const href = `${base}/${section.slug}`;
                const isActive = pathname === href;
                return (
                  <li key={section.slug}>
                    <Link
                      href={href}
                      className={`block w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                        isActive
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted hover:bg-surface-secondary hover:text-foreground"
                      }`}
                    >
                      {section.label}
                    </Link>
                  </li>
                );
              })}

              <FeaturesNav base={base} />
            </ul>
          </nav>

          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>
      </ProgressProvider>
    </FeaturesProvider>
  );
}
