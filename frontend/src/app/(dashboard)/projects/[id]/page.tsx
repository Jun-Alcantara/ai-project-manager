"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Alert, Button, Card, Spinner } from "@heroui/react";
import {
  ArrowLeftIcon,
  CommandLineIcon,
  HashtagIcon,
  RectangleStackIcon,
  TrashIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import { api, type Project } from "@/lib/api";
import { ProjectAvatar } from "@/components/project-avatar";
import { ProjectRepositories } from "@/components/project-repositories";

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params.id;

  const [project, setProject] = useState<Project | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.get(projectId);
        if (!cancelled) setProject(data);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load project",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const handleDelete = useCallback(async () => {
    if (!project) return;
    if (!confirm(`Delete project "${project.name}"? This cannot be undone.`)) {
      return;
    }

    setDeleting(true);
    try {
      await api.projects.remove(project.id);
      router.push("/projects");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete project");
      setDeleting(false);
    }
  }, [project, router]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/projects"
        className="flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        Back to projects
      </Link>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {!project ? (
        !error && (
          <Card className="p-8">
            <Card.Content className="flex flex-col items-center gap-3 text-center">
              <div className="rounded-full bg-surface-secondary p-3">
                <RectangleStackIcon
                  aria-hidden="true"
                  className="size-6 text-muted"
                />
              </div>
              <Card.Title className="text-lg">Project not found</Card.Title>
              <Card.Description>
                This project may have been deleted.
              </Card.Description>
            </Card.Content>
          </Card>
        )
      ) : (
        <>
          <header className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <ProjectAvatar
                project={project}
                className="size-14 text-lg"
              />
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold text-foreground">
                  {project.name}
                </h1>
                <p className="mt-1 text-sm text-muted">
                  {project.description || "No description provided."}
                </p>
              </div>
            </div>

            <Button
              variant="danger-soft"
              className="shrink-0 gap-1.5"
              isPending={deleting}
              onPress={handleDelete}
            >
              <TrashIcon aria-hidden="true" className="size-4" />
              Delete
            </Button>
          </header>

          <ProjectRepositories projectId={project.id} />

          <Card className="mt-6">
            <Card.Header>
              <Card.Title>Team</Card.Title>
            </Card.Header>
            <Card.Content>
              <Link
                href={`/projects/${project.id}/settings/members`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface-secondary/50 p-4 transition-colors hover:bg-surface-secondary"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10 text-accent">
                  <UserGroupIcon className="size-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    User management
                  </p>
                  <p className="text-xs text-muted">
                    Invite people with a link and manage project access
                  </p>
                </div>
              </Link>
            </Card.Content>
          </Card>

          <Card className="mt-6">
            <Card.Header>
              <Card.Title>Integrations</Card.Title>
            </Card.Header>
            <Card.Content>
              <Link
                href={`/projects/${project.id}/settings/slack`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface-secondary/50 p-4 transition-colors hover:bg-surface-secondary"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#4A154B] text-white">
                  <HashtagIcon className="size-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Slack
                  </p>
                  <p className="text-xs text-muted">
                    Connect a Slack workspace to this project
                  </p>
                </div>
              </Link>
              <Link
                href={`/projects/${project.id}/settings/mcp`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface-secondary/50 p-4 transition-colors hover:bg-surface-secondary"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <CommandLineIcon className="size-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    MCP
                  </p>
                  <p className="text-xs text-muted">
                    Connect local coding agents (Claude Code, OpenCode, Codex)
                  </p>
                </div>
              </Link>
            </Card.Content>
          </Card>
        </>
      )}
    </div>
  );
}
