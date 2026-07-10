import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { AITool } from './tool.interface';

const logger = new Logger('ExploreCodebaseTool');

const DEFAULT_TIMEOUT_MS = Number(
  process.env.EXPLORE_CODEBASE_TIMEOUT_MS ?? 300_000,
);

const EXPLORER_SYSTEM_PROMPT = [
  'You are a code exploration and analysis assistant. Your task is to thoroughly',
  'explore the codebase and provide a detailed, well-structured analysis.',
  '',
  'INSTRUCTIONS:',
  '- Use file reading, directory listing, and code search to understand the code.',
  '- Be thorough and systematic. Explore all relevant files and patterns.',
  '- Return your findings in clear, well-organized markdown.',
  '- Reference exact file paths and line numbers.',
  '- Do NOT modify any files — only read and analyze.',
  '- Be concise but comprehensive.',
].join('\n');

function createExploreCodebaseTool(deepseekApiKey: string): AITool {
  return {
    name: 'explore_codebase',
    description:
      'Delegate a complex code exploration or analysis task to a sub-agent (OpenCode). ' +
      'Use this for multi-step investigation tasks that require reading many files, ' +
      'searching for patterns, and synthesizing findings. The sub-agent returns a ' +
      'comprehensive analysis. Use a clear, specific prompt describing what you want to investigate.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'A detailed description of the exploration/analysis task. Be specific about what ' +
            'files, patterns, or questions to investigate. E.g., "Analyze the authentication flow: ' +
            'find all auth-related code, trace the login/register/JWT flow from frontend to backend, ' +
            'and explain how tokens are stored, validated, and refreshed."',
        },
      },
      required: ['prompt'],
    },

    execute(input, context) {
      const prompt = input.prompt as string;
      const { workspaceRoot } = context;
      const apiKey = context.deepseekApiKey ?? deepseekApiKey;

      logger.log(
        `explore_codebase invoked (workspaceRoot=${workspaceRoot}, hasApiKey=${Boolean(
          apiKey,
        )}, promptLength=${prompt?.length ?? 0})`,
      );

      if (!apiKey) {
        logger.error(
          'explore_codebase aborted: no DEEPSEEK_API_KEY configured',
        );
        return Promise.resolve(
          'Error: No DEEPSEEK_API_KEY configured. Cannot spawn OpenCode sub-agent.',
        );
      }

      if (!fs.existsSync(workspaceRoot)) {
        logger.error(
          `explore_codebase aborted: workspaceRoot does not exist: ${workspaceRoot}`,
        );
        return Promise.resolve(
          `Error: workspace directory does not exist: ${workspaceRoot}`,
        );
      }

      const fullPrompt = [
        `<system_prompt>${EXPLORER_SYSTEM_PROMPT}</system_prompt>`,
        `<user_query>${prompt}</user_query>`,
      ].join('\n');

      const dataDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'opencode-explore-'),
      );

      const model = 'deepseek/deepseek-v4-pro';
      logger.log(
        `Spawning: opencode run --dir ${workspaceRoot} --model ${model} (XDG_DATA_HOME=${dataDir})`,
      );
      logger.log(
        `Prompt: ${prompt.slice(0, 120)}${prompt.length > 120 ? '...' : ''}`,
      );

      const child = spawn(
        'opencode',
        [
          'run',
          '--dir',
          workspaceRoot,
          '--model',
          model,
          '--format',
          'json',
          fullPrompt,
        ],
        {
          env: {
            ...process.env,
            DEEPSEEK_API_KEY: apiKey,
            XDG_DATA_HOME: dataDir,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      if (child.pid) {
        logger.log(`opencode spawned successfully, PID: ${child.pid}`);
      } else {
        logger.error('opencode spawn returned no PID — process likely failed');
      }

      let spawnError: Error | null = null;
      child.on('error', (err) => {
        spawnError = err;
        logger.error(
          `opencode spawn/runtime error: ${err.message}` +
            ('code' in err
              ? ` (code=${(err as NodeJS.ErrnoException).code})`
              : '') +
            '. Is the `opencode` binary on the backend process PATH?',
        );
      });

      child.on('close', (code, signal) => {
        logger.log(
          `opencode process closed (code=${code}, signal=${signal ?? 'none'})`,
        );
        fs.rmSync(dataDir, { recursive: true, force: true });
      });

      const stderrDecoder = new TextDecoder();
      child.stderr?.on('data', (chunk: Uint8Array) => {
        const text = stderrDecoder.decode(chunk, { stream: true }).trim();
        if (text) {
          logger.debug(`stderr: ${text}`);
        }
      });

      return asyncStreamEvents(child, DEFAULT_TIMEOUT_MS, () => spawnError);
    },
  };
}

interface OpenCodeEvent {
  type: string;
  part?: {
    type?: string;
    text?: string;
    tool?: string;
    state?: {
      status?: string;
      input?: Record<string, unknown>;
    };
  };
}

function describeToolActivity(
  part: NonNullable<OpenCodeEvent['part']>,
): string {
  const tool = part.tool ?? 'tool';
  const state = part.state ?? {};
  const input = state.input ?? {};
  let target = '';
  if (typeof input.filePath === 'string') {
    target = ` ${input.filePath}`;
  } else if (typeof input.pattern === 'string') {
    target = ` "${input.pattern}"`;
  } else if (typeof input.path === 'string') {
    target = ` ${input.path}`;
  }
  const status = state.status ? ` [${state.status}]` : '';
  return `→ ${tool}${target}${status}`;
}

async function* asyncStreamEvents(
  child: ReturnType<typeof spawn>,
  timeoutMs: number,
  getSpawnError: () => Error | null,
) {
  const decoder = new TextDecoder();
  let buffer = '';
  let eventCount = 0;
  const finalTextParts: string[] = [];
  const startTime = Date.now();

  logger.log('asyncStreamEvents: begin reading opencode stdout');

  const stdout = child.stdout;
  if (!stdout) {
    logger.error('asyncStreamEvents: no stdout stream from subprocess');
    yield 'Error: No stdout stream from OpenCode subprocess';
    return;
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    logger.error(
      `opencode PID ${child.pid} exceeded timeout (${timeoutMs}ms) — killing`,
    );
    child.kill('SIGKILL');
  }, timeoutMs);

  const heartbeat = setInterval(() => {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    logger.log(
      `opencode PID ${child.pid} still running (${elapsed}s, ${eventCount} events so far)`,
    );
  }, 15_000);

  const processLine = function* (line: string): Generator<string> {
    const trimmed = line.trim();
    if (!trimmed) return;

    let event: OpenCodeEvent;
    try {
      event = JSON.parse(trimmed) as OpenCodeEvent;
    } catch {
      yield trimmed + '\n';
      return;
    }

    eventCount++;
    const part = event.part;
    if (!part) return;

    if (event.type === 'tool_use') {
      yield describeToolActivity(part) + '\n';
    } else if (event.type === 'text' && part.text) {
      finalTextParts.push(part.text);
      yield part.text;
    }
  };

  try {
    for await (const chunk of stdout) {
      buffer += decoder.decode(chunk as Buffer, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        yield* processLine(line);
      }
    }

    if (buffer) {
      yield* processLine(buffer);
    }
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
  }

  const exitCode = await new Promise<number>((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
    } else {
      child.on('close', resolve);
    }
  });

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  const spawnError = getSpawnError();
  if (spawnError) {
    logger.error(
      `opencode never produced output due to spawn error after ${elapsed}s`,
    );
    yield `\n[explore_codebase failed to start: ${spawnError.message}]`;
    return;
  }

  logger.log(
    `asyncStreamEvents: stdout ended after ${elapsed}s (${eventCount} events, ${finalTextParts.length} text parts)`,
  );

  if (timedOut) {
    logger.error(`opencode timed out after ${elapsed}s (${eventCount} events)`);
    yield `\n[explore_codebase timed out after ${elapsed}s. The sub-agent was killed. Try a narrower prompt.]`;
    return;
  }

  if (exitCode !== 0) {
    logger.error(
      `opencode exited with code ${exitCode} after ${elapsed}s (${eventCount} events)`,
    );
    if (finalTextParts.length === 0) {
      yield `OpenCode sub-agent exited with code ${exitCode}`;
    }
  } else {
    logger.log(`opencode done in ${elapsed}s — ${eventCount} events`);
  }
}

export let exploreCodebaseTool: AITool;

export function initExploreCodebaseTool(deepseekApiKey: string): AITool {
  exploreCodebaseTool = createExploreCodebaseTool(deepseekApiKey);
  return exploreCodebaseTool;
}
