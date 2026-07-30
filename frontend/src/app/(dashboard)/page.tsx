"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Button,
  Card,
  FieldError,
  Input,
  Label,
  Modal,
  SearchField,
  Spinner,
  TextField,
  Alert,
} from "@heroui/react";
import { PlusIcon, RectangleStackIcon } from "@heroicons/react/24/outline";
import { api, type Project } from "@/lib/api";
import { ProjectAvatar } from "@/components/project-avatar";
import { useAuth } from "@/contexts/auth-context";

export default function DashboardHomePage() {
  const { user } = useAuth();

  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    const data = await api.projects.list();
    setProjects(data);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.list();
        if (!cancelled) setProjects(data);
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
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
        (p.description?.toLowerCase().includes(q) ?? false),
    );
  }, [projects, query]);

  const openCreate = () => {
    setName("");
    setDescription("");
    setFormError(null);
    setIsCreateOpen(true);
  };

  const handleCreate = async () => {
    if (!name.trim()) {
      setFormError("Please enter a project name.");
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      await api.projects.create({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      await loadProjects();
      setIsCreateOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create project",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">
            Welcome, {user?.firstName}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Here&apos;s an overview of your projects.
          </p>
        </div>

        <Button
          variant="primary"
          className="shrink-0 gap-1.5"
          onPress={openCreate}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          New Project
        </Button>
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Spinner size="lg" />
        </div>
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
            <Card className="p-8">
              <Card.Content className="flex flex-col items-center gap-3 text-center">
                <div className="rounded-full bg-surface-secondary p-3">
                  <RectangleStackIcon
                    aria-hidden="true"
                    className="size-6 text-muted"
                  />
                </div>
                {projects.length === 0 ? (
                  <>
                    <Card.Title className="text-lg">No projects yet</Card.Title>
                    <Card.Description>
                      Create your first project to get started.
                    </Card.Description>
                    <Button
                      variant="primary"
                      className="mt-2 gap-1.5"
                      onPress={openCreate}
                    >
                      <PlusIcon aria-hidden="true" className="size-4" />
                      New Project
                    </Button>
                  </>
                ) : (
                  <>
                    <Card.Title className="text-lg">
                      No projects found
                    </Card.Title>
                    <Card.Description>
                      No projects match &ldquo;{query}&rdquo;. Try a different
                      search.
                    </Card.Description>
                  </>
                )}
              </Card.Content>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {filtered.map((project) => (
                <Card key={project.id} className="gradient-border-hover p-0">
                  <Link
                    href={`/projects/${project.id}/kanban`}
                    className="flex items-start gap-3 p-5"
                  >
                    <ProjectAvatar project={project} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {project.name}
                      </p>
                      {project.description && (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                          {project.description}
                        </p>
                      )}
                    </div>
                  </Link>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      <Modal.Backdrop
        isOpen={isCreateOpen}
        onOpenChange={(open) => {
          setIsCreateOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <RectangleStackIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a project</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                Give your project a name and an optional description.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="name"
                value={name}
                onChange={(value) => {
                  setName(value);
                  if (formError) setFormError(null);
                }}
                isInvalid={!!formError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="My project"
                  className="border border-border"
                  autoComplete="off"
                />
                {formError && <FieldError>{formError}</FieldError>}
              </TextField>

              <TextField
                fullWidth
                name="description"
                value={description}
                onChange={setDescription}
              >
                <Label>Description</Label>
                <Input
                  placeholder="What is this project about?"
                  className="border border-border"
                  autoComplete="off"
                />
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={submitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={submitting}
                onPress={handleCreate}
              >
                {submitting ? "Creating..." : "Create Project"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
