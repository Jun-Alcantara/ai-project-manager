export interface ToolExecutionContext {
  workspaceRoot: string;
  deepseekApiKey?: string;
  deepseekModel?: string;
  projectId?: string;
}

export interface AITool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  execute(
    input: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<string> | AsyncIterable<string>;
}
