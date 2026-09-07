export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface GenerateOptions {
  temperature?: number;
  maxTokens?: number;
  /**
   * Appended to the system prompt for this call only. Agents (and the prompts
   * they resolve) are cached per project+agent, so anything that varies per
   * request — such as which page the user is looking at — has to arrive here
   * rather than being baked into the cached prompt.
   */
  systemSuffix?: string;
}

export type StreamEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_call'; name: string; input: Record<string, unknown> }
  | { type: 'tool_progress'; toolName: string; content: string }
  | { type: 'title'; content: string };

export interface AIEngine {
  generateStream(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): AsyncIterable<StreamEvent>;

  generate(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): Promise<string>;

  generateTitle(
    userMessage: string,
    assistantResponse: string,
    projectName: string,
  ): Promise<string>;

  shutdown(): Promise<void>;
}
