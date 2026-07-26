import * as fs from 'fs';
import { resolveSafePath } from './path-sandbox';
import type { AITool } from './tool.interface';

function parseImports(filePath: string, workspaceRoot: string): string[] {
  const safePath = resolveSafePath(workspaceRoot, filePath);
  let content: string;
  try {
    content = fs.readFileSync(safePath, 'utf-8');
  } catch {
    return [];
  }

  const sources = new Set<string>();

  // import { ... } from "..." / side-effect import "..." / export { ... } from "..."
  const fromRegex =
    /(?:import|export)\s+(?:(?:type\s+)?(?:\{[^}]*\}|[^'";\s]+|\*\s+as\s+\w+)\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = fromRegex.exec(content)) !== null) {
    sources.add(match[1]);
  }

  // import("...")
  const dynamicRegex = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = dynamicRegex.exec(content)) !== null) {
    sources.add(match[1]);
  }

  // require("...")
  const requireRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = requireRegex.exec(content)) !== null) {
    sources.add(match[1]);
  }

  const imports: string[] = [];
  for (const source of sources) {
    if (source.startsWith('.') || source.startsWith('@')) {
      imports.push(source);
    } else {
      // External package — extract just the package name
      const pkgMatch = source.match(/^(@[^/]+\/[^/]+|[^/]+)/);
      imports.push(pkgMatch ? pkgMatch[0] : source);
    }
  }

  return imports;
}

export const listImportsTool: AITool = {
  name: 'list_imports',
  description:
    'List every module and file that a given source file imports. ' +
    'Returns a classified list split into local imports (relative or alias, ' +
    'e.g. "../utils", "@/lib/api") and external packages (e.g. "react", "lodash/debounce"). ' +
    'Covers static import, dynamic import(), export-from, and require() patterns.',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description:
          'Path to the file relative to the workspace root (e.g., "frontend/src/components/auth/LoginForm.tsx")',
      },
    },
    required: ['path'],
  },
  async execute(input, context) {
    const filePath = input.path as string;
    const { workspaceRoot } = context;

    const safePath = resolveSafePath(workspaceRoot, filePath);
    if (!fs.existsSync(safePath)) {
      return `Error: file not found: ${filePath}`;
    }

    const imports = parseImports(filePath, workspaceRoot);
    const local = imports.filter((i) => i.startsWith('.') || i.startsWith('@'));
    const external = imports.filter((i) => !i.startsWith('.') && !i.startsWith('@'));

    const cleanPath = filePath.replace(/^[/\\]+/, '');
    let result = `## Imports for \`${cleanPath}\`\n\n`;

    result += `**${imports.length} imports total**`;
    if (local.length > 0) {
      result += ` — ${local.length} local, ${external.length} external\n\n`;
      result += `### Local (${local.length})\n`;
      result += local.map((i) => `- \`${i}\``).join('\n') + '\n\n';
    } else {
      result += '\n\n';
    }
    if (external.length > 0) {
      result += `### External (${external.length})\n`;
      result += external.map((i) => `- \`${i}\``).join('\n') + '\n';
    }
    if (imports.length === 0) {
      result += 'No imports found.\n';
    }

    return result;
  },
};
