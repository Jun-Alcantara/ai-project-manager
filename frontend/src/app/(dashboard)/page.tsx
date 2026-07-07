"use client";

import { Card } from "@heroui/react";
import { useAuth } from "@/contexts/auth-context";

export default function DashboardHomePage() {
  const { user } = useAuth();

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">
          Welcome, {user?.firstName}
        </h1>
        <p className="mt-1 text-sm text-muted">
          Here&apos;s an overview of your projects.
        </p>
      </header>

      <Card className="p-6">
        <Card.Header>
          <Card.Title>Home</Card.Title>
          <Card.Description>
            Your dashboard is ready. More features coming soon.
          </Card.Description>
        </Card.Header>
      </Card>
    </div>
  );
}
