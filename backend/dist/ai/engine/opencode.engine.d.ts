import type { AIEngine, ChatMessage, GenerateOptions } from './ai-engine.interface';
interface OpenCodeEngineConfig {
    workspaceRoot: string;
    projectId: string;
    deepseekApiKey: string;
}
export declare class OpenCodeEngine implements AIEngine {
    private readonly logger;
    private readonly workspaceRoot;
    private readonly projectId;
    private readonly deepseekApiKey;
    constructor(config: OpenCodeEngineConfig);
    generate(systemPrompt: string, prompt: string, messages: ChatMessage[], options?: GenerateOptions): Promise<string>;
    generateStream(systemPrompt: string, prompt: string, messages: ChatMessage[], options?: GenerateOptions): AsyncIterable<string>;
    shutdown(): Promise<void>;
}
export {};
