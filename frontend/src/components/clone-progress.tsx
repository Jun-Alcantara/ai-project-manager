"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Spinner } from "@heroui/react";
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
} from "@heroicons/react/24/solid";
import {
  ArrowDownTrayIcon,
  StopIcon,
  ClockIcon,
  FolderIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type CloneJobStatus,
  type CloneSession,
  type ProjectRepository,
} from "@/lib/api";

interface CloneProgressProps {
  projectId: string;
  links: ProjectRepository[];
}

interface JobState {
  role: string;
  repositoryId: string;
  repoName: string;
  status: CloneJobStatus;
  log: string[];
  error: string | null;
}

export function CloneProgress({ projectId, links }: CloneProgressProps) {
  const [sessionStatus, setSessionStatus] = useState<
    "loading" | "idle" | "running" | "completed" | "failed" | "cancelled"
  >("loading");
  const [jobs, setJobs] = useState<JobState[]>([]);
  const [cloning, setCloning] = useState(false);
  const [workspacePath, setWorkspacePath] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const logRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const roleLabel: Record<string, string> = {
    single: "Repository",
    frontend: "Frontend",
    backend: "Backend",
  };

  const initJobs = useCallback(
    (existing?: CloneSession) => {
      return links.map((link) => {
        const existingJob = existing?.jobs?.find(
          (j) => j.role === link.role,
        );
        return {
          role: link.role,
          repositoryId: link.repositoryId,
          repoName: link.repository.fullName,
          status: existingJob?.status ?? "pending",
          log: existingJob?.log ?? [],
          error: existingJob?.error ?? null,
        };
      });
    },
    [links],
  );

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const session = await api.projects.getCloneStatus(projectId);
        if (cancelled) return;

        if (session) {
          setJobs(initJobs(session));
          setSessionStatus(
            session.status === "running" ? "running" : session.status,
          );
          if (session.workspacePath) {
            setWorkspacePath(session.workspacePath);
          }
        } else {
          setJobs(initJobs());
          setSessionStatus("idle");
        }
      } catch {
        if (!cancelled) {
          setJobs(initJobs());
          setSessionStatus("idle");
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [projectId, initJobs]);

  const startSSE = useCallback(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    const url = api.projects.getCloneStreamUrl(projectId);

    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok || !response.body) return;

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          let eventType = "";
          let dataStr = "";

          for (const line of lines) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim();
            } else if (line.startsWith("data: ")) {
              dataStr = line.slice(6);
            } else if (line === "" && eventType && dataStr) {
              try {
                const data = JSON.parse(dataStr);

                switch (eventType) {
                  case "log":
                    setJobs((prev) =>
                      prev.map((j) =>
                        j.role === data.role
                          ? { ...j, log: [...j.log, data.line] }
                          : j,
                      ),
                    );
                    break;
                  case "job-status":
                    setJobs((prev) =>
                      prev.map((j) =>
                        j.role === data.role
                          ? {
                              ...j,
                              status: data.status as CloneJobStatus,
                              error: data.status === "failed" ? (j.error ?? "Clone failed") : j.error,
                            }
                          : j,
                      ),
                    );
                    break;
                  case "session-status":
                    setSessionStatus(data.status);
                    break;
                  case "done":
                    setSessionStatus(data.status);
                    setCloning(false);
                    break;
                }
              } catch {
                // skip parse errors
              }
              eventType = "";
              dataStr = "";
            }
          }
        }
      })
      .catch(() => {
        // Aborted or network error — ignore
      })
      .finally(() => {
        setCloning(false);
      });
  }, [projectId]);

  useEffect(() => {
    const logDivs = logRefs.current;
    for (const role of Object.keys(logDivs)) {
      const el = logDivs[role];
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [jobs]);

  const handleClone = async () => {
    setCloning(true);
    try {
      const session = await api.projects.clone(projectId);
      if (session.workspacePath) {
        setWorkspacePath(session.workspacePath);
      }
      setSessionStatus("running");
      startSSE();
    } catch (err) {
      setCloning(false);
      setJobs((prev) =>
        prev.map((j) => ({
          ...j,
          status: "failed" as CloneJobStatus,
          error: err instanceof Error ? err.message : "Clone failed",
        })),
      );
      setSessionStatus("failed");
    }
  };

  const handleCancel = async () => {
    try {
      await api.projects.cancelClone(projectId);
      abortRef.current?.abort();
      setCloning(false);
      setSessionStatus("cancelled");
    } catch {
      // ignore
    }
  };

  if (sessionStatus === "loading") {
    return (
      <Card className="p-6">
        <div className="flex items-center justify-center py-4">
          <Spinner size="sm" />
        </div>
      </Card>
    );
  }

  const isRunning = sessionStatus === "running";
  const hasLogs = jobs.some(
    (j) => j.log.length > 0 || j.status === "cloning",
  );

  return (
    <Card className="p-6">
      <Card.Header className="flex-row items-center justify-between gap-4">
        <div>
          <Card.Title>Clone repositories</Card.Title>
          <Card.Description>
            {isRunning
              ? "Cloning in progress..."
              : sessionStatus === "completed"
                ? "All repositories cloned successfully."
                : sessionStatus === "failed"
                  ? "Clone operation failed."
                  : sessionStatus === "cancelled"
                    ? "Clone was cancelled."
                    : "Clone the linked repositories to your workspace."}
          </Card.Description>
        </div>
        <div className="flex shrink-0 gap-2">
          {isRunning ? (
            <Button
              variant="danger-soft"
              className="gap-1.5"
              onPress={handleCancel}
            >
              <StopIcon aria-hidden="true" className="size-4" />
              Cancel
            </Button>
          ) : (
            <Button
              variant="primary"
              className="gap-1.5"
              isPending={cloning}
              onPress={handleClone}
            >
              <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
              {sessionStatus === "completed"
                ? "Re-clone"
                : sessionStatus === "failed" || sessionStatus === "cancelled"
                  ? "Retry"
                  : "Clone"}
            </Button>
          )}
        </div>
      </Card.Header>

      {sessionStatus === "completed" && workspacePath && (
        <Card.Content className="mt-4">
          <div className="flex items-center gap-3 rounded-lg border border-success/20 bg-success/5 p-4">
            <CheckCircleIcon className="size-5 shrink-0 text-success" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">
                Cloned successfully
              </p>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                <FolderIcon className="size-3.5 shrink-0" />
                <code className="truncate rounded bg-surface-secondary px-1 py-0.5 font-mono text-xs">
                  {workspacePath}
                </code>
              </div>
            </div>
          </div>
        </Card.Content>
      )}

      {isRunning && hasLogs && (
        <Card.Content className="mt-4 flex flex-col gap-4">
          {jobs.map((job) => (
            <div
              key={job.role}
              className="overflow-hidden rounded-lg border border-border"
            >
              <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 bg-surface-secondary/50">
                <CloneStatusIcon status={job.status} />
                <span className="text-sm font-medium text-foreground">
                  {roleLabel[job.role] ?? job.role}: {job.repoName}
                </span>
                <CloneStatusBadge status={job.status} />
              </div>
              <div
                ref={(el) => {
                  logRefs.current[job.role] = el;
                }}
                className="max-h-48 overflow-auto bg-surface-secondary/30 p-4"
              >
                <CloneLogBody
                  status={job.status}
                  log={job.log}
                  error={job.error}
                />
              </div>
            </div>
          ))}
        </Card.Content>
      )}
    </Card>
  );
}

/*
 * The per-repository pieces, shared with the board clone in the board
 * repositories modal so both clones read the same.
 */

export function CloneStatusIcon({ status }: { status: CloneJobStatus }) {
  switch (status) {
    case "pending":
      return <ClockIcon aria-hidden="true" className="size-4 text-muted" />;
    case "cloning":
      return <Spinner size="sm" />;
    case "cloned":
      return (
        <CheckCircleIcon aria-hidden="true" className="size-4 text-success" />
      );
    case "failed":
      return (
        <ExclamationCircleIcon
          aria-hidden="true"
          className="size-4 text-danger"
        />
      );
  }
}

function cloneStatusColor(status: CloneJobStatus): string {
  switch (status) {
    case "cloned":
      return "bg-success/10 text-success border-success/20";
    case "failed":
      return "bg-danger/10 text-danger border-danger/20";
    case "cloning":
      return "bg-accent/10 text-accent border-accent/20";
    default:
      return "bg-surface-secondary text-muted border-border";
  }
}

export function CloneStatusBadge({ status }: { status: CloneJobStatus }) {
  return (
    <span
      className={`ml-auto shrink-0 rounded-full border px-2 py-0.5 text-xs ${cloneStatusColor(status)}`}
    >
      {status}
    </span>
  );
}

/** The log lines of one repository's clone, and its error once it failed. */
export function CloneLogBody({
  status,
  log,
  error,
}: {
  status: CloneJobStatus;
  log: string[];
  error: string | null;
}) {
  return (
    <>
      {log.length > 0 ? (
        <pre className="font-mono text-xs text-muted leading-relaxed whitespace-pre-wrap break-all">
          {log.join("\n")}
        </pre>
      ) : status === "cloning" ? (
        <p className="text-xs text-muted">Waiting for output...</p>
      ) : null}
      {status === "failed" && error && (
        <p className="mt-2 font-mono text-xs text-danger">{error}</p>
      )}
    </>
  );
}
