"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Alert, Button, Card, Input, Spinner } from "@heroui/react";
import {
  CheckCircleIcon,
  ClipboardIcon,
  ComputerDesktopIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type AccountToken, type WorkspaceLink } from "@/lib/api";

interface ProjectToken {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString() : null;
}

export default function ProjectAgentConnectionPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [accountTokens, setAccountTokens] = useState<AccountToken[]>([]);
  const [projectTokens, setProjectTokens] = useState<ProjectToken[]>([]);
  const [links, setLinks] = useState<WorkspaceLink[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newTokenName, setNewTokenName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const [account, project, workspaces] = await Promise.all([
        api.projects.mcp.getAccountTokens(),
        api.projects.mcp.getTokens(projectId),
        api.projects.mcp.getWorkspaceLinks(projectId),
      ]);
      setAccountTokens(account);
      setProjectTokens(project);
      setLinks(workspaces);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load MCP settings");
    } finally {
      setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateToken() {
    if (!newTokenName.trim()) return;
    setIsCreating(true);
    setError(null);
    try {
      const result = await api.projects.mcp.createAccountToken(newTokenName.trim());
      setCreatedToken(result.token);
      setNewTokenName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create token");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRevokeAccountToken(tokenId: string) {
    try {
      await api.projects.mcp.revokeAccountToken(tokenId);
      setAccountTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke token");
    }
  }

  async function handleRevokeProjectToken(tokenId: string) {
    try {
      await api.projects.mcp.revokeToken(projectId, tokenId);
      setProjectTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke token");
    }
  }

  async function handleRemoveLink(linkId: string) {
    try {
      await api.projects.mcp.removeWorkspaceLink(projectId, linkId);
      setLinks((prev) => prev.filter((l) => l.id !== linkId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove directory");
    }
  }

  async function handleCopy() {
    if (!createdToken) return;
    await navigator.clipboard.writeText(createdToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  /** For agents other than the plugin, which are configured by hand. */
  function getConfigSnippet(token: string, agent: "opencode" | "codex") {
    const url = `${API_BASE}/api/mcp/sse`;
    const header = { Authorization: `Bearer ${token}` };

    return agent === "opencode"
      ? JSON.stringify(
          { mcp: { "ai-project-manager": { type: "remote", url, headers: header, enabled: true } } },
          null,
          2,
        )
      : `mcp_servers:\n  ai-project-manager:\n    type: sse\n    url: ${url}\n    headers:\n      Authorization: Bearer ${token}`;
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">
          Agent Connection
        </h1>
        <p className="mt-1 text-sm text-muted">
          Point your own coding agent at this project. Everything here is yours
          alone — your tokens, your machines — so you can set it up without
          anyone granting you access to the project settings.
        </p>
      </header>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{error}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {createdToken && (
        <Card className="border-success bg-success-50 dark:bg-success-950">
          <Card.Header>
            <Card.Title>Token created</Card.Title>
          </Card.Header>
          <Card.Content className="space-y-4">
            <p className="text-sm text-muted">
              Copy it now — it won&apos;t be shown again. Treat it like a
              password: never paste it into a chat with an agent.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-lg border border-border bg-surface-secondary p-3 font-mono text-sm break-all">
                {createdToken}
              </code>
              <Button variant="ghost" size="sm" onPress={handleCopy}>
                <ClipboardIcon className="size-4" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>

            <div>
              <p className="mb-2 text-sm font-medium text-foreground">
                Claude Code plugin
              </p>
              <p className="mb-2 text-xs text-muted">
                In a terminal, run <code>/plugin</code> → AI Project Manager and
                paste it. Where <code>/plugin</code> isn&apos;t available (the
                desktop app), write it to a file instead:
              </p>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface-secondary p-3 font-mono text-[11px]">
                {`mkdir -p ~/.ai-project-manager\nprintf %s '${createdToken}' > ~/.ai-project-manager/token\nchmod 600 ~/.ai-project-manager/token`}
              </pre>
              <p className="mt-2 text-xs text-muted">
                Then run <code>/thedevelofurr:setup</code> in your project
                directory and pick a project by name.
              </p>
            </div>

            <div className="space-y-3">
              <p className="text-sm font-medium text-foreground">Other agents</p>
              <div>
                <p className="mb-1 text-xs font-medium text-foreground">OpenCode</p>
                <pre className="overflow-x-auto rounded-lg border border-border bg-surface-secondary p-3 font-mono text-[11px]">
                  {getConfigSnippet(createdToken, "opencode")}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-foreground">Codex (OpenAI)</p>
                <pre className="overflow-x-auto rounded-lg border border-border bg-surface-secondary p-3 font-mono text-[11px]">
                  {getConfigSnippet(createdToken, "codex")}
                </pre>
              </div>
            </div>

            <Button variant="ghost" size="sm" onPress={() => setCreatedToken(null)}>
              Dismiss
            </Button>
          </Card.Content>
        </Card>
      )}

      <Card>
        <Card.Header>
          <Card.Title>Account tokens</Card.Title>
        </Card.Header>
        <Card.Content>
          <p className="mb-4 text-sm text-muted">
            One token reaches every project you belong to — you pick the project
            by name from your editor, with no ID to copy. Create one per machine
            so you can revoke a single laptop without disturbing the others.
          </p>

          {accountTokens.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted">No account tokens yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {accountTokens.map((token) => (
                <div
                  key={token.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <span className="font-mono text-[10px]">
                        {token.tokenPrefix}
                      </span>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {token.name}
                      </p>
                      <p className="flex items-center gap-1 text-xs text-muted">
                        <CheckCircleIcon className="size-3 text-success" />
                        Active
                        {token.lastUsedAt
                          ? ` — last used ${formatDate(token.lastUsedAt)}`
                          : " — never used"}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    className="text-muted hover:text-foreground"
                    size="sm"
                    onPress={() => handleRevokeAccountToken(token.id)}
                  >
                    <TrashIcon className="size-4" />
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-6 flex items-end gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-sm font-medium text-foreground">
                Token name
              </label>
              <Input
                placeholder="e.g. Work laptop"
                value={newTokenName}
                onChange={(e) => setNewTokenName(e.target.value)}
                className="border border-border"
              />
            </div>
            <Button
              variant="primary"
              onPress={handleCreateToken}
              isPending={isCreating}
              isDisabled={!newTokenName.trim()}
            >
              <PlusIcon className="size-4" />
              Create token
            </Button>
          </div>
        </Card.Content>
      </Card>

      <Card>
        <Card.Header>
          <Card.Title>Connected directories</Card.Title>
        </Card.Header>
        <Card.Content>
          <p className="mb-4 text-sm text-muted">
            Working directories linked to this project. The path is stored on the
            server so the link survives restarts and new machines — the same
            repository checked out twice appears twice, which is expected.
            Removing an entry only unlinks it; nothing in the project changes.
          </p>

          {links.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted">
                No directories are linked to this project yet.
              </p>
              <p className="mt-1 text-xs text-muted">
                Run <code>/thedevelofurr:setup</code> in a project directory to
                link one.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {links.map((link) => (
                <div
                  key={link.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <ComputerDesktopIcon className="size-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm text-foreground">
                        {link.workspacePath}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {[
                          link.hostLabel,
                          link.gitRemote,
                          link.isMine ? "you" : link.userEmail,
                          link.lastSeenAt
                            ? `last seen ${formatDate(link.lastSeenAt)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    className="text-muted hover:text-foreground"
                    size="sm"
                    onPress={() => handleRemoveLink(link.id)}
                  >
                    <TrashIcon className="size-4" />
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card.Content>
      </Card>

      {projectTokens.length > 0 && (
        <Card>
          <Card.Header>
            <Card.Title>Project tokens (deprecated)</Card.Title>
          </Card.Header>
          <Card.Content>
            <p className="mb-4 text-sm text-muted">
              These are pinned to this project only. They still work, but an
              account token replaces them and avoids the &quot;valid token,
              wrong project&quot; dead end. Create an account token above, then
              revoke these.
            </p>
            <div className="space-y-3">
              {projectTokens.map((token) => (
                <div
                  key={token.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {token.name}
                    </p>
                    <p className="font-mono text-xs text-muted">
                      {token.tokenPrefix}
                      {token.lastUsedAt
                        ? ` · last used ${formatDate(token.lastUsedAt)}`
                        : " · never used"}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    className="text-muted hover:text-foreground"
                    size="sm"
                    onPress={() => handleRevokeProjectToken(token.id)}
                  >
                    <TrashIcon className="size-4" />
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
