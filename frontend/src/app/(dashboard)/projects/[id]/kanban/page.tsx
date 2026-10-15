"use client";

import { Suspense } from "react";
import { Spinner } from "@heroui/react";
import KanbanHomeClient from "./kanban-home-client";

/**
 * The project's kanban home.
 *
 * A shell around the real screen, and it exists for the Suspense boundary:
 * the body reads the whole view — tab, search, filters, sort, grouping — out of
 * `useSearchParams`, and Next requires that to sit under a boundary so the
 * route can still be rendered before the query string is known.
 */
export default function KanbanHomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <Spinner size="lg" />
        </div>
      }
    >
      <KanbanHomeClient />
    </Suspense>
  );
}
