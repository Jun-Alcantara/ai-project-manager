"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Button, Modal, Separator, Spinner } from "@heroui/react";
import {
  ChevronRightIcon,
  SparklesIcon,
  DocumentTextIcon,
  CheckCircleIcon,
  XCircleIcon,
  ClockIcon,
  PlayIcon,
  StopIcon,
  ExclamationTriangleIcon,
} from "@heroicons/react/24/outline";
import { api, type PlanItem, type ItemProgress, type FeaturesProgress } from "@/lib/api";
import { useFeatures } from "../features-context";
import { useProgress } from "../progress-context";

const STATUS_CONFIG = {
  pending: { label: "Pending", className: "text-muted", Icon: ClockIcon },
  running: { label: "Running", className: "text-accent animate-pulse", Icon: PlayIcon },
  done: { label: "Done", className: "text-success", Icon: CheckCircleIcon },
  failed: { label: "Failed", className: "text-danger", Icon: XCircleIcon },
} as const;

function ProgressTree({
  progress,
  features,
}: {
  progress: FeaturesProgress;
  features: { id: string; name: string }[];
}) {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  // Build a lookup: featureId -> (sub-module plan items + aggregate status)
  const featureMap = new Map<
    string,
    {
      name: string;
      subModules: { item: PlanItem; progress: ItemProgress }[];
      doneCount: number;
      totalCount: number;
      failedCount: number;
    }
  >();

  for (const f of features) {
    featureMap.set(f.id, {
      name: f.name,
      subModules: [],
      doneCount: 0,
      totalCount: 0,
      failedCount: 0,
    });
  }

  for (const item of progress.orderedPlan) {
    const group = featureMap.get(item.featureId);
    if (!group) continue;
    const key = `${item.featureId}/${item.subModuleId}`;
    const entry = progress.items[key];
    if (!entry) continue;
    group.subModules.push({ item, progress: entry });
    group.totalCount++;
    if (entry.status === "done") group.doneCount++;
    if (entry.status === "failed") group.failedCount++;
  }

  const featureList = Array.from(featureMap.values()).filter((g) => g.totalCount > 0);

  return (
    <div className="space-y-3">
      {featureList.map((group, fi) => (
        <details key={fi} className="group/details" open>
          <summary className="cursor-pointer list-none rounded-lg border border-border bg-surface px-4 py-3 transition-colors hover:bg-surface-secondary">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-foreground">
                {group.name}
              </span>
              <span className="text-xs text-muted">
                {group.doneCount}/{group.totalCount} documented
                {group.failedCount > 0 && (
                  <span className="ml-1 text-danger">
                    ({group.failedCount} failed)
                  </span>
                )}
              </span>
            </div>
          </summary>
          <ul className="ml-4 mt-1 space-y-0.5 border-l border-border pl-3">
            {group.subModules.map((sub, si) => {
              const { item, progress: entry } = sub;
              const cfg = STATUS_CONFIG[entry.status] ?? STATUS_CONFIG.pending;
              const Icon = cfg.Icon;
              return (
                <li
                  key={si}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"
                >
                  <Icon
                    aria-hidden="true"
                    className={`size-3.5 shrink-0 ${cfg.className}`}
                  />
                  <span className="flex-1 text-foreground">
                    {item.subModuleName}
                  </span>
                  <span className={`text-xs ${cfg.className}`}>
                    {cfg.label}
                  </span>
                  {entry.status === "done" && (
                    <Link
                      href={`/projects/${projectId}/project-context/features/${item.featureId}`}
                      className="ml-1 text-xs text-accent hover:underline"
                    >
                      view
                    </Link>
                  )}
                  {entry.error && entry.status === "failed" && (
                    <span
                      className="max-w-[120px] truncate text-xs text-danger"
                      title={entry.error}
                    >
                      {entry.error}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </div>
  );
}

export default function FeaturesPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const { features, loading, refresh } = useFeatures();
  const { progress, loading: progressLoading, startDocumentation, cancelDocumentation } = useProgress();

  const [discovering, setDiscovering] = useState(false);
  const [showRelearnConfirm, setShowRelearnConfirm] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const activityEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => esRef.current?.close();
  }, []);

  useEffect(() => {
    activityEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activity]);

  const startDiscovery = useCallback(() => {
    setDiscovering(true);
    setError(null);
    setActivity([]);

    const pushActivity = (line: string) =>
      setActivity((prev) => [...prev.slice(-200), line]);

    const url = api.projects.getFeaturesDiscoverStreamUrl(projectId);
    const es = new EventSource(url);
    esRef.current = es;

    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.tool_call) {
          const input = data.tool_call.input
            ? JSON.stringify(data.tool_call.input)
            : "";
          pushActivity(`→ ${data.tool_call.name} ${input}`);
        } else if (data.tool_progress) {
          pushActivity(`  … ${data.tool_progress.toolName}`);
        } else if (data.features) {
          void refresh();
        } else if (data.content) {
          pushActivity(String(data.content));
        }
      } catch {
        // ignore malformed events
      }
    };

    es.addEventListener("done", () => {
      es.close();
      esRef.current = null;
      setDiscovering(false);
      void refresh();
    });

    es.addEventListener("error", (evt: MessageEvent) => {
      let message = "The scan failed. Please try again.";
      try {
        if (evt.data) message = JSON.parse(evt.data).message ?? message;
      } catch {
        // ignore
      }
      setError(message);
      es.close();
      esRef.current = null;
      setDiscovering(false);
    });
  }, [projectId, refresh]);

  const handleStartDoc = useCallback(async () => {
    setDocError(null);
    try {
      await startDocumentation();
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "Failed to start documentation");
    }
  }, [startDocumentation]);

  const handleCancelDoc = useCallback(async () => {
    try {
      await cancelDocumentation();
    } catch {
      // ignore
    }
  }, [cancelDocumentation]);

  if (loading || progressLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner />
      </div>
    );
  }

  if (discovering) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Spinner size="sm" />
          <div>
            <p className="text-sm font-medium text-foreground">
              Discovering features…
            </p>
            <p className="text-xs text-muted">
              The project assistant is exploring your codebase to map out its
              features and sub-modules. This may take a minute.
            </p>
          </div>
        </div>
        <div className="max-h-80 overflow-y-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-muted">
          {activity.length === 0 ? (
            <p>Starting…</p>
          ) : (
            activity.map((line, i) => (
              <p key={i} className="whitespace-pre-wrap break-words">
                {line}
              </p>
            ))
          )}
          <div ref={activityEndRef} />
        </div>
      </div>
    );
  }

  if (features.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
        <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-secondary">
          <SparklesIcon aria-hidden="true" className="size-6 text-muted" />
        </div>
        <h2 className="text-lg font-semibold text-foreground">
          Discover the features
        </h2>
        <p className="mt-1 max-w-md text-sm text-muted">
          Let the AI project assistant scan this project to find all of its
          features and sub-modules. You can dive into the details of each one
          afterwards.
        </p>
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        <Button variant="primary" className="mt-5" onPress={startDiscovery}>
          Discover Features
        </Button>
      </div>
    );
  }

  // Features exist — show list + documentation controls
  const isDocActive =
    progress &&
    ["planning", "running"].includes(progress.status);

  return (
    <div className="space-y-6">
      {/* Documentation section */}
      {progress && !["idle", "done", "cancelled"].includes(progress.status) ? (
        <div>
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold text-foreground">
              Documentation Progress
            </h2>
            <div className="flex items-center gap-2">
              {isDocActive && (
                <Button
                  variant="danger-soft"
                  size="sm"
                  onPress={handleCancelDoc}
                >
                  <StopIcon aria-hidden="true" className="mr-1 size-3.5" />
                  Cancel
                </Button>
              )}
            </div>
          </div>
          <Separator className="mt-2" />
          <div className="mt-3">
            <ProgressTree
              progress={progress}
              features={features.map((f) => ({ id: f.id, name: f.name }))}
            />
          </div>
        </div>
      ) : null}

      {/* Document All button */}
      {(!progress || progress.status === "idle" || progress.status === "cancelled") && (
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold text-foreground">Features</h2>
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onPress={handleStartDoc}
            >
              <DocumentTextIcon aria-hidden="true" className="mr-1 size-4" />
              Document All
            </Button>
            <Button variant="outline" size="sm" onPress={() => setShowRelearnConfirm(true)}>
              Re-learn
            </Button>
          </div>
        </div>
      )}

      {/* Feature list */}
      {(!progress || !["planning", "running"].includes(progress.status)) && (
        <>
          <Separator />
          {error && <p className="text-sm text-danger">{error}</p>}
          {docError && <p className="text-sm text-danger">{docError}</p>}
          <ul className="space-y-2">
            {features.map((feature) => {
              // Show done count from progress if available
              const doneCount =
                progress?.orderedPlan
                  ?.filter(
                    (p) =>
                      p.featureId === feature.id &&
                      progress.items[`${p.featureId}/${p.subModuleId}`]
                        ?.status === "done",
                  ).length ?? null;

              return (
                <li key={feature.id}>
                  <Link
                    href={`/projects/${projectId}/project-context/features/${feature.id}`}
                    className="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 transition-colors hover:bg-surface-secondary"
                  >
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {feature.name}
                      </p>
                      <p className="text-xs text-muted">
                        {feature.subModules.length} sub-module
                        {feature.subModules.length === 1 ? "" : "s"}
                        {doneCount != null && doneCount > 0 && (
                          <span className="ml-1 text-success">
                            ({doneCount} documented)
                          </span>
                        )}
                      </p>
                    </div>
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Modal.Backdrop
        isOpen={showRelearnConfirm}
        onOpenChange={setShowRelearnConfirm}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-lg">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <ExclamationTriangleIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Re-learn all features?</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                This will permanently delete all existing documentation for this
                project. A brand-new set of features and sub-modules will be
                generated from scratch, and you will need to re-learn and
                re-document each feature and sub-module again. This cannot be
                undone.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary">
                Cancel
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  setShowRelearnConfirm(false);
                  startDiscovery();
                }}
              >
                Delete &amp; Re-learn
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
