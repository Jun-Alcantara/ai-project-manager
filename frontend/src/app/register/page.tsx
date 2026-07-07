"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { useAuth } from "@/contexts/auth-context";
import { PasswordStrengthIndicator } from "@/components/password-strength";

function ArrowRightIcon() {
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
      <path d="M5 12h14M12 5l7 7-7 7" />
    </svg>
  );
}

export default function RegisterPage() {
  const router = useRouter();
  const { register } = useAuth();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const formData = new FormData(e.currentTarget);
    const data = {
      firstName: formData.get("firstName") as string,
      lastName: formData.get("lastName") as string,
      email: formData.get("email") as string,
      password: formData.get("password") as string,
      confirmPassword: formData.get("confirmPassword") as string,
    };

    if (data.password !== data.confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsPending(true);
    try {
      await register({
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        password: data.password,
      });
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md p-8">
        <Card.Header>
          <Card.Title className="text-2xl">Create an account</Card.Title>
          <Card.Description>Enter your details to get started.</Card.Description>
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
                if (value.length < 8) return "Password must be at least 8 characters";
                if (!/[A-Z]/.test(value)) return "Password must contain an uppercase letter";
                if (!/[0-9]/.test(value)) return "Password must contain a number";
                if (!/[^A-Za-z0-9]/.test(value)) return "Password must contain a symbol";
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
              validate={(value) => {
                if (value !== password) return "Passwords must match";
                return null;
              }}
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
              {({ isPending }) => (
                <>
                  {isPending ? (
                    <Spinner color="current" size="sm" />
                  ) : (
                    <ArrowRightIcon />
                  )}
                  {isPending ? "Creating account..." : "Create account"}
                </>
              )}
            </Button>
          </Form>

          <p className="mt-6 text-center text-sm text-muted">
            Already have an account?{" "}
            <Link href="/login" className="text-accent hover:underline">
              Login here
            </Link>
          </p>
        </Card.Content>
      </Card>
    </div>
  );
}
