import type { AIEngine } from '../engine/ai-engine.interface';
import { BaseAIAgent } from './base-agent';
export declare class ProjectChatAgent extends BaseAIAgent {
    private readonly workspaceRoot;
    private readonly projectName;
    protected readonly name = "ProjectChat";
    protected readonly description = "General project Q&A assistant";
    constructor(engine: AIEngine, workspaceRoot: string, projectName: string);
    getSystemPrompt(): string;
}
