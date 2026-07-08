import type { AIEngine, ChatMessage, GenerateOptions } from '../engine/ai-engine.interface';
export declare abstract class BaseAIAgent {
    protected readonly engine: AIEngine;
    protected abstract readonly name: string;
    protected abstract readonly description: string;
    constructor(engine: AIEngine);
    abstract getSystemPrompt(): string;
    generateStream(prompt: string, messages: ChatMessage[], options?: GenerateOptions): AsyncIterable<string>;
}
