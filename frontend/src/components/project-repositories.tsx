"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  ComboBox,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
  Spinner,
} from "@heroui/react";
import {
  ArrowTopRightOnSquareIcon,
  CheckIcon,
  FolderIcon,
  RectangleStackIcon,
  Square2StackIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type GitAccount,
  type GitProviderKey,
  type ProjectRepository,
  type ProjectRepositoryRole,
  type Repository,
} from "@/lib/api";

const PROVIDER_LABELS: Record<GitProviderKey, string> = {
  github: "GitHub",
  bitbucket: "Bitbucket",
};
import { CloneProgress } from "@/components/clone-progress";

type Mode = "single" | "dual";

interface Slot {
  role: ProjectRepositoryRole;
  label: string;
  description: string;
}

const SLOTS: Record<Mode, Slot[]> = {
  single: [
    {
      role: "single",
      label: "Repository",
      description: "The repository that holds your project.",
    },
  ],
  dual: [
    {
      role: "frontend",
      label: "Frontend repository",
      description: "Repository for your frontend application.",
    },
    {
      role: "backend",
      label: "Backend repository",
      description: "Repository for your backend application.",
    },
  ],
};

interface SlotSelection {
  accountId: string | null;
  repositoryId: string | null;
}

interface ReposState {
  repos: Repository[];
  loading: boolean;
  error: string | null;
}

export function ProjectRepositories({ projectId }: { projectId: string }) {
  const [links, setLinks] = useState<ProjectRepository[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [step, setStep] = useState<"mode" | "select">("mode");
  const [mode, setMode] = useState<Mode>("single");
  const [selections, setSelections] = useState<
    Record<string, SlotSelection>
  >({});
  const [accounts, setAccounts] = useState<GitAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [reposByAccount, setReposByAccount] = useState<
    Record<string, ReposState>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    const data = await api.projects.getRepositories(projectId);
    setLinks(data);
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.projects.getRepositories(projectId);
        if (!cancelled) setLinks(data);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load repositories",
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

  const ensureRepos = useCallback(
    async (accountId: string) => {
      setReposByAccount((prev) => {
        if (prev[accountId]) return prev;
        return {
          ...prev,
          [accountId]: { repos: [], loading: true, error: null },
        };
      });

      try {
        const repos = await api.git.getRepositories(accountId);
        setReposByAccount((prev) => ({
          ...prev,
          [accountId]: { repos, loading: false, error: null },
        }));
      } catch (err) {
        setReposByAccount((prev) => ({
          ...prev,
          [accountId]: {
            repos: [],
            loading: false,
            error:
              err instanceof Error ? err.message : "Failed to load repositories",
          },
        }));
      }
    },
    [],
  );

  const openModal = useCallback(async () => {
    const initialMode: Mode = links.length === 2 ? "dual" : "single";
    setMode(initialMode);
    setStep("mode");
    setFormError(null);

    const initialSelections: Record<string, SlotSelection> = {};
    for (const link of links) {
      initialSelections[link.role] = {
        accountId: link.repository.gitAccountId,
        repositoryId: link.repositoryId,
      };
    }
    setSelections(initialSelections);
    setIsModalOpen(true);

    setAccountsLoading(true);
    try {
      const data = await api.git.getAccounts();
      setAccounts(data);
      const accountIds = new Set(
        links.map((l) => l.repository.gitAccountId),
      );
      for (const id of accountIds) {
        void ensureRepos(id);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to load connected accounts",
      );
    } finally {
      setAccountsLoading(false);
    }
  }, [links, ensureRepos]);

  const setSlotAccount = (role: string, accountId: string | null) => {
    setSelections((prev) => ({
      ...prev,
      [role]: { accountId, repositoryId: null },
    }));
    if (accountId) void ensureRepos(accountId);
  };

  const setSlotRepository = (role: string, repositoryId: string | null) => {
    setSelections((prev) => ({
      ...prev,
      [role]: { accountId: prev[role]?.accountId ?? null, repositoryId },
    }));
  };

  const slots = SLOTS[mode];

  const canSubmit = useMemo(
    () => slots.every((slot) => selections[slot.role]?.repositoryId),
    [slots, selections],
  );

  const handleSubmit = async () => {
    if (!canSubmit) {
      setFormError("Please select a repository for each slot.");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await api.projects.setRepositories(projectId, {
        mode,
        repositories: slots.map((slot) => ({
          role: slot.role,
          repositoryId: selections[slot.role]!.repositoryId!,
        })),
      });
      await loadLinks();
      setIsModalOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to connect repositories",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    if (
      !confirm("Disconnect the repositories from this project? This cannot be undone.")
    ) {
      return;
    }
    try {
      await api.projects.clearRepositories(projectId);
      setLinks([]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to disconnect repositories",
      );
    }
  };

  if (isLoading) {
    return (
      <Card className="p-6">
        <div className="flex items-center justify-center py-4">
          <Spinner size="sm" />
        </div>
      </Card>
    );
  }

  const isConnected = links.length > 0;

  return (
    <>
      {isConnected ? (
        <Card className="p-6">
          <Card.Header className="flex-row items-center justify-between gap-4">
            <div>
              <Card.Title>Project repositories</Card.Title>
              <Card.Description>
                {links.length === 2
                  ? "Frontend and backend repositories connected."
                  : "Repository connected to this project."}
              </Card.Description>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" onPress={openModal}>
                Reconfigure
              </Button>
              <Button
                variant="danger-soft"
                className="gap-1.5"
                onPress={handleDisconnect}
              >
                <TrashIcon aria-hidden="true" className="size-4" />
                Disconnect
              </Button>
            </div>
          </Card.Header>
          <Card.Content className="mt-4 flex flex-col gap-3">
            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
            {links.map((link) => (
              <div
                key={link.id}
                className="flex items-start gap-3 rounded-lg border border-border p-4"
              >
                <div className="rounded-md bg-surface-secondary p-2">
                  <FolderIcon aria-hidden="true" className="size-4 text-muted" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {link.repository.fullName}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
                    {link.repository.language && (
                      <span className="flex items-center gap-1">
                        <span className="inline-block size-2 rounded-full bg-accent" />
                        {link.repository.language}
                      </span>
                    )}
                    {link.repository.defaultBranch && (
                      <span>branch: {link.repository.defaultBranch}</span>
                    )}
                  </div>
                </div>
                <a
                  href={link.repository.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-muted transition-colors hover:text-foreground"
                  aria-label="Open repository"
                >
                  <ArrowTopRightOnSquareIcon
                    aria-hidden="true"
                    className="size-4"
                  />
                </a>
              </div>
            ))}
          </Card.Content>
        </Card>
      ) : (
        <Card className="p-6">
          <Card.Header>
            <Card.Title>Connect your project repository</Card.Title>
            <Card.Description>
              Link a repository so we can set up your project files. You
              can choose a single repository or separate frontend and backend
              repositories.
            </Card.Description>
          </Card.Header>
          <Card.Content className="mt-4 flex flex-col gap-3">
            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
            <Button variant="primary" className="w-fit gap-1.5" onPress={openModal}>
              <RectangleStackIcon aria-hidden="true" className="size-4" />
              Set up project files
            </Button>
          </Card.Content>
        </Card>
      )}

      {isConnected && links.length > 0 && (
        <CloneProgress projectId={projectId} links={links} />
      )}

      <Modal.Backdrop
        isOpen={isModalOpen}
        onOpenChange={(open) => {
          setIsModalOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-lg">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <RectangleStackIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Set up project files</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                {step === "mode"
                  ? "Is this a single repository or a frontend/backend split?"
                  : "Select the account and repository for each slot."}
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              {formError && (
                <Alert status="danger">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description>{formError}</Alert.Description>
                  </Alert.Content>
                </Alert>
              )}

              {step === "mode" ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <ModeCard
                    icon={
                      <FolderIcon aria-hidden="true" className="size-5" />
                    }
                    title="Single repository"
                    description="One repository holds the whole project."
                    selected={mode === "single"}
                    onSelect={() => setMode("single")}
                  />
                  <ModeCard
                    icon={
                      <Square2StackIcon aria-hidden="true" className="size-5" />
                    }
                    title="Dual (FE + BE)"
                    description="Separate frontend and backend repositories."
                    selected={mode === "dual"}
                    onSelect={() => setMode("dual")}
                  />
                </div>
              ) : accountsLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Spinner size="sm" />
                </div>
              ) : accounts.length === 0 ? (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>No accounts connected</Alert.Title>
                    <Alert.Description>
                      Connect a GitHub or Bitbucket account from the Repositories page
                      first.
                    </Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : (
                <div className="flex flex-col gap-5">
                  {slots.map((slot) => {
                    const selection = selections[slot.role];
                    const accountId = selection?.accountId ?? null;
                    const repoState = accountId
                      ? reposByAccount[accountId]
                      : undefined;
                    return (
                      <div
                        key={slot.role}
                        className="flex flex-col gap-3 rounded-lg border border-border p-4"
                      >
                        <div>
                          <p className="text-sm font-medium text-foreground">
                            {slot.label}
                          </p>
                          <p className="text-xs text-muted">
                            {slot.description}
                          </p>
                        </div>

                        <Select
                          fullWidth
                          placeholder="Select an account"
                          value={accountId}
                          onChange={(value) =>
                            setSlotAccount(slot.role, value as string | null)
                          }
                        >
                          <Label>Account</Label>
                          <Select.Trigger>
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              {accounts.map((account) => (
                                <ListBox.Item
                                  key={account.id}
                                  id={account.id}
                                  textValue={`${account.username} (${PROVIDER_LABELS[account.provider] ?? account.provider})`}
                                >
                                  {account.username}
                                  <span className="ml-2 text-xs text-muted">
                                    {PROVIDER_LABELS[account.provider] ??
                                      account.provider}
                                  </span>
                                  <ListBox.ItemIndicator />
                                </ListBox.Item>
                              ))}
                            </ListBox>
                          </Select.Popover>
                        </Select>

                        <ComboBox
                          fullWidth
                          isDisabled={!accountId || repoState?.loading}
                          selectedKey={selection?.repositoryId ?? null}
                          onSelectionChange={(key) =>
                            setSlotRepository(slot.role, key as string | null)
                          }
                        >
                          <Label>Repository</Label>
                          <ComboBox.InputGroup>
                            <Input
                              placeholder={
                                !accountId
                                  ? "Select an account first"
                                  : repoState?.loading
                                    ? "Loading repositories..."
                                    : "Search repositories..."
                              }
                            />
                            <ComboBox.Trigger />
                          </ComboBox.InputGroup>
                          <ComboBox.Popover>
                            <ListBox>
                              {(repoState?.repos ?? []).map((repo) => (
                                <ListBox.Item
                                  key={repo.id}
                                  id={repo.id}
                                  textValue={repo.fullName}
                                >
                                  {repo.fullName}
                                  <ListBox.ItemIndicator />
                                </ListBox.Item>
                              ))}
                            </ListBox>
                          </ComboBox.Popover>
                        </ComboBox>
                        {repoState?.error && (
                          <p className="text-xs text-danger">
                            {repoState.error}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Modal.Body>
            <Modal.Footer>
              {step === "mode" ? (
                <>
                  <Button slot="close" variant="secondary">
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    className="gap-1.5"
                    onPress={() => {
                      setFormError(null);
                      setStep("select");
                    }}
                  >
                    Continue
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    isDisabled={submitting}
                    onPress={() => setStep("mode")}
                  >
                    Back
                  </Button>
                  <Button
                    variant="primary"
                    className="gap-1.5"
                    isPending={submitting}
                    isDisabled={!canSubmit || accounts.length === 0}
                    onPress={handleSubmit}
                  >
                    <CheckIcon aria-hidden="true" className="size-4" />
                    {submitting ? "Connecting..." : "Connect"}
                  </Button>
                </>
              )}
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}

function ModeCard({
  icon,
  title,
  description,
  selected,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex flex-col items-start gap-2 rounded-lg border p-4 text-left transition-colors ${
        selected
          ? "border-accent bg-accent/10"
          : "border-border hover:bg-surface-secondary"
      }`}
    >
      <span
        className={`rounded-md p-2 ${
          selected
            ? "bg-accent text-accent-foreground"
            : "bg-surface-secondary text-muted"
        }`}
      >
        {icon}
      </span>
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-xs text-muted">{description}</span>
    </button>
  );
}
