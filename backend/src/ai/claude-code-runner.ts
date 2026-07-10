import { Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const logger = new Logger('ClaudeCodeRunner');

const DEFAULT_TIMEOUT_MS = Number(
  process.env.CLAUDE_CODE_TIMEOUT_MS ?? 600_000,
);

/**
 * Confine Claude Code to the workspace. Claude has a built-in working-directory
 * sandbox that blocks file access outside `cwd` — but only when NOT running in
 * `bypassPermissions` mode. We also isolate from the user's global
 * `~/.claude/settings.json` (via `--setting-sources project`) so its allowlist
 * (e.g. `Read(//tmp/**)`) can't punch holes. This writes the project-scoped
 * settings file so the confinement holds even for manual `claude` runs here.
 */
function ensureClaudeSettings(workspaceRoot: string): void {
  const settingsPath = path.join(workspaceRoot, '.claude', 'settings.json');
  if (fs.existsSync(settingsPath)) return;
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }, null, 2),
  );
}

export interface ClaudeRunEvent {
  kind: 'meta' | 'event' | 'stderr' | 'error' | 'done';
  data: Record<string, unknown>;
}

interface RunOptions {
  workspaceRoot: string;
  apiKey: string;
  baseUrl?: string;
  model?: string;
  prompt: string;
}

export async function* runClaudeCode(
  options: RunOptions,
): AsyncIterable<ClaudeRunEvent> {
  const { workspaceRoot, apiKey, baseUrl, prompt } = options;
  const model = options.model ?? 'deepseek-v4-pro';

  if (!apiKey) {
    yield {
      kind: 'error',
      data: { message: 'No ANTHROPIC_API_KEY configured on the server.' },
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

  ensureClaudeSettings(workspaceRoot);

  logger.log(
    `Spawning: claude -p (cwd=${workspaceRoot}, model=${model}, baseUrl=${baseUrl ?? 'default'})`,
  );

  const child = spawn(
    'claude',
    [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      model,
      '--permission-mode',
      'acceptEdits',
      '--setting-sources',
      'project',
    ],
    {
      cwd: workspaceRoot,
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: apiKey,
        ...(baseUrl ? { ANTHROPIC_BASE_URL: baseUrl } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const startTime = Date.now();
  logger.log(`claude PID: ${child.pid ?? 'unknown'}`);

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
      `claude spawn error: ${err.message}` +
        ('code' in err ? ` (code=${(err as NodeJS.ErrnoException).code})` : ''),
    );
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    logger.error(`claude PID ${child.pid} exceeded timeout — killing`);
    child.kill('SIGKILL');
  }, DEFAULT_TIMEOUT_MS);

  const stderrChunks: string[] = [];
  const decoder = new TextDecoder();

  const stdout = child.stdout;
  if (!stdout) {
    clearTimeout(timer);
    yield { kind: 'error', data: { message: 'No stdout from claude.' } };
    return;
  }

  const stderr = child.stderr;

  const queue: ClaudeRunEvent[] = [];
  let resolveNext: (() => void) | null = null;
  let finished = false;

  const push = (event: ClaudeRunEvent) => {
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
        yield queue.shift() as ClaudeRunEvent;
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
        message: `Failed to start claude: ${(spawnError as Error).message}`,
        hint: 'Ensure the `claude` binary is on the backend process PATH.',
      },
    };
  }

  logger.log(
    `claude finished in ${(elapsedMs / 1000).toFixed(1)}s — ${eventCount} events (exit=${exitCode}, timedOut=${timedOut})`,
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
