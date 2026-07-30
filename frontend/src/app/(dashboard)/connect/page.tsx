"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  SearchField,
  Spinner,
} from "@heroui/react";
import {
  CheckCircleIcon,
  ClipboardIcon,
  RectangleStackIcon,
} from "@heroicons/react/24/outline";
import { api, type Project } from "@/lib/api";
import { ProjectAvatar } from "@/components/project-avatar";

/**
 * Landing page for the Claude Code plugin's setup flow: the plugin sends the
 * user here to grab a project ID, which they paste back into the terminal.
 */
export default function ConnectPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.list();
        if (!cancelled) setProjects(data);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load projects",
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
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.description?.toLowerCase().includes(q) ?? false),
    );
  }, [projects, query]);

  async function handleCopy(project: Project) {
    try {
      await navigator.clipboard.writeText(project.id);
      setCopiedId(project.id);
      setTimeout(
        () => setCopiedId((current) => (current === project.id ? null : current)),
        2000,
      );
    } catch {
      setError(
        "Couldn't copy to the clipboard. Select the ID and copy it manually.",
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">
          Connect Claude Code
        </h1>
        <p className="mt-1 text-sm text-muted">
          Copy the ID of the project you want to link, then paste it back into
          Claude Code.
        </p>
      </header>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Spinner size="lg" />
        </div>
      ) : projects.length === 0 ? (
        <Card className="p-8">
          <Card.Content className="flex flex-col items-center gap-3 text-center">
            <div className="rounded-full bg-surface-secondary p-3">
              <RectangleStackIcon aria-hidden="true" className="size-6 text-muted" />
            </div>
            <Card.Title className="text-lg">No projects yet</Card.Title>
            <Card.Description>
              Create a project from the home page first, then come back here to
              link it.
            </Card.Description>
          </Card.Content>
        </Card>
      ) : (
        <>
          <SearchField
            aria-label="Search projects"
            value={query}
            onChange={setQuery}
            className="max-w-sm"
          >
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="Search projects..." />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>

          {filtered.length === 0 ? (
            <p className="text-sm text-muted">
              No projects match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {filtered.map((project) => {
                const copied = copiedId === project.id;
                return (
                  <Card key={project.id} className="p-0">
                    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                      <ProjectAvatar project={project} className="shrink-0" />

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">
                          {project.name}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-xs text-muted">
                          {project.id}
                        </p>
                      </div>

                      <Button
                        variant={copied ? "secondary" : "primary"}
                        className="shrink-0 gap-1.5"
                        onPress={() => handleCopy(project)}
                        aria-label={`Copy project ID for ${project.name}`}
                      >
                        {copied ? (
                          <>
                            <CheckCircleIcon aria-hidden="true" className="size-4" />
                            Copied
                          </>
                        ) : (
                          <>
                            <ClipboardIcon aria-hidden="true" className="size-4" />
                            Copy project ID
                          </>
                        )}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Card className="bg-surface-secondary">
        <Card.Content className="flex flex-col gap-1 p-4 text-sm text-muted">
          <p className="font-medium text-foreground">Next steps</p>
          <p>
            Back in Claude Code, paste the ID when the{" "}
            <code className="font-mono text-xs">/setup</code> command asks for
            it. The plugin writes it to{" "}
            <code className="font-mono text-xs">.ai-project-manager.json</code>{" "}
            in your repository.
          </p>
          <p>
            You also need an API token — create one under Project → Settings →
            MCP.
          </p>
        </Card.Content>
      </Card>
    </div>
  );
}
