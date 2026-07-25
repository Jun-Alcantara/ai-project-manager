"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { Separator, Spinner } from "@heroui/react";
import { useEffect, useState } from "react";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { useFeatures } from "../../features-context";
import { useProgress } from "../../progress-context";
import { api } from "@/lib/api";
import { MarkdownContent } from "@/components/markdown-content";

type SubDoc = {
  subModuleId: string;
  name: string;
  status: "pending" | "running" | "done" | "failed";
  docPath: string;
};

function SubModuleEntryTraces({
  projectId,
  featureId,
  subModules,
}: {
  projectId: string;
  featureId: string;
  subModules: { id: string; name: string }[];
}) {
  const [traces, setTraces] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const results: Record<string, string | null> = {};
      await Promise.all(
        subModules.map(async (sub) => {
          try {
            const relPath = `.aiprojectmanager/features/${featureId}/${sub.id}.md`;
            const data = await api.projects.getFeatureDoc(projectId, relPath);
            results[sub.id] = data?.content ?? null;
          } catch {
            results[sub.id] = null;
          }
        }),
      );
      if (!active) return;
      setTraces(results);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [projectId, featureId, subModules]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Spinner size="sm" />
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {subModules.map((sub) => {
        const trace = traces[sub.id];
        return (
          <li key={sub.id}>
            <details className="group overflow-hidden rounded-lg border border-border bg-surface">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 transition-colors hover:bg-surface-secondary">
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted transition-transform group-open:rotate-90"
                />
                <span className="flex-1 text-sm font-medium text-foreground">
                  {sub.name}
                </span>
                {trace === null && (
                  <span className="text-xs text-muted">No trace yet</span>
                )}
              </summary>
              <div className="border-t border-border px-4 py-3">
                {trace ? (
                  <MarkdownContent content={trace} />
                ) : (
                  <p className="text-sm text-muted">
                    Run &ldquo;Discover Features&rdquo; to generate the entry
                    point trace for this sub-module.
                  </p>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export default function FeaturePage() {
  const params = useParams<{ id: string; featureId: string }>();
  const projectId = params.id;
  const { features, loading } = useFeatures();
  const { progress } = useProgress();

  const [docs, setDocs] = useState<Record<string, string>>({});
  const [docsLoading, setDocsLoading] = useState(false);

  const feature = features.find((f) => f.id === params.featureId);

  // Sub-module doc entries from the progress tracker
  const subModuleDocs: SubDoc[] =
    progress?.orderedPlan
      ?.filter((p) => p.featureId === params.featureId)
      .map((p) => {
        const key = `${p.featureId}/${p.subModuleId}`;
        const entry = progress.items[key];
        return {
          subModuleId: p.subModuleId,
          name: p.subModuleName,
          status: entry?.status ?? "pending",
          docPath: entry?.docPath ?? "",
        };
      }) ?? [];

  // Load the actual markdown files for documented sub-modules
  const docSignature = subModuleDocs
    .map((s) => `${s.subModuleId}:${s.status}`)
    .join(",");

  useEffect(() => {
    const done = subModuleDocs.filter((s) => s.status === "done" && s.docPath);
    if (done.length === 0) return;

    let active = true;
    (async () => {
      setDocsLoading(true);
      const results = await Promise.all(
        done.map(async (s) => {
          try {
            const data = await api.projects.getFeatureDoc(projectId, s.docPath);
            return [s.docPath, data?.content ?? ""] as const;
          } catch {
            return [s.docPath, ""] as const;
          }
        }),
      );
      if (!active) return;
      setDocs(Object.fromEntries(results));
      setDocsLoading(false);
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, params.featureId, docSignature]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (!feature) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">This feature could not be found.</p>
        <Link
          href={`/projects/${projectId}/project-context/features`}
          className="text-sm font-medium text-accent hover:underline"
        >
          Back to Features
        </Link>
      </div>
    );
  }

  const statusLabel = (status: SubDoc["status"]) =>
    status === "done"
      ? "Documented"
      : status === "failed"
        ? "Failed"
        : status === "running"
          ? "Documenting…"
          : "Pending";

  const statusClass = (status: SubDoc["status"]) =>
    status === "done"
      ? "text-success"
      : status === "failed"
        ? "text-danger"
        : status === "running"
          ? "text-accent"
          : "text-muted";

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-foreground">
          {feature.name}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {feature.subModules.length} sub-module
          {feature.subModules.length === 1 ? "" : "s"}
        </p>
      </div>

      <Separator />

      {/* No documentation run yet — show entry traces if available */}
      {subModuleDocs.length === 0 ? (
        feature.subModules.length === 0 ? (
          <p className="text-sm text-muted">
            No sub-modules were identified for this feature.
          </p>
        ) : (
          <SubModuleEntryTraces
            projectId={projectId}
            featureId={feature.id}
            subModules={feature.subModules}
          />
        )
      ) : (
        <div className="space-y-3">
          {subModuleDocs.map((sub) => {
            const content = docs[sub.docPath];
            return (
              <details
                key={sub.subModuleId}
                className="group overflow-hidden rounded-lg border border-border bg-surface"
                open={sub.status === "done"}
              >
                <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 transition-colors hover:bg-surface-secondary">
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted transition-transform group-open:rotate-90"
                  />
                  <span className="flex-1 text-sm font-medium text-foreground">
                    {sub.name}
                  </span>
                  <span className={`text-xs ${statusClass(sub.status)}`}>
                    {statusLabel(sub.status)}
                  </span>
                </summary>
                <div className="border-t border-border px-4 py-3">
                  {sub.status !== "done" ? (
                    <p className="text-sm text-muted">
                      {sub.status === "failed"
                        ? "Documentation failed for this sub-module. Re-run “Document All” to retry."
                        : sub.status === "running"
                          ? "This sub-module is being documented…"
                          : "This sub-module has not been documented yet."}
                    </p>
                  ) : docsLoading && content === undefined ? (
                    <div className="flex items-center justify-center py-4">
                      <Spinner size="sm" />
                    </div>
                  ) : content ? (
                    <MarkdownContent content={content} />
                  ) : (
                    <p className="text-sm text-muted">
                      The documentation file could not be loaded.
                    </p>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
