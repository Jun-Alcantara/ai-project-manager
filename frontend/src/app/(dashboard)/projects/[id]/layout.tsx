"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Alert, Spinner } from "@heroui/react";
import { useAuth } from "@/contexts/auth-context";
import { PROJECT_NAV, moduleForProjectPath } from "@/lib/modules";

/**
 * Keeps a typed-in URL from reaching a module the role does not grant. The
 * backend refuses those requests anyway; this exists so the answer is a
 * redirect to somewhere useful rather than a page of failed fetches.
 */
export default function ProjectLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, can } = useAuth();

  const required = moduleForProjectPath(pathname);
  const allowed = required ? can(required) : true;

  // The first module the role does have, so the redirect lands somewhere real.
  const fallback = PROJECT_NAV.find((entry) => can(entry.module));
  const projectId = pathname.match(/^\/projects\/([^/]+)/)?.[1];

  useEffect(() => {
    if (!user || allowed) return;
    router.replace(
      fallback && projectId ? `/projects/${projectId}${fallback.path}` : "/",
    );
  }, [user, allowed, fallback, projectId, router]);

  // Permissions ride along with the cached user, so this only shows on a cold
  // load, before the session has been read back.
  if (!user) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="py-10">
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>You don&apos;t have access to this section</Alert.Title>
            <Alert.Description>
              Your role doesn&apos;t include this module. Ask a Super Admin if
              you need it — taking you back to somewhere you can work.
            </Alert.Description>
          </Alert.Content>
        </Alert>
      </div>
    );
  }

  return <>{children}</>;
}
