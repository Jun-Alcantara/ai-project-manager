export const TEMPLATE_VARIABLES = {
  projectName: 'The name of the current project',
  workspaceRoot:
    "Absolute filesystem path to the chat's board workspace (one folder per cloned repository)",
  boardName: 'The name of the board the chat belongs to',
  repositories:
    "The board's cloned repositories, one per line as `folder → owner/name`",
} as const;

export type TemplateVariableKey = keyof typeof TEMPLATE_VARIABLES;

export function listTemplateVariables(): {
  key: TemplateVariableKey;
  description: string;
}[] {
  return Object.entries(TEMPLATE_VARIABLES).map(([key, description]) => ({
    key: key as TemplateVariableKey,
    description,
  }));
}

/**
 * Replaces each `{{key}}` with `vars[key]`. A placeholder with no value —
 * an unknown key, or one this run does not supply — is left as written
 * rather than turned into "undefined".
 */
export function resolveTemplate(
  template: string,
  vars: Partial<Record<string, string>>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = Object.prototype.hasOwnProperty.call(vars, key)
      ? vars[key]
      : undefined;
    return typeof value === 'string' ? value : match;
  });
}
