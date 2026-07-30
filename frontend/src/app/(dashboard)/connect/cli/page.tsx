"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Button, Card, Input, Spinner } from "@heroui/react";
import {
  CheckCircleIcon,
  CommandLineIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { api, type DeviceAuthRequest } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

type Outcome = "approved" | "denied" | null;

function ApproveCliContent() {
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const [code, setCode] = useState(searchParams.get("code")?.toUpperCase() ?? "");
  const [details, setDetails] = useState<DeviceAuthRequest | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(searchParams.get("code")));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const lookup = useCallback(async (value: string) => {
    const normalized = value.trim().toUpperCase();
    if (!normalized) return;
    setIsLoading(true);
    setError(null);
    try {
      setDetails(await api.projects.mcp.describeDeviceRequest(normalized));
    } catch (err) {
      setDetails(null);
      setError(
        err instanceof Error
          ? err.message
          : "That code isn't valid. It may have expired — start setup again.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const fromUrl = searchParams.get("code");
    if (fromUrl) void lookup(fromUrl);
  }, [searchParams, lookup]);

  async function handleApprove() {
    if (!details) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await api.projects.mcp.approveDeviceRequest(details.userCode);
      setOutcome("approved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve this request");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDeny() {
    if (!details) return;
    setIsSubmitting(true);
    try {
      await api.projects.mcp.denyDeviceRequest(details.userCode);
      setOutcome("denied");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not deny this request");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (outcome === "approved") {
    return (
      <Card className="mx-auto max-w-lg">
        <Card.Content className="space-y-3 py-10 text-center">
          <CheckCircleIcon className="mx-auto size-12 text-success" />
          <h1 className="text-lg font-semibold text-foreground">Approved</h1>
          <p className="text-sm text-muted">
            Your editor is connected. You can close this tab and go back to it —
            no token to copy.
          </p>
        </Card.Content>
      </Card>
    );
  }

  if (outcome === "denied") {
    return (
      <Card className="mx-auto max-w-lg">
        <Card.Content className="space-y-3 py-10 text-center">
          <h1 className="text-lg font-semibold text-foreground">Request denied</h1>
          <p className="text-sm text-muted">
            Nothing was granted. If this wasn&apos;t you, no action is needed —
            the request expires on its own.
          </p>
        </Card.Content>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div className="text-center">
        <ShieldCheckIcon className="mx-auto size-10 text-primary" />
        <h1 className="mt-3 text-xl font-semibold text-foreground">
          Connect your editor
        </h1>
        <p className="mt-1 text-sm text-muted">
          Approving creates an access token and sends it straight to the editor
          that asked for it. It is never shown to you, so it can&apos;t end up in
          a chat or a screenshot.
        </p>
      </div>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{error}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : details ? (
        <Card>
          <Card.Header>
            <Card.Title>Approve this request?</Card.Title>
          </Card.Header>
          <Card.Content className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-border bg-surface-secondary/50 p-4">
              <CommandLineIcon className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1 text-sm">
                <p className="font-medium text-foreground">
                  {details.clientLabel ?? "A command-line client"}
                </p>
                {details.hostLabel && (
                  <p className="text-muted">
                    Machine: <span className="font-mono">{details.hostLabel}</span>
                  </p>
                )}
                {details.workspacePath && (
                  <p className="truncate text-muted">
                    Directory:{" "}
                    <span className="font-mono">{details.workspacePath}</span>
                  </p>
                )}
                <p className="font-mono text-xs text-muted">
                  Code {details.userCode}
                </p>
              </div>
            </div>

            <p className="text-sm text-muted">
              It will act as{" "}
              <span className="font-medium text-foreground">
                {user?.email ?? "you"}
              </span>{" "}
              and can reach every project you belong to. Revoke it any time under
              a project&apos;s <strong>Settings → MCP → Account tokens</strong>.
            </p>

            <p className="text-xs text-muted">
              If you didn&apos;t just start setup on that machine, deny this.
            </p>

            <div className="flex gap-3">
              <Button
                variant="primary"
                onPress={handleApprove}
                isPending={isSubmitting}
              >
                Approve
              </Button>
              <Button variant="outline" onPress={handleDeny} isDisabled={isSubmitting}>
                Deny
              </Button>
            </div>
          </Card.Content>
        </Card>
      ) : (
        <Card>
          <Card.Header>
            <Card.Title>Enter the code</Card.Title>
          </Card.Header>
          <Card.Content className="space-y-4">
            <p className="text-sm text-muted">
              Your editor showed a code like <span className="font-mono">ABCD-2345</span>.
            </p>
            <Input
              placeholder="ABCD-2345"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className="border border-border font-mono"
            />
            <Button
              variant="primary"
              onPress={() => void lookup(code)}
              isDisabled={!code.trim()}
            >
              Continue
            </Button>
          </Card.Content>
        </Card>
      )}
    </div>
  );
}

export default function ApproveCliPage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      }
    >
      <ApproveCliContent />
    </Suspense>
  );
}
