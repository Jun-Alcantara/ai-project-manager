"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  FieldError,
  Form,
  Input,
  Label,
  Spinner,
  TextField,
} from "@heroui/react";
import { useAuth } from "@/contexts/auth-context";

function LoginIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <polyline points="10 17 15 12 10 7" />
      <line x1="15" x2="3" y1="12" y2="12" />
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Off: the session lasts 8 days. On: 30 days.
  const [rememberMe, setRememberMe] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const formData = new FormData(e.currentTarget);
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;

    setIsPending(true);
    try {
      await login(email, password, rememberMe);
      // `?next=` lets flows like invite links send the user back where they were.
      const next = new URLSearchParams(window.location.search).get("next");
      router.push(next && next.startsWith("/") ? next : "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md p-8">
        <Card.Header>
          <Card.Title className="text-2xl">Welcome back</Card.Title>
          <Card.Description>Enter your credentials to continue.</Card.Description>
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

          <Form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            <TextField
              isRequired
              name="email"
              type="email"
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
              name="password"
              type="password"
              validate={(value) => {
                if (!value) return "Password is required";
                return null;
              }}
            >
              <Label>Password</Label>
              <Input
                placeholder="Enter your password"
                className="border border-border"
              />
              <FieldError />
            </TextField>

            <Checkbox isSelected={rememberMe} onChange={setRememberMe}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                Keep me logged in for 30 days
              </Checkbox.Content>
            </Checkbox>

            <Button
              type="submit"
              variant="primary"
              fullWidth
              isPending={isPending}
              className="mt-2"
            >
              {({ isPending }) => (
                <>
                  {isPending ? (
                    <Spinner color="current" size="sm" />
                  ) : (
                    <LoginIcon />
                  )}
                  {isPending ? "Signing in..." : "Sign in"}
                </>
              )}
            </Button>
          </Form>

          {/* No sign-up link: accounts are created by accepting an invite. */}
        </Card.Content>
      </Card>
    </div>
  );
}
