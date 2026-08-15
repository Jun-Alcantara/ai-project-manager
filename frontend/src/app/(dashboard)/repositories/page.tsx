"use client";

import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Dropdown,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  KeyIcon,
  LockClosedIcon,
  StarIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type GitAccount,
  type GitProviderKey,
  type Repository,
} from "@/lib/api";

const TOKEN_CREATE_URL =
  "https://github.com/settings/tokens/new?description=AI+Project+Manager&scopes=repo,read:user";

// Bitbucket app passwords were disabled on 9 June 2026; scoped Atlassian API
// tokens replaced them.
const BITBUCKET_API_TOKEN_URL =
  "https://id.atlassian.com/manage-profile/security/api-tokens";

const PROVIDER_LABELS: Record<GitProviderKey, string> = {
  github: "GitHub",
  bitbucket: "Bitbucket",
};

interface AccountWithRepos {
  account: GitAccount;
  repositories: Repository[];
  loading: boolean;
  error: string | null;
  expanded: boolean;
}

export default function RepositoriesPage() {
  const searchParams = useSearchParams();
  const [accounts, setAccounts] = useState<AccountWithRepos[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isTokenModalOpen, setIsTokenModalOpen] = useState(false);
  const [tokenValue, setTokenValue] = useState("");
  const [tokenSubmitting, setTokenSubmitting] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [tokenSuccess, setTokenSuccess] = useState<string | null>(null);

  const [isBitbucketModalOpen, setIsBitbucketModalOpen] = useState(false);
  const [bitbucketEmail, setBitbucketEmail] = useState("");
  const [bitbucketToken, setBitbucketToken] = useState("");
  const [bitbucketSubmitting, setBitbucketSubmitting] = useState(false);
  const [bitbucketError, setBitbucketError] = useState<string | null>(null);

  const toastMessage = searchParams.get("connected");
  const errorParam = searchParams.get("error");

  const loadAccounts = useCallback(async () => {
    const data = await api.git.getAccounts();
    setAccounts(
      data.map((account) => ({
        account,
        repositories: [],
        loading: false,
        error: null,
        expanded: false,
      })),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.git.getAccounts();
        if (!cancelled) {
          setAccounts(
            data.map((account) => ({
              account,
              repositories: [],
              loading: false,
              error: null,
              expanded: false,
            })),
          );
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load accounts",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleConnectAction = (key: React.Key) => {
    if (key === "oauth") {
      window.location.href = `${api.getApiBase()}/api/auth/github`;
    } else if (key === "token") {
      setTokenValue("");
      setTokenError(null);
      setTokenSuccess(null);
      setIsTokenModalOpen(true);
    } else if (key === "bitbucket") {
      setBitbucketEmail("");
      setBitbucketToken("");
      setBitbucketError(null);
      setTokenSuccess(null);
      setIsBitbucketModalOpen(true);
    }
  };

  const handleBitbucketSubmit = async () => {
    if (!bitbucketEmail.trim() || !bitbucketToken.trim()) {
      setBitbucketError("Enter your Atlassian account email and API token.");
      return;
    }

    setBitbucketSubmitting(true);
    setBitbucketError(null);
    setTokenSuccess(null);

    try {
      const account = await api.git.connectBitbucketApiToken(
        bitbucketEmail.trim(),
        bitbucketToken.trim(),
      );
      await loadAccounts();
      setTokenSuccess(`Connected as ${account.username}. Repositories synced.`);
      setBitbucketEmail("");
      setBitbucketToken("");
      setIsBitbucketModalOpen(false);
    } catch (err) {
      setBitbucketError(
        err instanceof Error ? err.message : "Failed to connect to Bitbucket",
      );
    } finally {
      setBitbucketSubmitting(false);
    }
  };

  const handleTokenSubmit = async () => {
    if (!tokenValue.trim()) {
      setTokenError("Please paste a personal access token.");
      return;
    }

    setTokenSubmitting(true);
    setTokenError(null);
    setTokenSuccess(null);

    try {
      const account = await api.git.connectGitHubToken(tokenValue.trim());
      await loadAccounts();
      setTokenSuccess(`Connected as ${account.username}. Repositories synced.`);
      setTokenValue("");
      setIsTokenModalOpen(false);
    } catch (err) {
      setTokenError(
        err instanceof Error ? err.message : "Failed to connect with token",
      );
    } finally {
      setTokenSubmitting(false);
    }
  };

  const toggleExpand = async (index: number) => {
    const item = accounts[index];

    if (!item.expanded && item.repositories.length === 0 && !item.loading) {
      setAccounts((prev) =>
        prev.map((a, i) =>
          i === index ? { ...a, loading: true, error: null, expanded: true } : a,
        ),
      );

      try {
        const repos = await api.git.getRepositories(item.account.id);
        setAccounts((prev) =>
          prev.map((a, i) =>
            i === index ? { ...a, repositories: repos, loading: false } : a,
          ),
        );
      } catch (err) {
        setAccounts((prev) =>
          prev.map((a, i) =>
            i === index
              ? {
                  ...a,
                  loading: false,
                  error:
                    err instanceof Error ? err.message : "Failed to load repos",
                }
              : a,
          ),
        );
      }
    } else {
      setAccounts((prev) =>
        prev.map((a, i) =>
          i === index ? { ...a, expanded: !a.expanded } : a,
        ),
      );
    }
  };

  const handleSync = async (index: number) => {
    const accountId = accounts[index].account.id;

    setAccounts((prev) =>
      prev.map((a, i) =>
        i === index ? { ...a, loading: true, error: null } : a,
      ),
    );

    try {
      const repos = await api.git.syncRepositories(accountId);
      setAccounts((prev) =>
        prev.map((a, i) =>
          i === index
            ? {
                ...a,
                repositories: repos,
                loading: false,
                account: { ...a.account, repositoryCount: repos.length },
              }
            : a,
        ),
      );
    } catch (err) {
      setAccounts((prev) =>
        prev.map((a, i) =>
          i === index
            ? {
                ...a,
                loading: false,
                error:
                  err instanceof Error ? err.message : "Sync failed",
              }
            : a,
        ),
      );
    }
  };

  const handleDisconnect = async (index: number) => {
    const account = accounts[index].account;
    if (
      !confirm(
        `Disconnect GitHub account "${account.username}"? All linked repositories will be removed.`,
      )
    ) {
      return;
    }

    try {
      await api.git.disconnectAccount(account.id);
      setAccounts((prev) => prev.filter((_, i) => i !== index));
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to disconnect",
      );
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">
            Repositories
          </h1>
          <p className="mt-1 text-sm text-muted">
            Connect a GitHub or Bitbucket account to access repositories.
          </p>
        </div>

        <Dropdown>
          <Button variant="primary" className="shrink-0">
            Connect Repository
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu onAction={handleConnectAction}>
              <Dropdown.Item id="oauth" textValue="Connect with GitHub OAuth">
                Connect with GitHub OAuth
              </Dropdown.Item>
              <Dropdown.Item
                id="token"
                textValue="Connect with a GitHub personal access token"
              >
                Connect with GitHub Token
              </Dropdown.Item>
              <Dropdown.Item
                id="bitbucket"
                textValue="Connect Bitbucket with an app password"
              >
                Connect Bitbucket
              </Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </header>

      {tokenSuccess && (
        <Alert status="success">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Account connected</Alert.Title>
            <Alert.Description>{tokenSuccess}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {toastMessage === "true" && (
        <Alert status="success">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>GitHub account connected</Alert.Title>
            <Alert.Description>
              Your repositories have been synced.
            </Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {errorParam && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>
              Connection failed: {decodeURIComponent(errorParam)}
            </Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {accounts.length === 0 ? (
        <Card className="p-8">
          <Card.Content className="flex flex-col items-center gap-3 text-center">
            <div className="rounded-full bg-surface-secondary p-3">
              <FolderIcon aria-hidden="true" className="size-6 text-muted" />
            </div>
            <Card.Title className="text-lg">No connected accounts</Card.Title>
            <Card.Description>
              Connect a GitHub or Bitbucket account to see your repositories
              here.
            </Card.Description>
          </Card.Content>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {accounts.map((item, index) => (
            <Card key={item.account.id} className="overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center gap-3 p-4 text-left hover:bg-surface-secondary transition-colors"
                onClick={() => toggleExpand(index)}
              >
                {item.account.avatarUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.account.avatarUrl}
                    alt=""
                    className="size-8 rounded-full"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {item.account.username}
                  </p>
                  <p className="text-xs text-muted">
                    {PROVIDER_LABELS[item.account.provider] ??
                      item.account.provider}{" "}
                    &middot;{" "}
                    {item.account.repositoryCount ?? 0}{" "}
                    {(item.account.repositoryCount ?? 0) === 1
                      ? "repository"
                      : "repositories"}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    className="h-8 w-8 min-w-0 p-0"
                    aria-label="Sync repositories"
                    onPress={() => handleSync(index)}
                  >
                    <ArrowPathIcon
                      aria-hidden="true"
                      className={`size-4 ${item.loading ? "animate-spin" : ""}`}
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 w-8 min-w-0 p-0 text-danger"
                    aria-label="Disconnect account"
                    onPress={() => handleDisconnect(index)}
                  >
                    <TrashIcon aria-hidden="true" className="size-4" />
                  </Button>
                  {item.expanded ? (
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="size-4 text-muted"
                    />
                  ) : (
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="size-4 text-muted"
                    />
                  )}
                </div>
              </button>

              {item.expanded && (
                <div className="border-t border-border">
                  {item.loading ? (
                    <div className="flex items-center justify-center py-6">
                      <Spinner size="sm" />
                    </div>
                  ) : item.error ? (
                    <div className="p-4">
                      <Alert status="danger">
                        <Alert.Indicator />
                        <Alert.Content>
                          <Alert.Description>{item.error}</Alert.Description>
                        </Alert.Content>
                      </Alert>
                    </div>
                  ) : item.repositories.length === 0 ? (
                    <p className="p-4 text-center text-sm text-muted">
                      No repositories found.
                    </p>
                  ) : (
                    <div className="flex flex-col">
                      {item.repositories.map((repo) => (
                        <a
                          key={repo.id}
                          href={repo.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-secondary"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                                <p className="min-w-0 truncate text-sm font-medium text-foreground">
                                {repo.fullName}
                              </p>
                              <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted">
                                <LockClosedIcon
                                  aria-hidden="true"
                                  className="size-3"
                                />
                                Private
                              </span>
                            </div>
                            {repo.description && (
                              <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                                {repo.description}
                              </p>
                            )}
                            <div className="mt-1 flex items-center gap-3 text-xs text-muted">
                              {repo.language && (
                                <span className="flex items-center gap-1">
                                  <span className="inline-block size-2 rounded-full bg-accent" />
                                  {repo.language}
                                </span>
                              )}
                              {repo.starsCount > 0 && (
                                <span className="flex items-center gap-0.5">
                                  <StarIcon
                                    aria-hidden="true"
                                    className="size-3"
                                  />
                                  {repo.starsCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal.Backdrop
        isOpen={isTokenModalOpen}
        onOpenChange={(open) => {
          setIsTokenModalOpen(open);
          if (!open) {
            setTokenError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <KeyIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Connect with a token</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                Create a GitHub personal access token, then paste it below.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <a
                href={TOKEN_CREATE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm transition-colors hover:bg-surface-secondary"
              >
                <span className="flex flex-col">
                  <span className="font-medium text-foreground">
                    Generate a token on GitHub
                  </span>
                  <span className="text-xs text-muted">
                    Opens with the <code>repo</code> and <code>read:user</code>{" "}
                    scopes pre-selected.
                  </span>
                </span>
                <ArrowTopRightOnSquareIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted"
                />
              </a>

              <TextField
                fullWidth
                name="token"
                type="password"
                value={tokenValue}
                onChange={setTokenValue}
                isInvalid={!!tokenError}
              >
                <Label>Personal access token</Label>
                <Input
                  placeholder="ghp_..."
                  className="border border-border"
                  autoComplete="off"
                />
                {tokenError && <FieldError>{tokenError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={tokenSubmitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={tokenSubmitting}
                onPress={handleTokenSubmit}
              >
                {tokenSubmitting ? "Connecting..." : "Connect"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      <Modal.Backdrop
        isOpen={isBitbucketModalOpen}
        onOpenChange={(open) => {
          setIsBitbucketModalOpen(open);
          if (!open) {
            setBitbucketError(null);
          }
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <KeyIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Connect Bitbucket</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                Bitbucket authenticates with a scoped Atlassian API token tied
                to your account email. Create one, then paste it below.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <a
                href={BITBUCKET_API_TOKEN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm transition-colors hover:bg-surface-secondary"
              >
                <span className="flex flex-col">
                  <span className="font-medium text-foreground">
                    Create an API token on your Atlassian account
                  </span>
                  <span className="text-xs text-muted">
                    Choose &ldquo;Create API token with scopes&rdquo;, pick
                    Bitbucket, then tick <code>read:account</code>,{" "}
                    <code>read:user:bitbucket</code>,{" "}
                    <code>read:workspace:bitbucket</code> and{" "}
                    <code>read:repository:bitbucket</code> &mdash; all four are
                    needed to list your repositories.
                  </span>
                </span>
                <ArrowTopRightOnSquareIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted"
                />
              </a>

              <TextField
                fullWidth
                name="bitbucketEmail"
                type="email"
                value={bitbucketEmail}
                onChange={setBitbucketEmail}
                isInvalid={!!bitbucketError}
              >
                <Label>Atlassian account email</Label>
                <Input
                  placeholder="you@example.com"
                  className="border border-border"
                  autoComplete="off"
                />
              </TextField>

              <TextField
                fullWidth
                name="bitbucketApiToken"
                type="password"
                value={bitbucketToken}
                onChange={setBitbucketToken}
                isInvalid={!!bitbucketError}
              >
                <Label>API token</Label>
                <Input
                  placeholder="ATATT..."
                  className="border border-border"
                  autoComplete="off"
                />
                {bitbucketError && <FieldError>{bitbucketError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button
                slot="close"
                variant="secondary"
                isDisabled={bitbucketSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={bitbucketSubmitting}
                onPress={handleBitbucketSubmit}
              >
                {bitbucketSubmitting ? "Connecting..." : "Connect"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
