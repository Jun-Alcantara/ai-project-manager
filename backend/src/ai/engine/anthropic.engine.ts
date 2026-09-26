import { Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  StreamEvent,
} from './ai-engine.interface';
import type { AITool } from '../tools/tool.interface';

/**
 * How many turns at the end of a run are reserved for `finalTurnTool`. More
 * than one so a submission the tool rejects can be corrected.
 */
const FINAL_TURN_ATTEMPTS = 3;

interface AnthropicEngineConfig {
  apiKey: string;
  /** Optional override; unset means api.anthropic.com. */
  baseUrl?: string;
  model: string;
  tools: AITool[];
  workspaceRoot: string;
  projectId: string;
  /**
   * How many times the model may come back wanting another tool call. The
   * default suits an open-ended chat; a run a person is waiting on inside a
   * modal wants a far smaller one.
   */
  maxTurns?: number;
  /**
   * Name of a tool the model is forced to call at the end of the run. For a
   * run that has to end in a specific call, this is what guarantees it happens
   * instead of the turn budget simply running out.
   *
   * It takes effect over the last few turns rather than only the very last, so
   * a call the tool rejects — a half-filled one, say — still has somewhere to
   * be retried.
   */
  finalTurnTool?: string;
}

export class AnthropicEngine implements AIEngine {
  private readonly logger = new Logger(AnthropicEngine.name);
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly toolDefinitions: Anthropic.Tool[];
  private readonly toolMap: Map<string, AITool>;
  private readonly workspaceRoot: string;
  private readonly projectId: string;
  private readonly maxTurns: number;
  private readonly finalTurnTool?: string;

  constructor(config: AnthropicEngineConfig) {
    this.client = new Anthropic({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
    });
    this.model = config.model;
    this.workspaceRoot = config.workspaceRoot;
    this.projectId = config.projectId;
    this.maxTurns = config.maxTurns ?? 100;
    this.finalTurnTool = config.finalTurnTool;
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
      `Initialized with model=${this.model} baseURL=${config.baseUrl ?? 'https://api.anthropic.com (default)'}, ${this.toolDefinitions.length} tools`,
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

  /**
   * Tells the model, in the last thing it reads, that the research is over.
   *
   * It is written into the trailing tool result rather than sent as a message
   * of its own: the conversation ends on a user turn carrying tool results,
   * and a second user message after it is not a shape the API accepts.
   */
  private appendFinalTurnNotice(conversation: Anthropic.MessageParam[]): void {
    const notice =
      `\n\n[SYSTEM] Research budget spent. This is your last turn and ` +
      `\`${this.finalTurnTool}\` is the only tool you still have. Call it now ` +
      `with what you already know; note anything unconfirmed as an open ` +
      `question rather than looking it up.`;

    const last = conversation[conversation.length - 1];
    if (!last || last.role !== 'user' || !Array.isArray(last.content)) return;

    for (let i = last.content.length - 1; i >= 0; i--) {
      const block = last.content[i];
      if (block.type !== 'tool_result') continue;
      if (typeof block.content === 'string') {
        block.content += notice;
      } else if (Array.isArray(block.content)) {
        block.content.push({ type: 'text', text: notice });
      } else {
        block.content = notice;
      }
      return;
    }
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

    const system = options?.systemSuffix
      ? `${systemPrompt}\n\n${options.systemSuffix}`
      : systemPrompt;

    let turn = 0;

    while (turn < this.maxTurns) {
      turn++;

      this.logger.log(
        `Turn ${turn}: ${conversation.length} messages (model=${this.model}, max_tokens=${options?.maxTokens ?? 4096})`,
      );

      // On the last turn the model is made to call the tool that ends the run,
      // rather than asked to. A budget stated in the prompt does not work: the
      // model cannot see the turn counter, so it researches happily up to the
      // cap and gets cut off having produced nothing.
      //
      // It is done by taking every other tool away rather than with
      // `tool_choice`, which DeepSeek rejects outright while thinking mode is
      // on. Leaving one tool on the table is the portable way to say the same
      // thing, and it needs the instruction below to land reliably.
      const forceFrom = Math.max(1, this.maxTurns - FINAL_TURN_ATTEMPTS + 1);
      const forceFinal =
        !!this.finalTurnTool &&
        turn >= forceFrom &&
        this.toolMap.has(this.finalTurnTool);

      if (forceFinal) {
        this.logger.log(
          `Turn ${turn}/${this.maxTurns} — research closed, forcing ${this.finalTurnTool}`,
        );
        this.appendFinalTurnNotice(conversation);
      }

      const turnTools = forceFinal
        ? this.toolDefinitions.filter((t) => t.name === this.finalTurnTool)
        : this.toolDefinitions;

      const stream = this.client.messages.stream({
        model: this.model,
        system,
        messages: conversation,
        max_tokens: options?.maxTokens ?? 4096,
        temperature: options?.temperature,
        tools: turnTools.length > 0 ? turnTools : undefined,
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

      // Worth its own line: a tool call cut off here arrives with its later
      // arguments simply absent, which reads downstream as the model having
      // chosen to leave them empty.
      if (message.stop_reason === 'max_tokens') {
        this.logger.warn(
          `Turn ${turn} hit max_tokens (${options?.maxTokens ?? 4096}) — ` +
            'any tool call in it may be truncated',
        );
      }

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

    this.logger.warn(`Reached max tool-calling turns (${this.maxTurns})`);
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
