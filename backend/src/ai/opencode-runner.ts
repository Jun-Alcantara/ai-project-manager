import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const logger = new Logger('OpenCodeRunner');

const DEFAULT_TIMEOUT_MS = Number(process.env.OPENCODE_TIMEOUT_MS ?? 600_000);

export interface OpenCodeRunEvent {
  kind: 'meta' | 'event' | 'stderr' | 'error' | 'done';
  data: Record<string, unknown>;
}

interface RunOptions {
  workspaceRoot: string;
  apiKey: string;
  model?: string;
  prompt: string;
}

export async function* runOpenCode(
  options: RunOptions,
): AsyncIterable<OpenCodeRunEvent> {
  const { workspaceRoot, apiKey, prompt } = options;
  const model = options.model ?? 'deepseek/deepseek-v4-pro';

  if (!apiKey) {
    yield {
      kind: 'error',
      data: { message: 'No DEEPSEEK_API_KEY configured on the server.' },
    };
    return;
  }

  if (!fs.existsSync(workspaceRoot)) {
    yield {
      kind: 'error',
      data: { message: `Workspace directory does not exist: ${workspaceRoot}` },
    };
    return;
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-direct-'));

  logger.log(
    `Spawning: opencode run --dir ${workspaceRoot} --model ${model} (XDG_DATA_HOME=${dataDir})`,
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
      prompt,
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

  const startTime = Date.now();
  logger.log(`opencode PID: ${child.pid ?? 'unknown'}`);

  yield {
    kind: 'meta',
    data: {
      pid: child.pid ?? null,
      model,
      workspaceRoot,
      startedAt: new Date(startTime).toISOString(),
    },
  };

  let spawnError: Error | null = null;
  child.on('error', (err) => {
    spawnError = err;
    logger.error(
      `opencode spawn error: ${err.message}` +
        ('code' in err ? ` (code=${(err as NodeJS.ErrnoException).code})` : ''),
    );
  });

  child.on('close', () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    logger.error(`opencode PID ${child.pid} exceeded timeout — killing`);
    child.kill('SIGKILL');
  }, DEFAULT_TIMEOUT_MS);

  const stderrChunks: string[] = [];
  const decoder = new TextDecoder();

  const stdout = child.stdout;
  if (!stdout) {
    clearTimeout(timer);
    yield { kind: 'error', data: { message: 'No stdout from opencode.' } };
    return;
  }

  const stderr = child.stderr;

  const queue: OpenCodeRunEvent[] = [];
  let resolveNext: (() => void) | null = null;
  let finished = false;

  const push = (event: OpenCodeRunEvent) => {
    queue.push(event);
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  };

  if (stderr) {
    stderr.on('data', (chunk: Uint8Array) => {
      const text = decoder.decode(chunk, { stream: true });
      stderrChunks.push(text);
      const trimmed = text.trim();
      if (trimmed) {
        logger.debug(`stderr: ${trimmed}`);
        push({ kind: 'stderr', data: { text: trimmed } });
      }
    });
  }

  let buffer = '';
  let eventCount = 0;

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    eventCount++;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      push({ kind: 'event', data: parsed });
    } catch {
      push({ kind: 'event', data: { type: 'raw', text: trimmed } });
    }
  };

  stdout.on('data', (chunk: Uint8Array) => {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) handleLine(line);
  });

  const closed = new Promise<number>((resolve) => {
    child.on('close', (code) => {
      if (buffer.trim()) handleLine(buffer);
      finished = true;
      resolve(code ?? 0);
    });
  });

  let exitCode = 0;
  const closedWrapped = closed.then((code) => {
    exitCode = code;
    if (resolveNext) {
      resolveNext();
      resolveNext = null;
    }
  });

  try {
    while (true) {
      if (queue.length > 0) {
        yield queue.shift() as OpenCodeRunEvent;
        continue;
      }
      if (finished) break;
      await new Promise<void>((resolve) => {
        resolveNext = resolve;
      });
    }
  } finally {
    clearTimeout(timer);
  }

  await closedWrapped;

  const elapsedMs = Date.now() - startTime;

  if (spawnError) {
    yield {
      kind: 'error',
      data: {
        message: `Failed to start opencode: ${(spawnError as Error).message}`,
        hint: 'Ensure the `opencode` binary is on the backend process PATH.',
      },
    };
  }

  logger.log(
    `opencode finished in ${(elapsedMs / 1000).toFixed(1)}s — ${eventCount} events (exit=${exitCode}, timedOut=${timedOut})`,
  );

  yield {
    kind: 'done',
    data: {
      exitCode,
      timedOut,
      eventCount,
      elapsedMs,
      stderr: stderrChunks.join('').trim() || null,
    },
  };
}
