import { Avatar } from "@heroui/react";
import type { Project } from "@/lib/api";

function projectInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function ProjectAvatar({
  project,
  className,
}: {
  project: Pick<Project, "name" | "avatarUrl">;
  className?: string;
}) {
  return (
    <Avatar className={`rounded-lg ${className ?? ""}`} color="accent">
      {project.avatarUrl && (
        <Avatar.Image alt={project.name} src={project.avatarUrl} />
      )}
      <Avatar.Fallback className="rounded-lg">
        {projectInitials(project.name)}
      </Avatar.Fallback>
    </Avatar>
  );
}
