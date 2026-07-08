export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface AIEngine {
  generateStream(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): AsyncIterable<string>;

  generate(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): Promise<string>;

  shutdown(): Promise<void>;
}
