import { Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  StreamEvent,
} from './ai-engine.interface';
import type { AITool } from '../tools/tool.interface';

interface AnthropicEngineConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  tools: AITool[];
  workspaceRoot: string;
  projectId: string;
  deepseekApiKey?: string;
}

export class AnthropicEngine implements AIEngine {
  private readonly logger = new Logger(AnthropicEngine.name);
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly toolDefinitions: Anthropic.Tool[];
  private readonly toolMap: Map<string, AITool>;
  private readonly workspaceRoot: string;
  private readonly projectId: string;
  private readonly deepseekApiKey: string;

  constructor(config: AnthropicEngineConfig) {
    this.client = new Anthropic({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
    });
    this.model = config.model;
    this.workspaceRoot = config.workspaceRoot;
    this.projectId = config.projectId;
    this.deepseekApiKey = config.deepseekApiKey ?? '';
    this.toolMap = new Map();

    this.toolDefinitions = config.tools.map((tool) => {
      this.toolMap.set(tool.name, tool);
      return {
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      };
    });

    this.logger.log(
      `Initialized with model=${this.model} baseURL=${config.baseUrl}, ${this.toolDefinitions.length} tools`,
    );
  }

  async generate(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): Promise<string> {
    const parts: string[] = [];
    for await (const event of this.generateStream(
      systemPrompt,
      prompt,
      messages,
      options,
    )) {
      if (event.type === 'text') {
        parts.push(event.content);
      }
    }
    return parts.join('');
  }

  async *generateStream(
    systemPrompt: string,
    prompt: string,
    messages: ChatMessage[],
    options?: GenerateOptions,
  ): AsyncIterable<StreamEvent> {
    const conversation: Anthropic.MessageParam[] = [
      ...messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      { role: 'user', content: prompt },
    ];

    const maxTurns = 100;
    let turn = 0;

    while (turn < maxTurns) {
      turn++;

      this.logger.log(
        `Turn ${turn}: ${conversation.length} messages (model=${this.model}, max_tokens=${options?.maxTokens ?? 4096})`,
      );

      const stream = this.client.messages.stream({
        model: this.model,
        system: systemPrompt,
        messages: conversation,
        max_tokens: options?.maxTokens ?? 4096,
        temperature: options?.temperature,
        tools:
          this.toolDefinitions.length > 0 ? this.toolDefinitions : undefined,
      });

      for await (const chunk of stream) {
        if (
          chunk.type === 'content_block_delta' &&
          chunk.delta.type === 'text_delta'
        ) {
          yield { type: 'text', content: chunk.delta.text };
        }
      }

      const message = await stream.finalMessage();

      const toolBlocks = message.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      );

      this.logger.log(
        `Turn ${turn} finished: stop_reason=${message.stop_reason}, ` +
          `tool_uses=${toolBlocks.length}, ` +
          `output_tokens=${message.usage?.output_tokens ?? '?'}`,
      );

      if (toolBlocks.length === 0) {
        return;
      }

      const toolResults: Anthropic.ToolResultBlockParam[] = [];

      for (const block of toolBlocks) {
        const input = block.input as Record<string, unknown>;

        this.logger.log(
          `Executing tool: ${block.name}(${JSON.stringify(input)})`,
        );

        yield { type: 'tool_call', name: block.name, input };

        try {
          const tool = this.toolMap.get(block.name);
          if (!tool) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: `Unknown tool: ${block.name}`,
              is_error: true,
            });
            continue;
          }

          const rawResult = tool.execute(input, {
            workspaceRoot: this.workspaceRoot,
            projectId: this.projectId,
            deepseekApiKey: this.deepseekApiKey,
            deepseekModel: this.model,
          });

          let result: string;

          if (
            rawResult != null &&
            typeof rawResult === 'object' &&
            Symbol.asyncIterator in rawResult
          ) {
            this.logger.log(
              `Tool ${block.name} returned a stream — forwarding progress chunks`,
            );
            const parts: string[] = [];
            let chunkCount = 0;
            for await (const chunk of rawResult) {
              parts.push(chunk);
              chunkCount++;
              yield {
                type: 'tool_progress',
                toolName: block.name,
                content: chunk,
              };
            }
            this.logger.log(
              `Tool ${block.name} stream finished (${chunkCount} chunks, ${parts.join('').length} chars)`,
            );
            result = parts.join('');
          } else {
            result = await rawResult;
          }

          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: result,
          });
        } catch (err) {
          const errorMsg =
            err instanceof Error ? err.message : 'Tool execution failed';
          this.logger.error(`Tool ${block.name} failed: ${errorMsg}`);
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: errorMsg,
            is_error: true,
          });
        }
      }

      conversation.push({
        role: 'assistant',
        content: message.content,
      });
      conversation.push({
        role: 'user',
        content: toolResults,
      });
    }

    this.logger.warn(`Reached max tool-calling turns (${maxTurns})`);
    yield {
      type: 'text',
      content:
        '\n\n[Maximum tool calls reached. Please simplify your question.]',
    };
  }

  async generateTitle(
    userMessage: string,
    assistantResponse: string,
    projectName: string,
  ): Promise<string> {
    const prompt = [
      'Generate a short, descriptive title (maximum 6 words) for a conversation in a project named',
      `"${projectName}".`,
      '',
      `User message: "${userMessage.slice(0, 300)}"`,
      `Assistant response summary: "${assistantResponse.slice(0, 300)}"`,
      '',
      'Return ONLY the title — no quotes, no punctuation, no explanation.',
    ].join('\n');

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 512,
      temperature: 0.3,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();

    return text || 'New conversation';
  }

  async shutdown(): Promise<void> {
    this.logger.log('Shutting down Anthropic engine');
    return Promise.resolve();
  }
}
