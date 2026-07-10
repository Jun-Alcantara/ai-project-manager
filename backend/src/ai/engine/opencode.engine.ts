import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  StreamEvent,
} from './ai-engine.interface';

interface OpenCodeEngineConfig {
  workspaceRoot: string;
  projectId: string;
  deepseekApiKey: string;
}

export class OpenCodeEngine implements AIEngine {
  private readonly logger = new Logger(OpenCodeEngine.name);
  private readonly workspaceRoot: string;
  private readonly projectId: string;
  private readonly deepseekApiKey: string;

  constructor(config: OpenCodeEngineConfig) {
    this.workspaceRoot = config.workspaceRoot;
    this.projectId = config.projectId;
    this.deepseekApiKey = config.deepseekApiKey;
  }

  generateTitle(userMessage: string): Promise<string> {
    return Promise.resolve(
      userMessage.slice(0, 60).trim() || 'New conversation',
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
    const model = 'deepseek/deepseek-v4-pro';

    const previousMessages = messages
      .map(
        (m) =>
          `<${m.role === 'user' ? 'user' : 'assistant'}_message>${m.content}</${m.role === 'user' ? 'user' : 'assistant'}_message>`,
      )
      .join('\n');

    const fullPrompt = [
      `<system_prompt>${systemPrompt}</system_prompt>`,
      previousMessages
        ? `<conversation_history>${previousMessages}</conversation_history>`
        : '',
      `<user_query>${prompt}</user_query>`,
    ]
      .filter(Boolean)
      .join('\n');

    const startTime = Date.now();

    this.logger.log(
      `[${this.projectId}] Spawning: opencode run --dir ${this.workspaceRoot} --model ${model}`,
    );
    this.logger.log(
      `[${this.projectId}] Prompt: ${prompt.slice(0, 120)}${prompt.length > 120 ? '...' : ''}`,
    );

    const child = spawn(
      'opencode',
      ['run', '--dir', this.workspaceRoot, '--model', model, fullPrompt],
      {
        env: {
          ...process.env,
          DEEPSEEK_API_KEY: this.deepseekApiKey,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );

    this.logger.log(`[${this.projectId}] opencode PID: ${child.pid}`);

    const decoder = new TextDecoder();
    let buffer = '';
    let lineCount = 0;
    let outputCharCount = 0;

    const stderrParts: Uint8Array[] = [];
    child.stderr?.on('data', (chunk: Uint8Array) => {
      stderrParts.push(chunk);
      const text = decoder.decode(chunk, { stream: true });
      if (text.trim()) {
        this.logger.debug(`[${this.projectId}] stderr: ${text.trim()}`);
      }
    });

    child.on('close', (code) => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      this.logger.log(
        `[${this.projectId}] opencode exited with code ${code} after ${elapsed}s (${lineCount} lines / ${outputCharCount} chars output)`,
      );
    });

    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk as Buffer, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed) {
          lineCount++;
          outputCharCount += trimmed.length;
          yield { type: 'text' as const, content: trimmed + '\n' };
        }
      }
    }

    if (buffer.trim()) {
      lineCount++;
      outputCharCount += buffer.trim().length;
      yield { type: 'text' as const, content: buffer.trim() };
    }

    const stderr = decoder.decode(Buffer.concat(stderrParts));

    const exitCode = await new Promise<number>((resolve) => {
      if (child.exitCode !== null) {
        resolve(child.exitCode);
      } else {
        child.on('close', resolve);
      }
    });

    if (exitCode !== 0) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      this.logger.error(
        `[${this.projectId}] opencode failed (exit ${exitCode}, ${elapsed}s): ${stderr || 'no stderr'}`,
      );
      throw new Error(
        stderr ||
          `opencode failed with exit code ${exitCode} after ${elapsed}s`,
      );
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    this.logger.log(
      `[${this.projectId}] Done in ${elapsed}s — ${lineCount} lines, ${outputCharCount} chars`,
    );
  }

  shutdown(): Promise<void> {
    this.logger.log(
      `Shutting down opencode engine for project ${this.projectId}`,
    );
    return Promise.resolve();
  }
}
