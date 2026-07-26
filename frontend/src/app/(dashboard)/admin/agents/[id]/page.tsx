"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Card, Chip, Spinner, Switch } from "@heroui/react";
import {
  ArrowLeftIcon,
  GlobeAltIcon,
  PuzzlePieceIcon,
} from "@heroicons/react/24/outline";
import { api, type Agent } from "@/lib/api";

export default function AgentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);

  useEffect(() => {
    api.agents
      .get(id)
      .then(setAgent)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load agent"),
      )
      .finally(() => setLoading(false));
  }, [id]);

  const handleToggleDebugLogging = useCallback(
    async (enabled: boolean) => {
      setToggling(true);
      try {
        const updated = await api.agents.toggleDebugLogging(id, enabled);
        setAgent(updated);
    } catch {
      // Revert on error — reload from server
        const current = await api.agents.get(id);
        setAgent(current);
      } finally {
        setToggling(false);
      }
    },
    [id],
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !agent) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4">
        <p className="text-danger">{error || "Agent not found"}</p>
        <Link
          href="/admin/agents"
          className="inline-flex items-center gap-1 rounded-lg border border-default-200 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-default-100 transition-colors"
        >
          Back to agents
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <Link
          href="/admin/agents"
          className="inline-flex items-center justify-center rounded-lg p-1.5 text-muted hover:text-foreground hover:bg-default-100 transition-colors"
        >
          <ArrowLeftIcon className="h-5 w-5" />
        </Link>
        <h1 className="text-2xl font-semibold text-foreground">{agent.name}</h1>
      </div>

      <div className="flex items-center gap-2">
        <Chip size="sm" variant={agent.isBuiltIn ? "primary" : "secondary"}>
          {agent.isBuiltIn ? "Built-in" : "Custom"}
        </Chip>
        {agent.projectId === null ? (
          <Chip size="sm" variant="secondary">
            <GlobeAltIcon className="h-3 w-3" />
            Global
          </Chip>
        ) : (
          <Chip size="sm" variant="secondary">
            <PuzzlePieceIcon className="h-3 w-3" />
            Project: {agent.projectId}
          </Chip>
        )}
      </div>

      <p className="text-sm text-muted">{agent.description}</p>

      <Card className="p-5">
        <Card.Header>
          <Card.Title className="text-base">Debug Logging</Card.Title>
          <Card.Description className="text-sm text-muted">
            When enabled, every tool call, its input, output, and duration are
            saved for debugging. When disabled, only the conversation history
            (user/assistant messages) is kept.
          </Card.Description>
        </Card.Header>
        <Card.Content>
          <Switch
            isSelected={agent.isDebugLogging}
            onChange={handleToggleDebugLogging}
            isDisabled={toggling}
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              <span className={toggling ? "opacity-50" : ""}>
                {agent.isDebugLogging
                  ? "Detailed logging is on"
                  : "Detailed logging is off"}
              </span>
            </Switch.Content>
          </Switch>
        </Card.Content>
      </Card>

      <Card className="p-5">
        <Card.Header>
          <Card.Title className="text-base">System Prompt</Card.Title>
        </Card.Header>
        <Card.Content>
          <pre className="whitespace-pre-wrap text-sm text-foreground font-mono bg-default-100 dark:bg-default-50 p-4 rounded-lg max-h-[600px] overflow-auto">
            {agent.systemPromptTemplate}
          </pre>
        </Card.Content>
      </Card>

      <Card className="p-5">
        <Card.Header>
          <Card.Title className="text-base">Tools</Card.Title>
        </Card.Header>
        <Card.Content>
          {agent.toolNames.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {agent.toolNames.map((tool) => (
                <Chip key={tool} size="sm" variant="secondary">
                  {tool}
                </Chip>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">No tools assigned to this agent.</p>
          )}
        </Card.Content>
      </Card>

      <Card className="p-5">
        <Card.Header>
          <Card.Title className="text-base">Metadata</Card.Title>
        </Card.Header>
        <Card.Content>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <span className="text-muted">ID</span>
            <code className="text-foreground">{agent.id}</code>
            <span className="text-muted">Type</span>
            <span className="text-foreground">
              {agent.isBuiltIn ? "Built-in" : "Custom"}
            </span>
            <span className="text-muted">Scope</span>
            <span className="text-foreground">
              {agent.projectId === null ? "Global" : `Project: ${agent.projectId}`}
            </span>
            <span className="text-muted">Tools</span>
            <span className="text-foreground">{agent.toolNames.length}</span>
            <span className="text-muted">Debug Logging</span>
            <span className="text-foreground">
              {agent.isDebugLogging ? "On" : "Off"}
            </span>
            <span className="text-muted">Model</span>
            <span className="text-foreground">
              {agent.model ?? "Default"}
            </span>
          </div>
        </Card.Content>
      </Card>
    </div>
  );
}
