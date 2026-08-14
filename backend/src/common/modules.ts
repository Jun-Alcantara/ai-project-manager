/**
 * The modules a role can be granted access to.
 *
 * A module is a section of a project as a person experiences it — one entry in
 * the sidebar, one set of endpoints behind it. The key is what gets stored in
 * `roles.permissions`, so renaming one is a data migration; the label is free
 * to change.
 *
 * `agent_connection` is deliberately separate from `general_settings`. Issuing
 * an account token and linking a working directory is how a developer connects
 * their own Claude Code, and that has to stay reachable for people who have no
 * business editing the project itself.
 */
export const MODULE_KEYS = [
  'general_settings',
  'project_context',
  'chat',
  'users',
  'slack',
  'kanban',
  'opencode',
  'claude_code',
  'agent_connection',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  description: string;
}

export const MODULES: ModuleDefinition[] = [
  {
    key: 'general_settings',
    label: 'General Settings',
    description:
      'Project name, repositories, and deleting the project. Owner-level work.',
  },
  {
    key: 'project_context',
    label: 'Project Context',
    description: 'The documented context and features that agents read from.',
  },
  {
    key: 'chat',
    label: 'Chat',
    description: 'Conversations with the project agents.',
  },
  {
    key: 'users',
    label: 'Users',
    description: 'Members, invite links, and role assignment.',
  },
  {
    key: 'slack',
    label: 'Slack',
    description: 'The Slack workspace connection for this project.',
  },
  {
    key: 'kanban',
    label: 'Kanban',
    description: 'Boards, columns, and tasks.',
  },
  {
    key: 'opencode',
    label: 'OpenCode',
    description: 'Running OpenCode against the project workspace.',
  },
  {
    key: 'claude_code',
    label: 'Claude Code',
    description: 'Running Claude Code against the project workspace.',
  },
  {
    key: 'agent_connection',
    label: 'Agent Connection',
    description:
      'Account tokens and connected directories — how a person hooks their own Claude Code, OpenCode, or Codex up to this project.',
  },
];

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}
