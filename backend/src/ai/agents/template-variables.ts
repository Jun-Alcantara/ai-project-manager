export const TEMPLATE_VARIABLES = {
  projectName: 'The name of the current project',
  workspaceRoot: 'Absolute filesystem path to the project workspace',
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

export function resolveTemplate(
  template: string,
  vars: Record<string, string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (key in vars) {
      return vars[key];
    }
    return match;
  });
}
