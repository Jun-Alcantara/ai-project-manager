import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import { resolveSafePath } from './path-sandbox';
import type { AITool } from './tool.interface';

const MAX_FILE_SIZE = 100_000;

export const readFileTool: AITool = {
  name: 'read_file',
  description:
    'Read the contents of a file. Use start_line and end_line to read a specific range of lines.',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'Path to the file relative to the workspace root',
      },
      start_line: {
        type: 'number',
        description: 'First line to read (1-based, optional)',
      },
      end_line: {
        type: 'number',
        description: 'Last line to read (1-based, inclusive, optional)',
      },
    },
    required: ['path'],
  },
  async execute(input, context) {
    const filePath = input.path as string;
    const startLine = (input.start_line as number) ?? undefined;
    const endLine = (input.end_line as number) ?? undefined;

    const safePath = resolveSafePath(context.workspaceRoot, filePath);

    const stat = fs.statSync(safePath);
    if (stat.isDirectory()) {
      throw new Error(`"${filePath}" is a directory, not a file`);
    }
    if (stat.size > MAX_FILE_SIZE) {
      throw new Error(
        `File too large (${(stat.size / 1024).toFixed(0)}KB, max ${MAX_FILE_SIZE / 1024}KB)`,
      );
    }

    const content = fs.readFileSync(safePath, 'utf-8');
    const lines = content.split('\n');

    if (startLine !== undefined || endLine !== undefined) {
      const start = Math.max(1, startLine ?? 1);
      const end = Math.min(lines.length, endLine ?? lines.length);

      if (start > lines.length) {
        throw new Error(
          `start_line ${start} exceeds file length (${lines.length} lines)`,
        );
      }

      const selected = lines.slice(start - 1, end);
      const result = selected
        .map((line, i) => `${String(start + i).padStart(4, ' ')}| ${line}`)
        .join('\n');

      return `File: ${filePath} (lines ${start}-${end} of ${lines.length})\n\n${result}`;
    }

    const numbered = lines
      .map((line, i) => `${String(i + 1).padStart(4, ' ')}| ${line}`)
      .join('\n');

    return `File: ${filePath} (${lines.length} lines)\n\n${numbered}`;
  },
};

export const listDirectoryTool: AITool = {
  name: 'list_directory',
  description:
    'List the contents of a directory. Returns file/directory names with type indicators.',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description:
          'Directory path relative to the workspace root. Defaults to root.',
      },
    },
  },
  async execute(input, context) {
    const dirPath = (input.path as string) || '.';
    const safePath = resolveSafePath(context.workspaceRoot, dirPath);

    const stat = fs.statSync(safePath);
    if (!stat.isDirectory()) {
      throw new Error(`"${dirPath}" is not a directory`);
    }

    const entries = fs.readdirSync(safePath, { withFileTypes: true });
    const lines = entries.map((entry) => {
      const prefix = entry.isDirectory() ? '📁' : '📄';
      return `  ${prefix} ${entry.name}`;
    });

    const header = `Directory: ${dirPath === '.' ? '/' : dirPath} (${entries.length} entries)`;
    return [header, ...lines].join('\n');
  },
};

export const searchCodeTool: AITool = {
  name: 'search_code',
  description:
    'Search for a text or regex pattern in the workspace. Returns matching file paths and line numbers with surrounding context.',
  inputSchema: {
    type: 'object',
    properties: {
      pattern: {
        type: 'string',
        description: 'Text or regex pattern to search for',
      },
      path: {
        type: 'string',
        description:
          'Relative directory or file path within the workspace (e.g., "backend/src" or "README.md"). Do NOT use absolute paths. Defaults to entire workspace.',
      },
      file_types: {
        type: 'string',
        description:
          'Comma-separated file extensions to filter (e.g., ".ts,.tsx,.json"). Defaults to all text files.',
      },
    },
    required: ['pattern'],
  },
  async execute(input, context) {
    const pattern = input.pattern as string;
    const searchPath = (input.path as string) || '.';
    const fileTypes = (input.file_types as string) || undefined;

    const safePath = resolveSafePath(context.workspaceRoot, searchPath);

    const args = ['--json', '--max-count=20', '--no-heading', '-n'];

    if (fileTypes) {
      const types = fileTypes.split(',').map((t) => t.trim());
      for (const type of types) {
        const ext = type.startsWith('.') ? type.slice(1) : type;
        args.push('--type-add', `custom:*.${ext}`, '--type', 'custom');
      }
    }

    args.push('--', pattern, safePath);

    return new Promise<string>((resolve, reject) => {
      const child = spawn('rg', args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';

      child.on('error', (err) => {
        reject(new Error(`Search failed: ${err.message}`));
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      child.on('close', (code) => {
        if (code === 1) {
          resolve(`No matches found for "${pattern}"`);
          return;
        }

        if (code !== 0 && code !== null) {
          resolve(`Search failed: ${stderr || `exit code ${code}`}`);
          return;
        }

        if (!stdout.trim()) {
          resolve(`No matches found for "${pattern}"`);
          return;
        }

        const results: string[] = [];
        const lines = stdout.trim().split('\n');

        for (const line of lines) {
          try {
            const entry = JSON.parse(line);
            if (entry.type === 'match') {
              const file = entry.data.path.text
                .replace(safePath, '')
                .replace(/^\//, '');
              const lineNum = entry.data.line_number;
              const matchText = entry.data.lines.text.trim();
              results.push(`${file}:${lineNum}: ${matchText}`);
            }
          } catch {
            results.push(line);
          }
        }

        if (results.length === 0) {
          resolve(`No matches found for "${pattern}"`);
          return;
        }

        const header = `Search results for "${pattern}" (${results.length} matches):`;
        resolve([header, ...results.slice(0, 50)].join('\n'));
      });
    });
  },
};

export const writeDocumentTool: AITool = {
  name: 'write_document',
  description:
    'Create or overwrite a Markdown (.md) document in the workspace. Use this to save ' +
    'deliverables such as requirements documents, specifications, process notes, or reports. ' +
    'Only .md files are allowed. Paths are relative to the workspace root.',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description:
          'Destination path relative to the workspace root, e.g. "docs/requirements.md". Must end in .md.',
      },
      content: {
        type: 'string',
        description: 'Full Markdown content to write to the file.',
      },
    },
    required: ['path', 'content'],
  },
  execute(input, context) {
    const requestedPath = input.path as string;
    const content = (input.content as string) ?? '';

    if (!requestedPath.toLowerCase().endsWith('.md')) {
      return Promise.resolve('Error: only .md files can be written.');
    }
    if (requestedPath.includes('..')) {
      return Promise.resolve('Error: path traversal is not allowed.');
    }

    const cleanPath = requestedPath.replace(/^[/\\]+/, '');
    const lowerPath = cleanPath.toLowerCase();
    if (
      lowerPath.startsWith('frontend/') ||
      lowerPath.startsWith('backend/') ||
      lowerPath === 'frontend' ||
      lowerPath === 'backend'
    ) {
      return Promise.resolve(
        'Error: cannot write inside frontend/ or backend/ directories.',
      );
    }

    const workspaceRoot = path.resolve(context.workspaceRoot);
    const absolutePath = path.resolve(workspaceRoot, cleanPath);
    if (
      absolutePath !== workspaceRoot &&
      !absolutePath.startsWith(workspaceRoot + path.sep)
    ) {
      return Promise.resolve('Error: path must be within the workspace.');
    }

    const dir = path.dirname(absolutePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(absolutePath, content, 'utf-8');

    return Promise.resolve(
      `Wrote ${content.length} characters to ${cleanPath}`,
    );
  },
};

export const fileExplorationTools: AITool[] = [
  readFileTool,
  listDirectoryTool,
  searchCodeTool,
];
