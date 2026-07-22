import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import type { AITool, ToolExecutionContext } from './tool.interface';
import { validateUrl } from './url-sandbox';

const MAX_CONTENT_CHARS = 50_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB
const TIMEOUT_MS = 15_000;

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  emDelimiter: '_',
  bulletListMarker: '-',
});

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n\n... (content truncated)';
}

async function fetchWithLimits(
  url: string,
): Promise<{ body: string; finalUrl: string; contentType: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'AiprojectManager/1.0 (AI tool; web_fetch)',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8',
      },
    });

    const contentType =
      response.headers.get('content-type') || 'application/octet-stream';

    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status} ${response.statusText} for "${url}"`,
      );
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Response has no readable body');
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        void reader.cancel();
        throw new Error(
          `Response body exceeds ${MAX_BODY_BYTES / 1024 / 1024}MB limit`,
        );
      }
      chunks.push(value);
    }

    const decoder = new TextDecoder();
    const body = decoder.decode(Buffer.concat(chunks));

    return {
      body,
      finalUrl: response.url,
      contentType,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function isHtmlLike(contentType: string): boolean {
  return (
    contentType.includes('text/html') ||
    contentType.includes('application/xhtml') ||
    contentType.includes('application/xml')
  );
}

interface FormField {
  tag: string;
  type: string;
  name: string;
  id: string;
  placeholder: string;
  required: boolean;
  options?: string[];
  label: string;
}

interface ExtractedForm {
  name: string;
  action: string;
  method: string;
  fields: FormField[];
}

function extractForms(document: Document): ExtractedForm[] {
  const formElements = document.querySelectorAll('form');
  const forms: ExtractedForm[] = [];

  for (const formEl of formElements) {
    const action = formEl.getAttribute('action') || '(none)';
    const method = (formEl.getAttribute('method') || 'get').toUpperCase();
    const ariaLabel =
      formEl.getAttribute('aria-label') || formEl.getAttribute('name') || '';

    const fields: FormField[] = [];

    const inputElements = formEl.querySelectorAll(
      'input, select, textarea, button',
    );

    for (const el of inputElements) {
      const tag = el.tagName.toLowerCase();

      let type = '';
      if (tag === 'input') {
        type = (el as HTMLInputElement).type || 'text';
      } else if (tag === 'select') {
        type = 'select';
      } else if (tag === 'textarea') {
        type = 'textarea';
      } else if (tag === 'button') {
        type = (el as HTMLButtonElement).type || 'submit';
      }

      const name = el.getAttribute('name') || '';
      const id = el.getAttribute('id') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const required = el.hasAttribute('required');

      const labelEl = document.querySelector(`label[for="${id}"]`);
      const label = labelEl?.textContent?.trim() || '';

      let options: string[] | undefined;
      if (tag === 'select') {
        options = [];
        const selectEl = el as HTMLSelectElement;
        for (const opt of selectEl.querySelectorAll('option')) {
          options.push(
            opt.textContent?.trim() || opt.getAttribute('value') || '',
          );
        }
        if (options.length === 0) options = undefined;
      }

      if (!name && !type) continue;

      fields.push({
        tag,
        type,
        name: name || `(unnamed_${type})`,
        id,
        placeholder,
        required,
        ...(options ? { options } : {}),
        label,
      });
    }

    forms.push({
      name: ariaLabel || `Form ${forms.length + 1}`,
      action,
      method,
      fields,
    });
  }

  return forms;
}

function formatForms(forms: ExtractedForm[]): string {
  if (forms.length === 0) return '';

  const lines: string[] = [];
  lines.push(`## Forms (${forms.length} found)`);
  lines.push('');

  for (const form of forms) {
    lines.push(`### ${form.name}`);
    lines.push(`- **Action:** \`${form.action}\``);
    lines.push(`- **Method:** ${form.method}`);
    lines.push(`- **Fields:**`);
    lines.push('');

    for (const field of form.fields) {
      const parts: string[] = [];

      const requiredMark = field.required ? ' *required*' : '';

      if (field.type === 'submit' || field.type === 'button') {
        parts.push(
          `[${field.type}] "${field.label || field.name}"${requiredMark}`,
        );
      } else {
        parts.push(`\`${field.name}\` [${field.type}]${requiredMark}`);
        if (field.label) parts.push(` — ${field.label}`);
        if (field.placeholder)
          parts.push(` — placeholder: "${field.placeholder}"`);
        if (field.options) {
          parts.push(
            ` — options: ${field.options.map((o) => `\`${o}\``).join(', ')}`,
          );
        }
      }

      lines.push(`  - ${parts.join('')}`);
    }

    lines.push('');
  }

  return lines.join('\n');
}

export const webFetchTool: AITool = {
  name: 'web_fetch',
  description: [
    'Visit a URL and extract its content. Returns the page title, readable article text',
    '(converted to markdown), and details of any forms found on the page (including',
    'field names, types, required status, placeholders, and dropdown options).',
    '',
    'Use this tool to:',
    '- Read documentation or blog posts from a URL',
    '- Inspect a web page to understand its forms and input fields',
    '- Extract information from publicly accessible web resources',
    '',
    'Only http and https URLs are supported. The tool prevents access to internal/private',
    'IP addresses.',
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description:
          'The full URL to fetch (e.g. "https://example.com/docs/api"). Must include the scheme.',
      },
    },
    required: ['url'],
  },
  async execute(
    input: Record<string, unknown>,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _context: ToolExecutionContext,
  ): Promise<string> {
    const rawUrl = String(input.url);

    const url = await validateUrl(rawUrl);

    const { body, finalUrl, contentType } = await fetchWithLimits(url);

    if (!isHtmlLike(contentType)) {
      const preview = truncate(body, MAX_CONTENT_CHARS);
      return [
        `# Content from ${finalUrl}`,
        '',
        `**Content-Type:** ${contentType}`,
        '',
        '## Content',
        '',
        '```',
        preview,
        '```',
      ].join('\n');
    }

    /* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
    const dom = new JSDOM(body, { url: finalUrl });
    const document = dom.window.document;
    const title = document.title || new URL(finalUrl).hostname;
    const reader = new Readability(document);
    const article = reader.parse();
    const forms = extractForms(document);

    let contentMarkdown: string;
    if (article?.content) {
      contentMarkdown = turndown.turndown(article.content);
    } else if (article?.textContent) {
      contentMarkdown = article.textContent;
    } else {
      const bodyText = document.body?.textContent?.trim() || '';
      contentMarkdown = bodyText;
    }
    /* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */

    contentMarkdown = truncate(contentMarkdown, MAX_CONTENT_CHARS);

    const output: string[] = [];
    output.push(`# ${title}`);
    output.push('');
    output.push(`**URL:** ${finalUrl}`);
    output.push('');
    output.push('## Content');
    output.push('');
    output.push(contentMarkdown);

    const formsSection = formatForms(forms);
    if (formsSection) {
      output.push('');
      output.push(formsSection);
    }

    return output.join('\n');
  },
};
