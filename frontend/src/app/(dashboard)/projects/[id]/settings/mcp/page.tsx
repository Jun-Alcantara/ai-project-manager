"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Spinner } from "@heroui/react";

/**
 * MCP settings moved out of General Settings and became the Agent Connection
 * module. Anything bookmarked or linked from the old spot still lands.
 */
export default function ProjectMcpSettingsRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/projects/${params.id}/agent-connection`);
  }, [params.id, router]);

  return (
    <div className="flex justify-center py-16">
      <Spinner />
    </div>
  );
}
