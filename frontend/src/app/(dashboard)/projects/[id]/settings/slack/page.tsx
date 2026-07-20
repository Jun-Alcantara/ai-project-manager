"use client";

import { useState, useEffect } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Spinner,
} from "@heroui/react";
import {
  CheckCircleIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type SlackWorkspace } from "@/lib/api";

export default function ProjectSlackSettingsPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const projectId = params.id;

  const [workspaces, setWorkspaces] = useState<SlackWorkspace[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const connected = searchParams.get("connected");
  const teamName = searchParams.get("team");
  const errorParam = searchParams.get("error");

  useEffect(() => {
    (async () => {
      try {
        const data = await api.slack.getWorkspaces(projectId);
        setWorkspaces(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load workspaces");
      } finally {
        setIsLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDisconnect = async (workspaceId: string) => {
    try {
      await api.slack.disconnect(projectId, workspaceId);
      setWorkspaces((prev) => prev.filter((w) => w.id !== workspaceId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div>
      {connected === "true" && teamName && (
        <Alert status="success" className="mb-6">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Successfully connected to {teamName}!</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {errorParam && (
        <Alert status="danger" className="mb-6">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Failed to connect: {errorParam}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {error && (
        <Alert status="danger" className="mb-6">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{error}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      <Card>
        <Card.Header>
          <Card.Title>Slack Integration</Card.Title>
        </Card.Header>
        <Card.Content>
          {workspaces.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted">
                No Slack workspace connected to this project yet.
              </p>
              <p className="mt-1 text-xs text-muted">
                Connect a workspace to allow your team to @mention the bot
                and get AI-powered project assistance directly in Slack.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {workspaces.map((workspace) => (
                <div
                  key={workspace.id}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#4A154B] text-lg font-bold text-white">
                      {workspace.teamName.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {workspace.teamName}
                      </p>
                      <p className="flex items-center gap-1 text-xs text-muted">
                        <CheckCircleIcon className="size-3 text-success" />
                        Connected
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    className="text-muted hover:text-foreground"
                    size="sm"
                    onPress={() => handleDisconnect(workspace.id)}
                  >
                    <TrashIcon className="size-4" />
                    Disconnect
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-6 flex items-center gap-3">
            <a
              href={api.slack.getAuthUrl(projectId)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#4A154B] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#3D0F3E]"
            >
              <svg
                aria-hidden="true"
                className="size-4"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zM18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.528 2.528 0 0 1-2.521-2.521V2.522A2.528 2.528 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zM15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.528 2.528 0 0 1-2.521-2.522v-2.522h2.521zM15.165 17.688a2.528 2.528 0 0 1-2.521-2.523 2.528 2.528 0 0 1 2.521-2.521h6.313A2.528 2.528 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z" />
              </svg>
              Add to Slack
            </a>
            {workspaces.length > 0 && (
              <span className="text-xs text-muted">
                Connect another workspace
              </span>
            )}
          </div>

          <div className="mt-6 rounded-lg border border-border bg-surface p-4">
            <h3 className="text-sm font-medium text-foreground">
              How it works
            </h3>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-muted">
              <li>Click &quot;Add to Slack&quot; to connect a Slack workspace to this project.</li>
              <li>The bot is installed into that workspace automatically.</li>
              <li>
                In any channel, type <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-mono">@your-bot-name</code> and
                ask a question about this project.
              </li>
              <li>
                The AI responds in Slack using the Slack Assistant agent,
                formatted in Slack mrkdwn.
              </li>
              <li>
                All conversations are saved and viewable in this project&apos;s Chat page.
              </li>
            </ul>
          </div>
        </Card.Content>
      </Card>
    </div>
  );
}
