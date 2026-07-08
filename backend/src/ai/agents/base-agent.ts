import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
} from '../engine/ai-engine.interface';

export abstract class BaseAIAgent {
  protected abstract readonly name: string;
  protected abstract readonly description: string;

  constructor(protected readonly engine: AIEngine) {}

  abstract getSystemPrompt(): string;

  async *generateStream(
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): AsyncIterable<string> {
    const systemPrompt = this.getSystemPrompt();

    for await (const chunk of this.engine.generateStream(
      systemPrompt,
      prompt,
      messages,
      options,
    )) {
      yield chunk;
    }
  }
}
