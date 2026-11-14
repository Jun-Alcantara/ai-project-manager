"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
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
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  ApiError,
  MAX_BOARD_REPOSITORIES,
  type GitAccount,
  type GitProviderKey,
  type Repository,
} from "@/lib/api";
import type { BoardCloneHandle } from "@/hooks/use-board-clone";
import { BoardCloneSection } from "@/components/kanban/board-clone-section";

const PROVIDER_LABELS: Record<GitProviderKey, string> = {
  github: "GitHub",
  bitbucket: "Bitbucket",
};

interface ReposState {
  repos: Repository[];
  loading: boolean;
  error: string | null;
}

interface BoardRepositoriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  boardId: string;
  /**
   * Whether this viewer may change the links — the project owner or a Super
   * Admin. The backend is the real gate; this only decides what to offer.
   */
  canEdit: boolean;
  /**
   * The board's clone, owned by the board page so its header can show the
   * same status. Its stream should be live while this modal is open.
   */
  clone: BoardCloneHandle;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 403) {
    // A 403 has more than one cause (not the owner, or a role without General
    // Settings), so the backend's own reason is shown when it gives one.
    // request() falls back to "Request failed with status 403" when the body
    // has no message; that says nothing, so it gets the neutral text instead.
    const hasReason =
      err.message && !err.message.startsWith("Request failed with status");
    return hasReason
      ? err.message
      : "You don't have permission to change this board's repositories.";
  }
  return err instanceof Error ? err.message : fallback;
}

/**
 * The repositories one board links. Any number of them, no roles: the list is
 * edited as a draft and saved as a whole, because the backend replaces the set
 * in one write.
 */
export function BoardRepositoriesModal({
  isOpen,
  onClose,
  projectId,
  boardId,
  canEdit,
  clone,
}: BoardRepositoriesModalProps) {
  // What the board links right now, and the edited copy. Repositories are kept
  // whole rather than as ids: a link copied from another owner's account is
  // not in any list this viewer can load, so its name has to come from here.
  const [saved, setSaved] = useState<Repository[]>([]);
  const [draft, setDraft] = useState<Repository[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Flips on a 403, so a stale owner check stops offering a save that fails.
  const [forbidden, setForbidden] = useState(false);
  // Set when the board's current links could not be read. Saving replaces the
  // whole set, so editing without knowing it would silently wipe the links.
  const [loadFailed, setLoadFailed] = useState(false);

  const [accounts, setAccounts] = useState<GitAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [reposByAccount, setReposByAccount] = useState<
    Record<string, ReposState>
  >({});
  const [search, setSearch] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const editable = canEdit && !forbidden && !loadFailed;
  // Stable (a useCallback in the hook), so it can sit in the open effect's deps.
  const refreshClone = clone.refresh;

  // Accounts whose repositories were already asked for, so reopening the modal
  // or switching back to an account does not fetch the list again.
  const requestedAccounts = useRef(new Set<string>());

  const ensureRepos = useCallback(async (id: string) => {
    if (requestedAccounts.current.has(id)) return;
    requestedAccounts.current.add(id);
    setReposByAccount((prev) => ({
      ...prev,
      [id]: { repos: [], loading: true, error: null },
    }));

    try {
      const repos = await api.git.getRepositories(id);
      setReposByAccount((prev) => ({
        ...prev,
        [id]: { repos, loading: false, error: null },
      }));
    } catch (err) {
      // Forgotten so picking the account again retries.
      requestedAccounts.current.delete(id);
      setReposByAccount((prev) => ({
        ...prev,
        [id]: {
          repos: [],
          loading: false,
          error: errorMessage(err, "Failed to load repositories"),
        },
      }));
    }
  }, []);

  const selectAccount = useCallback(
    (id: string | null) => {
      setAccountId(id);
      setSearch("");
      if (id) void ensureRepos(id);
    },
    [ensureRepos],
  );

  // Re-read on every open: another owner may have changed the links since.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setError(null);
    setForbidden(false);
    setLoadFailed(false);
    // Dropped so a previous open's unsaved draft can never be saved.
    setSaved([]);
    setDraft([]);
    setSearch("");
    setIsLoading(true);
    // A clone another owner started since the page loaded sends nothing to a
    // closed modal, so the status is read again too.
    void refreshClone();

    api.projects
      .getBoardRepositories(projectId, boardId)
      .then((links) => {
        if (cancelled) return;
        const repos = links.map((link) => link.repository);
        setSaved(repos);
        setDraft(repos);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadFailed(true);
          setError(errorMessage(err, "Failed to load repositories"));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    if (canEdit) {
      setAccountsLoading(true);
      api.git
        .getAccounts()
        .then((data) => {
          if (cancelled) return;
          setAccounts(data);
          // One account is the common case; skip the extra pick.
          if (data.length === 1) selectAccount(data[0].id);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(errorMessage(err, "Failed to load connected accounts"));
          }
        })
        .finally(() => {
          if (!cancelled) setAccountsLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId, boardId, canEdit, selectAccount, refreshClone]);

  const draftIds = useMemo(() => new Set(draft.map((r) => r.id)), [draft]);
  const repoState = accountId ? reposByAccount[accountId] : undefined;
  // Already-linked repositories leave the picker, so it only offers additions.
  const available = useMemo(
    () => (repoState?.repos ?? []).filter((repo) => !draftIds.has(repo.id)),
    [repoState, draftIds],
  );

  const isDirty =
    draft.length !== saved.length ||
    draft.some((repo, index) => repo.id !== saved[index]?.id);
  const atLimit = draft.length >= MAX_BOARD_REPOSITORIES;

  const addRepository = (id: string | null) => {
    if (!id) return;
    const repo = repoState?.repos.find((r) => r.id === id);
    if (!repo || draftIds.has(repo.id) || atLimit) return;
    setDraft((prev) => [...prev, repo]);
    setSearch("");
  };

  const removeRepository = (id: string) => {
    setDraft((prev) => prev.filter((repo) => repo.id !== id));
  };

  const handleSave = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const links = await api.projects.setBoardRepositories(
        projectId,
        boardId,
        draft.map((repo) => repo.id),
      );
      const repos = links.map((link) => link.repository);
      // The backend re-clones only when the set of repositories changed, not
      // when they were only reordered. Then the modal stays open to show the
      // clone it just started (or the folder it removed).
      const before = new Set(saved.map((repo) => repo.id));
      const setChanged =
        repos.length !== before.size ||
        repos.some((repo) => !before.has(repo.id));
      setSaved(repos);
      setDraft(repos);
      if (setChanged) {
        clone.expectChange(repos.length > 0);
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setForbidden(true);
      setError(errorMessage(err, "Failed to save repositories"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container placement="center">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-default text-foreground">
              <RectangleStackIcon aria-hidden="true" className="size-5" />
            </Modal.Icon>
            <Modal.Heading>Board repositories</Modal.Heading>
            <p className="mt-1.5 text-sm leading-5 text-muted">
              {editable
                ? "The repositories this board works in. Link as many as it needs."
                : loadFailed && canEdit
                  ? "The board's repositories could not be loaded, so they can't be changed right now. Close and reopen to try again."
                  : "The repositories this board works in. Only the project owner can change them."}
            </p>
          </Modal.Header>

          <Modal.Body className="flex flex-col gap-5">
            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {isLoading ? (
              <div className="flex items-center justify-center py-6">
                <Spinner size="sm" />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {draft.length === 0 && !loadFailed && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted">
                    No repositories linked to this board yet.
                  </p>
                )}
                {draft.map((repo) => (
                  <div
                    key={repo.id}
                    className="flex items-center gap-3 rounded-lg border border-border p-3"
                  >
                    <div className="rounded-md bg-surface-secondary p-2">
                      <FolderIcon
                        aria-hidden="true"
                        className="size-4 text-muted"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {repo.fullName}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted">
                        {repo.language && (
                          <span className="flex items-center gap-1">
                            <span className="inline-block size-2 rounded-full bg-accent" />
                            {repo.language}
                          </span>
                        )}
                        {repo.defaultBranch && (
                          <span>branch: {repo.defaultBranch}</span>
                        )}
                      </div>
                    </div>
                    <a
                      href={repo.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-muted transition-colors hover:text-foreground"
                      aria-label={`Open ${repo.fullName}`}
                    >
                      <ArrowTopRightOnSquareIcon
                        aria-hidden="true"
                        className="size-4"
                      />
                    </a>
                    {editable && (
                      <Button
                        aria-label={`Remove ${repo.fullName}`}
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        className="text-danger"
                        isDisabled={submitting}
                        onPress={() => removeRepository(repo.id)}
                      >
                        <TrashIcon aria-hidden="true" className="size-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!isLoading && !loadFailed && (
              <BoardCloneSection
                clone={clone}
                canControl={canEdit && !forbidden}
                hasRepositories={saved.length > 0}
                isDirty={isDirty}
              />
            )}

            {editable && !isLoading && (
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-secondary/40 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Add repository
                </p>
                {accountsLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Spinner size="sm" />
                  </div>
                ) : accounts.length === 0 ? (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>No accounts connected</Alert.Title>
                      <Alert.Description>
                        Connect a GitHub or Bitbucket account from the
                        Repositories page first.
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                ) : (
                  <>
                    {accounts.length > 1 && (
                      <Select
                        fullWidth
                        placeholder="Select an account"
                        value={accountId}
                        onChange={(value) =>
                          selectAccount(value as string | null)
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
                    )}

                    {/* Held at no selection: picking a repository adds it to
                        the list above and clears the field for the next one. */}
                    <ComboBox
                      fullWidth
                      isDisabled={!accountId || repoState?.loading || atLimit}
                      selectedKey={null}
                      inputValue={search}
                      onInputChange={setSearch}
                      onSelectionChange={(key) =>
                        addRepository(key as string | null)
                      }
                    >
                      <Label>Repository</Label>
                      <ComboBox.InputGroup>
                        <Input
                          placeholder={
                            atLimit
                              ? `A board can link up to ${MAX_BOARD_REPOSITORIES} repositories`
                              : !accountId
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
                          {available.map((repo) => (
                            <ListBox.Item
                              key={repo.id}
                              id={repo.id}
                              textValue={repo.fullName}
                            >
                              {repo.fullName}
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </ComboBox.Popover>
                    </ComboBox>
                    {repoState?.error && (
                      <p className="text-xs text-danger">{repoState.error}</p>
                    )}
                  </>
                )}
              </div>
            )}
          </Modal.Body>

          <Modal.Footer>
            {editable ? (
              <>
                <Button
                  slot="close"
                  variant="secondary"
                  isDisabled={submitting}
                >
                  {/* Nothing to discard once saved; the modal may stay open
                      after a save to show the clone it started. */}
                  {isDirty ? "Cancel" : "Close"}
                </Button>
                <Button
                  variant="primary"
                  className="gap-1.5"
                  isPending={submitting}
                  isDisabled={!isDirty || isLoading}
                  onPress={handleSave}
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {submitting ? "Saving..." : "Save"}
                </Button>
              </>
            ) : (
              <Button slot="close" variant="secondary" className="gap-1.5">
                <XMarkIcon aria-hidden="true" className="size-4" />
                Close
              </Button>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
