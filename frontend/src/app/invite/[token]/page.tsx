"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Alert,
  Button,
  Card,
  FieldError,
  Form,
  Input,
  Label,
  Spinner,
  TextField,
} from "@heroui/react";
import { api, type PublicInvite } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";
import { PasswordStrengthIndicator } from "@/components/password-strength";

export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const router = useRouter();
  const { user, setSession, logout } = useAuth();

  const [invite, setInvite] = useState<PublicInvite | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [password, setPassword] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.invites.get(token);
        if (!cancelled) setInvite(data);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "This invite is not valid",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleJoin = useCallback(async () => {
    setError(null);
    setIsPending(true);
    try {
      const result = await api.invites.join(token);
      router.push(`/projects/${result.projectId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join project");
      setIsPending(false);
    }
  }, [token, router]);

  const handleRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const formData = new FormData(e.currentTarget);
    const data = {
      firstName: formData.get("firstName") as string,
      lastName: formData.get("lastName") as string,
      email: formData.get("email") as string,
      password: formData.get("password") as string,
    };
    const confirmPassword = formData.get("confirmPassword") as string;

    if (data.password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsPending(true);
    try {
      const result = await api.invites.accept(token, data);
      setSession(result.token, result.user);
      router.push(`/projects/${result.projectId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
      setIsPending(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner size="lg" />
      </div>
    );
  }

  if (loadError || !invite) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md p-8">
          <Card.Header>
            <Card.Title className="text-xl">Invite unavailable</Card.Title>
            <Card.Description>
              {loadError ?? "This invite is not valid."}
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <Link href="/login" className="text-sm text-accent hover:underline">
              Go to login
            </Link>
          </Card.Content>
        </Card>
      </div>
    );
  }

  const inviterName = invite.invitedBy
    ? `${invite.invitedBy.firstName} ${invite.invitedBy.lastName}`
    : "Someone";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md p-8">
        <Card.Header>
          <Card.Title className="text-2xl">
            Join {invite.project.name}
          </Card.Title>
          <Card.Description>
            {inviterName} invited you to collaborate as a{" "}
            <strong>{invite.role}</strong>. This invite gives you access to this
            project only.
            {/* Only meaningful for a new account — an existing one keeps its
                own role, so saying otherwise would be a promise we break. */}
            {!user && invite.accessRoleName && (
              <>
                {" "}
                Your new account will be a{" "}
                <strong>{invite.accessRoleName}</strong>.
              </>
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content>
          {error && (
            <Alert status="danger" className="mb-4">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Description>{error}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          {user ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted">
                You are signed in as <strong>{user.email}</strong>.
              </p>
              <Button
                variant="primary"
                fullWidth
                isPending={isPending}
                onPress={handleJoin}
              >
                Join {invite.project.name}
              </Button>
              <Button
                variant="ghost"
                fullWidth
                onPress={() => {
                  logout();
                  setError(null);
                }}
              >
                Use a different account
              </Button>
            </div>
          ) : (
            <>
              <Form className="flex flex-col gap-4" onSubmit={handleRegister}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField isRequired name="firstName">
                    <Label>First name</Label>
                    <Input placeholder="Jane" className="border border-border" />
                    <FieldError />
                  </TextField>
                  <TextField isRequired name="lastName">
                    <Label>Last name</Label>
                    <Input placeholder="Doe" className="border border-border" />
                    <FieldError />
                  </TextField>
                </div>

                <TextField
                  isRequired
                  name="email"
                  type="email"
                  defaultValue={invite.email ?? ""}
                  isReadOnly={Boolean(invite.email)}
                  validate={(value) => {
                    if (!value) return "Email is required";
                    if (!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(value)) {
                      return "Please enter a valid email address";
                    }
                    return null;
                  }}
                >
                  <Label>Email</Label>
                  <Input
                    placeholder="jane@example.com"
                    className="border border-border"
                  />
                  <FieldError />
                </TextField>

                <TextField
                  isRequired
                  minLength={8}
                  name="password"
                  type="password"
                  validate={(value) => {
                    if (value.length < 8)
                      return "Password must be at least 8 characters";
                    if (!/[A-Z]/.test(value))
                      return "Password must contain an uppercase letter";
                    if (!/[0-9]/.test(value))
                      return "Password must contain a number";
                    if (!/[^A-Za-z0-9]/.test(value))
                      return "Password must contain a symbol";
                    return null;
                  }}
                >
                  <Label>Password</Label>
                  <Input
                    placeholder="Create a password"
                    className="border border-border"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <PasswordStrengthIndicator password={password} />
                  <FieldError />
                </TextField>

                <TextField
                  isRequired
                  name="confirmPassword"
                  type="password"
                  validate={(value) =>
                    value !== password ? "Passwords must match" : null
                  }
                >
                  <Label>Confirm password</Label>
                  <Input
                    placeholder="Re-enter your password"
                    className="border border-border"
                  />
                  <FieldError />
                </TextField>

                <Button
                  type="submit"
                  variant="primary"
                  fullWidth
                  isPending={isPending}
                  className="mt-2"
                >
                  {isPending ? "Creating account..." : "Accept invite"}
                </Button>
              </Form>

              <p className="mt-6 text-center text-sm text-muted">
                Already have an account?{" "}
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="text-accent hover:underline"
                >
                  Log in to join
                </Link>
              </p>
            </>
          )}
        </Card.Content>
      </Card>
    </div>
  );
}
