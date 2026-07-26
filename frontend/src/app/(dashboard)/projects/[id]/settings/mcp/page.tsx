"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Input,
  Spinner,
} from "@heroui/react";
import {
  CheckCircleIcon,
  ClipboardIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api } from "@/lib/api";

interface McpToken {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export default function ProjectMcpSettingsPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newTokenName, setNewTokenName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    loadTokens();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadTokens() {
    try {
      const data = await api.projects.mcp.getTokens(projectId);
      setTokens(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tokens");
    } finally {
      setIsLoading(false);
    }
  }

  async function handleCreateToken() {
    if (!newTokenName.trim()) return;
    setIsCreating(true);
    setError(null);
    try {
      const result = await api.projects.mcp.createToken(
        projectId,
        newTokenName.trim(),
      );
      setCreatedToken(result.token);
      setNewTokenName("");
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create token");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    try {
      await api.projects.mcp.revokeToken(projectId, tokenId);
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke token");
    }
  }

  async function handleCopy() {
    if (!createdToken) return;
    await navigator.clipboard.writeText(createdToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function getConfigSnippet(token: string, agent: "claude" | "opencode" | "codex") {
    const url = `${API_BASE}/api/projects/${projectId}/mcp/sse`;
    const header = { Authorization: `Bearer ${token}` };

    switch (agent) {
      case "claude":
        return JSON.stringify(
          { mcpServers: { "ai-project-manager": { type: "url", url, headers: header } } },
          null, 2,
        );
      case "opencode":
        return JSON.stringify(
          { mcp: { "ai-project-manager": { type: "remote", url, headers: header, enabled: true } } },
          null, 2,
        );
      case "codex":
        return `mcp_servers:\n  ai-project-manager:\n    type: sse\n    url: ${url}\n    headers:\n      Authorization: Bearer ${token}`;
    }
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div>
      {error && (
        <Alert status="danger" className="mb-6">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{error}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {createdToken && (
        <Card className="mb-6 border-success bg-success-50 dark:bg-success-950">
          <Card.Header>
            <Card.Title>Token Created</Card.Title>
          </Card.Header>
          <Card.Content className="space-y-4">
            <p className="text-sm text-muted">
              Copy this token now — it won&apos;t be shown again.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-lg border border-border bg-surface-secondary p-3 font-mono text-sm break-all">
                {createdToken}
              </code>
              <Button
                variant="ghost"
                size="sm"
                onPress={handleCopy}
              >
                <ClipboardIcon className="size-4" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium text-foreground">
                MCP Config Snippet
              </p>
              <p className="mb-2 text-xs text-muted">
                Paste this into your agent&apos;s MCP configuration:
              </p>
              <div className="space-y-3">
                <div>
                  <p className="mb-1 text-xs font-medium text-foreground">Claude Code</p>
                  <pre className="overflow-x-auto rounded-lg border border-border bg-surface-secondary p-3 font-mono text-[11px]">
                    {getConfigSnippet(createdToken, "claude")}
                  </pre>
                </div>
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
            </div>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => setCreatedToken(null)}
            >
              Dismiss
            </Button>
          </Card.Content>
        </Card>
      )}

      <Card>
        <Card.Header>
          <Card.Title>MCP Tokens</Card.Title>
        </Card.Header>
        <Card.Content>
          {tokens.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted">
                No MCP tokens created for this project yet.
              </p>
              <p className="mt-1 text-xs text-muted">
                Generate a token to connect your local coding agents (Claude
                Code, OpenCode, Codex) to this project via MCP.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {tokens.map((token) => (
                <div
                  key={token.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <span className="font-mono text-xs">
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
                        {token.lastUsedAt && (
                          <>
                            {" "}
                            — last used{" "}
                            {new Date(token.lastUsedAt).toLocaleDateString()}
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    className="text-muted hover:text-foreground"
                    size="sm"
                    onPress={() => handleRevokeToken(token.id)}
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
                placeholder="e.g. My Laptop"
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
              Generate Token
            </Button>
          </div>

          <div className="mt-6 rounded-lg border border-border bg-surface p-4">
            <h3 className="text-sm font-medium text-foreground">
              How to connect
            </h3>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-muted">
              <li>
                Generate a token above — you&apos;ll see the raw token and a
                config snippet once.
              </li>
              <li>
                Paste the config snippet into your agent&apos;s MCP settings:
              </li>
            </ul>
            <div className="mt-3 space-y-2">
              <div className="rounded-lg border border-border bg-surface-secondary p-3">
                <p className="mb-1 text-xs font-medium text-foreground">
                  Claude Code
                </p>
                <code className="text-[11px] text-muted">
                  ~/.claude.json → mcpServers
                </code>
              </div>
              <div className="rounded-lg border border-border bg-surface-secondary p-3">
                <p className="mb-1 text-xs font-medium text-foreground">
                  OpenCode
                </p>
                <code className="text-[11px] text-muted">
                  opencode.json → mcp
                </code>
              </div>
              <div className="rounded-lg border border-border bg-surface-secondary p-3">
                <p className="mb-1 text-xs font-medium text-foreground">
                  Codex (OpenAI)
                </p>
                <code className="text-[11px] text-muted">
                  ~/.codex/config.yaml → mcp_servers
                </code>
              </div>
            </div>
          </div>
        </Card.Content>
      </Card>
    </div>
  );
}
