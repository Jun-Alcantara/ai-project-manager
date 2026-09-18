"use client";

import { useState, useEffect } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Input,
  Label,
  Spinner,
  Switch,
  TextField,
} from "@heroui/react";
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type SlackNotificationStatus,
  type SlackWorkspace,
} from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

export default function ProjectSlackSettingsPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const projectId = params.id;
  const { user } = useAuth();

  // Connecting and disconnecting are Super Admin only — the same rule the
  // backend enforces, so hiding them here only removes dead controls rather
  // than being the thing that protects them. Notification settings are not
  // gated: they are each person's own.
  const isSuperAdmin = user?.isSuperAdmin ?? false;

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

  // Everyone else gets status and usage only. The OAuth result banners are
  // deliberately absent from this branch — a non-admin never starts that flow.
  if (!isSuperAdmin) {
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
        <SlackStatusCard workspaces={workspaces} />
        {workspaces.length > 0 && (
          <SlackNotificationCard projectId={projectId} />
        )}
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

      {workspaces.length > 0 && <SlackNotificationCard projectId={projectId} />}
    </div>
  );
}

/**
 * What everyone who is not a Super Admin sees.
 *
 * Status and usage only: whether the bot is live and how to talk to it. No
 * connect or disconnect controls, because those routes now refuse a
 * non-Super-Admin caller anyway and a button that always 403s is worse than
 * no button.
 */
function SlackStatusCard({ workspaces }: { workspaces: SlackWorkspace[] }) {
  const active = workspaces.filter((w) => w.isActive);

  return (
    <Card>
      <Card.Header>
        <Card.Title>Slack</Card.Title>
        <Card.Description>
          Only a Super Admin can change this project&apos;s Slack connection.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        {active.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-muted">
              No Slack workspace is connected to this project.
            </p>
            <p className="mt-1 text-xs text-muted">
              Ask a Super Admin to connect one before you can reach the bot from
              Slack.
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              {active.map((workspace) => (
                <div
                  key={workspace.id}
                  className="flex items-center gap-3 rounded-lg border border-border bg-surface-secondary/50 p-4"
                >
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
              ))}
            </div>

            <div className="mt-6 rounded-lg border border-border bg-surface p-4">
              <h3 className="text-sm font-medium text-foreground">
                Using the bot
              </h3>
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-muted">
                <li>
                  In any channel, type <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-mono">@your-bot-name</code> and
                  ask a question about this project.
                </li>
                <li>
                  The AI responds in Slack using the Slack Assistant agent,
                  formatted in Slack mrkdwn.
                </li>
                <li>
                  A conversation ends after 10 minutes of quiet, or straight
                  away with <code className="rounded bg-surface-secondary px-1 py-0.5 text-[11px] font-mono">/aijoe endconversation</code>.
                </li>
                <li>
                  All conversations are saved and viewable in this project&apos;s Chat page.
                </li>
              </ul>
            </div>
          </>
        )}
      </Card.Content>
    </Card>
  );
}

/**
 * The signed-in person's own Slack delivery settings — shown to every role.
 *
 * Five states, each with one thing to do (or nothing):
 * - `matched`    their login email is a Slack account here; toggle only
 * - `linked`     they proved control of a different Slack account; toggle + unlink
 * - `unmatched`  Slack says that email is not here; offer the verify-by-code flow
 * - `unavailable` the bot token predates `users:read.email`, so nothing can be
 *                checked at all — this is a Super Admin's job, not theirs, and
 *                is why it is not folded into `unmatched`
 * - `no_workspace` nothing connected; the parent does not render this card
 */
function SlackNotificationCard({ projectId }: { projectId: string }) {
  const [status, setStatus] = useState<SlackNotificationStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Manual-link flow. `sentTo` non-null means a code is in that person's DMs
  // and we are waiting for them to paste it back.
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<{
    slackUserName: string;
    teamName: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api.slack.getNotificationStatus(projectId);
        if (!cancelled) setStatus(data);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load Slack settings",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  /** Every mutation returns the fresh status, so the card never guesses. */
  const run = async (action: () => Promise<SlackNotificationStatus>) => {
    setIsBusy(true);
    setError(null);
    try {
      setStatus(await action());
      setSentTo(null);
      setCode("");
      setEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendCode = async () => {
    setIsBusy(true);
    setError(null);
    try {
      setSentTo(await api.slack.sendSlackVerificationCode(projectId, email));
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the code");
    } finally {
      setIsBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Card className="mt-6">
        <Card.Content className="flex justify-center py-10">
          <Spinner />
        </Card.Content>
      </Card>
    );
  }

  return (
    <Card className="mt-6">
      <Card.Header>
        <Card.Title>Slack Notification</Card.Title>
        <Card.Description>
          Where this project sends you a Slack DM when someone mentions you,
          gives you a card, or moves one you are assigned to.
        </Card.Description>
      </Card.Header>
      <Card.Content className="space-y-4">
        {error && (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{error}</Alert.Title>
            </Alert.Content>
          </Alert>
        )}

        {status?.state === "unavailable" && (
          <div className="flex gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
            <ExclamationTriangleIcon className="size-5 shrink-0 text-warning" />
            <div>
              <p className="text-sm font-medium text-foreground">
                Slack accounts can&apos;t be checked yet
              </p>
              <p className="mt-1 text-xs text-muted">
                {status.teamNames.join(", ")}{" "}
                was connected before this app
                asked Slack for permission to read email addresses. A Super
                Admin needs to click &quot;Add to Slack&quot; once to
                reconnect — then this section can match you automatically.
              </p>
            </div>
          </div>
        )}

        {(status?.state === "matched" || status?.state === "linked") && (
          <>
            <div className="flex gap-3 rounded-lg border border-success/40 bg-success/5 p-4">
              <CheckCircleIcon className="size-5 shrink-0 text-success" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {status.dmEnabled
                    ? "You'll get Slack DMs for mentions and your cards"
                    : "Slack DMs are turned off"}
                </p>
                <p className="mt-1 break-words text-xs text-muted">
                  {status.state === "matched"
                    ? `Matched automatically to ${status.slackUserName} — your account email ${status.accountEmail} is a Slack account in ${status.teamNames.join(", ")}.`
                    : `Verified as ${status.slackUserName} (${status.slackEmail}).`}
                </p>
              </div>
            </div>

            <Switch
              isSelected={status.dmEnabled}
              isDisabled={isBusy}
              onChange={(isSelected) =>
                run(() =>
                  api.slack.setNotificationPreference(projectId, isSelected),
                )
              }
            >
              <Switch.Content>
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className={isBusy ? "opacity-50" : ""}>
                  Notify me by Slack DM about mentions, assignments and status
                  changes
                </span>
              </Switch.Content>
            </Switch>

            {status.state === "linked" && (
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted hover:text-foreground"
                  isDisabled={isBusy}
                  onPress={() =>
                    run(() => api.slack.unlinkSlackAccount(projectId))
                  }
                >
                  <TrashIcon className="size-4" />
                  Unlink this Slack account
                </Button>
                <p className="mt-1 text-xs text-muted">
                  Unlinking falls back to matching your account email.
                </p>
              </div>
            )}
          </>
        )}

        {status?.state === "unmatched" && (
          <>
            <div className="flex gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
              <ExclamationTriangleIcon className="size-5 shrink-0 text-warning" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  No Slack account matches your email
                </p>
                <p className="mt-1 break-words text-xs text-muted">
                  Nobody in {status.teamNames.join(", ")} uses{" "}
                  {status.accountEmail}. Enter the email you sign in to Slack
                  with and we&apos;ll DM a code to that account to confirm
                  it&apos;s yours.
                </p>
              </div>
            </div>

            {!sentTo ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <TextField
                  value={email}
                  onChange={setEmail}
                  type="email"
                  className="sm:max-w-xs sm:flex-1"
                  isDisabled={isBusy}
                >
                  <Label>Your Slack email</Label>
                  <Input
                    placeholder="you@company.com"
                    className="border border-border"
                  />
                </TextField>
                <Button
                  variant="primary"
                  isDisabled={isBusy || email.trim().length === 0}
                  isPending={isBusy}
                  onPress={handleSendCode}
                >
                  Send code
                </Button>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-border bg-surface-secondary/50 p-4">
                <p className="text-sm text-foreground">
                  Code sent to {sentTo.slackUserName} in {sentTo.teamName}.
                </p>
                <p className="text-xs text-muted">
                  Open Slack, find the DM from the bot, and paste the 6-digit
                  code here. It expires in 10 minutes.
                </p>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <TextField
                    value={code}
                    onChange={setCode}
                    className="sm:w-40"
                    isDisabled={isBusy}
                  >
                    <Label>Code</Label>
                    <Input
                      placeholder="123456"
                      inputMode="numeric"
                      maxLength={6}
                      className="border border-border font-mono tracking-widest"
                    />
                  </TextField>
                  <Button
                    variant="primary"
                    isDisabled={isBusy || code.trim().length !== 6}
                    isPending={isBusy}
                    onPress={() =>
                      run(() =>
                        api.slack.confirmSlackVerificationCode(projectId, code),
                      )
                    }
                  >
                    Verify
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted hover:text-foreground"
                    isDisabled={isBusy}
                    onPress={() => {
                      setSentTo(null);
                      setCode("");
                    }}
                  >
                    Use a different email
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card.Content>
    </Card>
  );
}
