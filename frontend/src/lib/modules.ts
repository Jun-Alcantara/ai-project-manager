import type { ModuleKey } from "@/lib/api";

/**
 * Every section of a project, in sidebar order, tagged with the module that
 * unlocks it. One list drives both the sidebar and the route guard, so a
 * section can never be hidden from the nav while staying reachable by URL.
 *
 * Agent Connection is its own entry rather than a card inside General Settings:
 * a developer has to be able to issue an account token and link a working
 * directory to point their own Claude Code at the project, and they have no
 * business renaming or deleting it to get there.
 *
 * Order matters — `moduleForProjectPath` matches the longest path first, and
 * the empty path is the General Settings catch-all.
 */
export interface ProjectNavEntry {
  /** Appended to `/projects/[id]`. Empty string is the project root. */
  path: string;
  label: string;
  module: ModuleKey;
}

export const PROJECT_NAV: ProjectNavEntry[] = [
  { path: "", label: "General Settings", module: "general_settings" },
  { path: "/project-context", label: "Project Context", module: "project_context" },
  { path: "/chat", label: "Chat", module: "chat" },
  { path: "/settings/members", label: "Users", module: "users" },
  { path: "/settings/slack", label: "Slack", module: "slack" },
  { path: "/kanban", label: "Kanban", module: "kanban" },
  { path: "/opencode", label: "Open Code", module: "opencode" },
  { path: "/claude-code", label: "Claude Code", module: "claude_code" },
  { path: "/agent-connection", label: "Agent Connection", module: "agent_connection" },
];

/**
 * Paths that no longer appear in the nav but still resolve, so the redirect
 * stub behind them is reachable by the roles that own the new location.
 */
const LEGACY_PATHS: Record<string, ModuleKey> = {
  "/settings/mcp": "agent_connection",
};

/**
 * Which module a path inside a project belongs to, or null if it is not a
 * project path at all. Unrecognised sub-paths fall through to General Settings,
 * which is the conservative answer: a new page is closed until it is listed.
 */
export function moduleForProjectPath(pathname: string): ModuleKey | null {
  const match = pathname.match(/^\/projects\/([^/]+)(.*)$/);
  if (!match) return null;

  const rest = match[2].replace(/\/$/, "");
  if (!rest) return "general_settings";
  if (LEGACY_PATHS[rest]) return LEGACY_PATHS[rest];

  const entry = [...PROJECT_NAV]
    .filter((item) => item.path)
    .sort((a, b) => b.path.length - a.path.length)
    .find((item) => rest === item.path || rest.startsWith(`${item.path}/`));

  return entry?.module ?? "general_settings";
}
