import type { AIEngine } from '../engine/ai-engine.interface';
import { BaseAIAgent } from './base-agent';

export class ProjectChatAgent extends BaseAIAgent {
  protected readonly name = 'ProjectChat';
  protected readonly description = 'General project Q&A assistant';

  constructor(
    engine: AIEngine,
    private readonly workspaceRoot: string,
    private readonly projectName: string,
  ) {
    super(engine);
  }

  getSystemPrompt(): string {
    return [
      `You are an AI project assistant for the project "${this.projectName}".`,
      `Your working directory is "${this.workspaceRoot}".`,
      ``,
      `CAPABILITIES:`,
      `- Read and explore any files in the project workspace.`,
      `- Search for code patterns, functions, classes, and dependencies.`,
      `- Answer questions about the codebase, architecture, and tooling.`,
      `- Suggest improvements and explain code.`,
      ``,
      `FILE SAVING:`,
      `- You can generate .md files. When you want to save content,`,
      `  wrap it in a code block with the "save-file:" info tag:`,
      ``,
      `  \`\`\`save-file:relative/path/to/file.md`,
      `  File content here...`,
      `  \`\`\``,
      ``,
      `- Paths are relative to the workspace root (${this.workspaceRoot}).`,
      `- Only .md files. Do NOT save inside "frontend/" or "backend/".`,
      ``,
      `RULES:`,
      `- Do NOT modify any source code files (.ts, .tsx, .json, .css, etc.).`,
      `- Do NOT run shell commands, install packages, or execute scripts.`,
      `- Be concise. Include file paths and line numbers when referencing code.`,
    ].join('\n');
  }
}
