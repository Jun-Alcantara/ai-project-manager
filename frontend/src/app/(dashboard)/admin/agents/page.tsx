"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Card, Spinner, Chip } from "@heroui/react";
import {
  CpuChipIcon,
  GlobeAltIcon,
  PuzzlePieceIcon,
} from "@heroicons/react/24/outline";
import { api, type Agent } from "@/lib/api";

export default function AdminAgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.agents
      .list()
      .then(setAgents)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load agents"),
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4">
        <p className="text-danger">{error}</p>
      </div>
    );
  }

  const globalAgents = agents.filter((a) => a.projectId === null);
  const projectAgents = agents.filter((a) => a.projectId !== null);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">Agents</h1>
        <p className="mt-1 text-sm text-muted">
          All AI agents available across projects. Built-in agents are shared globally;
          custom agents are scoped to a specific project.
        </p>
      </header>

      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-medium text-foreground">
          Global Agents
        </h2>
        {globalAgents.length === 0 ? (
          <p className="text-sm text-muted">No global agents found.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {globalAgents.map((agent) => (
              <AgentCard key={agent.id} agent={agent} />
            ))}
          </div>
        )}
      </section>

      {projectAgents.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-medium text-foreground">
            Project-Scoped Agents
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {projectAgents.map((agent) => (
              <AgentCard key={agent.id} agent={agent} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function AgentCard({ agent }: { agent: Agent }) {
  return (
    <Card className="p-5">
      <Card.Header className="flex flex-col items-start gap-2">
        <div className="flex items-center gap-2">
          <CpuChipIcon className="h-5 w-5 text-muted" />
          <Card.Title className="text-base">{agent.name}</Card.Title>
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
              Project
            </Chip>
          )}
          {agent.model && (
            <Chip size="sm" variant="secondary">
              {agent.model}
            </Chip>
          )}
        </div>
      </Card.Header>
      <Card.Content className="flex flex-col gap-3">
        <p className="text-sm text-muted">{agent.description}</p>
        {agent.toolNames.length > 0 && (
          <div>
            <p className="text-xs font-medium text-foreground mb-1.5">Tools</p>
            <div className="flex flex-wrap gap-1.5">
              {agent.toolNames.map((tool) => (
                <Chip key={tool} size="sm" variant="secondary">
                  {tool}
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div className="pt-2">
          <Link
            href={`/admin/agents/${agent.id}`}
            className="inline-flex items-center gap-1 rounded-lg border border-default-200 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-default-100 transition-colors"
          >
            View details
          </Link>
        </div>
      </Card.Content>
    </Card>
  );
}
