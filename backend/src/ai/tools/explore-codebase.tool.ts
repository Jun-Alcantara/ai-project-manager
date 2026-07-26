import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { AITool } from './tool.interface';

const logger = new Logger('ExploreCodebaseTool');

const DEFAULT_TIMEOUT_MS = Number(
  process.env.EXPLORE_CODEBASE_TIMEOUT_MS ?? 600_000,
);

const EXPLORER_SYSTEM_PROMPT = [
  'You are a code exploration and analysis assistant. Answer the specific question',
  'you are given by reading and searching the code directly.',
  '',
  'INSTRUCTIONS:',
  '- Do the exploration YOURSELF using direct file reads, globbing, and code search.',
  '- Do NOT delegate to a sub-task or spawn a sub-agent (no `task` tool). Nested',
  '  agents are slow and cause timeouts — read and search the files yourself.',
  '- Stay focused on exactly what was asked. Read the files needed to answer the',
  '  question and stop — do not attempt an exhaustive tour of the whole project.',
  '- Return your findings in clear, well-organized markdown.',
  '- Reference exact file paths and line numbers.',
  '- Do NOT modify any files — only read and analyze.',
  '- Be concise and direct.',
].join('\n');

function createExploreCodebaseTool(deepseekApiKey: string): AITool {
  return {
    name: 'explore_codebase',
    description:
      'Delegate a code exploration or analysis task to a sub-agent (OpenCode). ' +
      'Use this for investigation tasks that require reading files, searching for ' +
      'patterns, and synthesizing findings. The sub-agent returns an analysis. ' +
      'IMPORTANT: keep each call NARROWLY SCOPED to a single, focused question — it ' +
      'runs under a time limit and a broad "explore the entire project / answer 7 ' +
      'questions" prompt will time out before finishing. Instead of one mega-prompt, ' +
      'make several focused calls (e.g. first "where is the client-profile module and ' +
      'how is it structured?", then "how are file uploads stored for a client?"). Give ' +
      'a clear, specific prompt describing exactly what to look at.',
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
      const model =
        context.deepseekModel && !context.deepseekModel.startsWith('deepseek/')
          ? `deepseek/${context.deepseekModel}`
          : (context.deepseekModel ??
            process.env.EXPLORE_CODEBASE_MODEL ??
            'deepseek/deepseek-v4-pro');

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

      // Per-invocation trace file so we can analyze WHY a run was slow:
      // exact prompt/argv/env, every opencode event with elapsed + inter-event
      // gap, tool-call breakdown, token/cost, and how the run ended.
      const trace = createTrace(workspaceRoot, {
        model,
        dataDir,
        workspaceRoot,
        userPromptLength: prompt.length,
        fullPromptLength: fullPrompt.length,
        fullPrompt,
      });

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
          trace.line(`STDERR ${text.slice(0, 300)}`);
        }
      });

      return asyncStreamEvents(
        child,
        DEFAULT_TIMEOUT_MS,
        () => spawnError,
        trace,
      );
    },
  };
}

interface OpenCodeEvent {
  type: string;
  part?: {
    type?: string;
    text?: string;
    tool?: string;
    reason?: string;
    cost?: number;
    tokens?: {
      total?: number;
      input?: number;
      output?: number;
      reasoning?: number;
      cache?: { read?: number; write?: number };
    };
    state?: {
      status?: string;
      input?: Record<string, unknown>;
    };
  };
}

interface Trace {
  line(msg: string): void;
  event(gapMs: number, elapsedMs: number, ev: OpenCodeEvent): void;
  summary(fields: Record<string, unknown>): void;
}

function createTrace(
  workspaceRoot: string,
  header: Record<string, unknown>,
): Trace {
  const noop: Trace = { line() {}, event() {}, summary() {} };
  let filePath: string;
  try {
    const dir = path.join(workspaceRoot, '.aiprojectmanager', 'explore-logs');
    fs.mkdirSync(dir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    filePath = path.join(dir, `explore-${ts}.log`);
    const { fullPrompt, ...rest } = header as { fullPrompt?: string };
    const headLines = [
      `# explore_codebase trace @ ${new Date().toISOString()}`,
      ...Object.entries(rest).map(([k, v]) => `${k}=${String(v)}`),
      '--- FULL PROMPT SENT TO OPENCODE ---',
      fullPrompt ?? '',
      '--- EVENT STREAM (gap = time since previous event) ---',
      '',
    ].join('\n');
    fs.writeFileSync(filePath, headLines);
  } catch (err) {
    logger.warn(
      `Could not create explore trace file: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return noop;
  }

  const write = (s: string) => {
    try {
      fs.appendFileSync(filePath, s + '\n');
    } catch {
      // best-effort trace; ignore write failures
    }
  };

  return {
    line: (msg) => write(msg),
    event: (gapMs, elapsedMs, ev) => {
      const g = (gapMs / 1000).toFixed(1);
      const e = (elapsedMs / 1000).toFixed(1);
      const part = ev.part ?? {};
      if (ev.type === 'tool_use') {
        write(
          `[${e}s] +${g}s tool_use ${part.tool ?? '?'} [${
            part.state?.status ?? '?'
          }] ${describeToolActivity(part).replace(/^→ /, '')}`,
        );
      } else if (ev.type === 'step_finish') {
        const tk = part.tokens ?? {};
        write(
          `[${e}s] +${g}s step_finish reason=${part.reason} in=${tk.input} out=${tk.output} cacheRead=${tk.cache?.read} cost=${part.cost}`,
        );
      } else if (ev.type === 'step_start') {
        write(`[${e}s] +${g}s step_start`);
      } else if (ev.type === 'text' && part.text) {
        write(`[${e}s] +${g}s text (${part.text.length} chars)`);
      }
    },
    summary: (fields) => {
      write('');
      write('==== SUMMARY ====');
      for (const [k, v] of Object.entries(fields)) {
        write(`${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
      }
    },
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
  trace: Trace,
) {
  const decoder = new TextDecoder();
  let buffer = '';
  let eventCount = 0;
  const finalTextParts: string[] = [];
  const startTime = Date.now();

  // Timing/attribution accumulators for the trace summary.
  let lastEventAt = startTime;
  const toolCounts: Record<string, number> = {};
  let biggestGapMs = 0;
  let biggestGapWhat = '';
  let totalCost = 0;
  let stepCount = 0;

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

    const now = Date.now();
    const gapMs = now - lastEventAt;
    lastEventAt = now;
    trace.event(gapMs, now - startTime, event);

    const part = event.part;
    if (!part) return;

    if (event.type === 'tool_use') {
      const tool = part.tool ?? 'tool';
      toolCounts[tool] = (toolCounts[tool] ?? 0) + 1;
      if (gapMs > biggestGapMs) {
        biggestGapMs = gapMs;
        biggestGapWhat = `before tool_use ${tool}`;
      }
      yield describeToolActivity(part) + '\n';
    } else if (event.type === 'step_finish') {
      stepCount++;
      totalCost += part.cost ?? 0;
      if (gapMs > biggestGapMs) {
        biggestGapMs = gapMs;
        biggestGapWhat = 'before step_finish (model latency)';
      }
    } else if (event.type === 'step_start') {
      if (gapMs > biggestGapMs) {
        biggestGapMs = gapMs;
        biggestGapWhat = 'before step_start (model latency)';
      }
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
  const totalToolCalls = Object.values(toolCounts).reduce((a, b) => a + b, 0);

  const spawnError = getSpawnError();
  if (spawnError) {
    logger.error(
      `opencode never produced output due to spawn error after ${elapsed}s`,
    );
    trace.summary({
      outcome: 'spawn_error',
      error: spawnError.message,
      wallSeconds: elapsed,
    });
    yield `\n[explore_codebase failed to start: ${spawnError.message}]`;
    return;
  }

  logger.log(
    `asyncStreamEvents: stdout ended after ${elapsed}s (${eventCount} events, ${finalTextParts.length} text parts)`,
  );

  const outcome = timedOut
    ? 'timeout'
    : exitCode !== 0
      ? `exit_${exitCode}`
      : 'ok';

  trace.summary({
    outcome,
    wallSeconds: elapsed,
    events: eventCount,
    steps: stepCount,
    totalToolCalls,
    toolCounts,
    biggestGapSeconds: (biggestGapMs / 1000).toFixed(1),
    biggestGapWhat,
    approxCostUsd: totalCost.toFixed(4),
    finalTextChars: finalTextParts.join('').length,
  });

  if (timedOut) {
    logger.error(
      `opencode timed out after ${elapsed}s (${eventCount} events, ` +
        `${totalToolCalls} tool calls, biggest gap ${(biggestGapMs / 1000).toFixed(1)}s ${biggestGapWhat})`,
    );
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
    logger.log(
      `opencode done in ${elapsed}s — ${eventCount} events, ${totalToolCalls} tool calls, ${toolCounts ? JSON.stringify(toolCounts) : ''}`,
    );
  }
}

export let exploreCodebaseTool: AITool;

export function initExploreCodebaseTool(deepseekApiKey: string): AITool {
  exploreCodebaseTool = createExploreCodebaseTool(deepseekApiKey);
  return exploreCodebaseTool;
}
