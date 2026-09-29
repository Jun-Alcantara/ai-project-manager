import { ConflictException, Injectable } from '@nestjs/common';
import { extname } from 'path';
import { KanbanService } from '../../kanban/kanban.service';
import { TaskEmbeddingService } from '../../embeddings/task-embedding.service';
import { UploadsService } from '../../uploads/uploads.service';
import { WorkspaceLinksService } from './workspace-links.service';
import {
  DocumentsService,
  type MarkdownEditInput,
} from '../../documents/documents.service';
import {
  buildOutline,
  flattenNodes,
  searchBlocks,
  sectionBlockIds,
} from '../../documents/document-tools';
import { FoldersService } from '../../documents/folders.service';
import type { OwnerView } from '../../documents/views';

/** Image mime types Claude's vision input actually accepts. */
const VIEWABLE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

/**
 * Extensions accepted by `attach_task_image`, kept to the same set
 * `VIEWABLE_IMAGE_TYPES` can read back — no point storing an image the agent
 * could never look at again through this plugin.
 */
const ATTACHABLE_IMAGE_EXTENSIONS: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/**
 * Well under the app's general 25MB upload ceiling: base64 in a tool
 * argument is paid for in the calling agent's own context tokens, not just
 * bandwidth, so an oversized image should fail fast with a clear error.
 */
const MAX_ATTACH_IMAGE_BYTES = 5 * 1024 * 1024;

interface ProjectInfo {
  id: string;
  name: string;
  description: string | null;
}

/**
 * An account-scoped session: one user, one working directory. The directory is
 * fixed at connect time rather than passed per call, so a tool can't be aimed
 * at a path the caller never opened.
 */
export interface AccountSession {
  userId: string;
  /** Name of the token this session authenticated with — the agent's name. */
  tokenName?: string | null;
  workspacePath: string | null;
  gitRemote: string | null;
  hostLabel: string | null;
  /** Set when the token is a legacy project-scoped one. */
  pinnedProjectId?: string;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

@Injectable()
export class McpService {
  constructor(
    private readonly kanbanService: KanbanService,
    private readonly taskEmbeddings: TaskEmbeddingService,
    private readonly uploads: UploadsService,
    private readonly workspaceLinks: WorkspaceLinksService,
    private readonly documents: DocumentsService,
    private readonly folders: FoldersService,
  ) {}

  /** Tools for choosing and binding a project. Always available. */
  private readonly linkingTools: McpTool[] = [
    {
      name: 'list_projects',
      description:
        'List the projects this account can reach, newest first. One may be flagged `suggested` with a `suggestedReason` — offer that one as the default instead of asking the user to choose blind. An empty list is not an error: it means the account has no projects yet.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'link_project',
      description:
        'Link the current working directory to a project, so every other tool resolves to it. Takes the project id from list_projects. Relinking replaces any previous link for this directory.',
      inputSchema: {
        type: 'object',
        properties: {
          project_id: {
            type: 'string',
            description: 'Project id, from list_projects',
          },
        },
        required: ['project_id'],
      },
    },
    {
      name: 'current_project',
      description:
        'What this working directory is linked to. Returns {linked: false, hint} when it is not linked, has been moved or renamed, or the project is gone — that is a normal state, not a failure. Call list_projects and link_project to resolve it.',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  private readonly unlinkTool: McpTool = {
    name: 'unlink_project',
    description:
      'Forget which project this working directory is linked to. Does not touch the project or any of its data.',
    inputSchema: { type: 'object', properties: {} },
  };

  private readonly tools: McpTool[] = [
    {
      name: 'get_project_info',
      description:
        'Get information about the current project including its name, description, and ID.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'kanban_manage',
      description: `Manage kanban boards for the current project.

Actions:
- list_boards: get all boards (id, name, description)
- get_board: get a board with all columns and tasks (requires boardId)
- create_board: create a new board with 3 default columns: To Do, In Progress, Done (requires name, optional description)
- update_board: rename a board or update its description (requires boardId, optional name/description)
- delete_board: permanently delete a board and ALL its columns and tasks (requires boardId)
- create_column: add a new column to a board (requires boardId, name, optional position)
- update_column: rename a column (requires boardId, columnId, name)
- delete_column: delete a column and ALL its tasks (requires boardId, columnId)
- create_task: create a task in a column (requires boardId, columnId, title, optional description, optional technicalNotes, optional acceptanceCriteria, optional branch, optional position, optional parentTaskId to nest it as a subtask). Nesting is one level deep only: passing the id of a task that is itself a subtask is rejected. The reference is assigned automatically and comes back on the created task, along with a _link to the card.
- update_task: update a task's title, description, technical notes, acceptance criteria, branch, or blocker (identify the task, plus optional title/description/technicalNotes/acceptanceCriteria/branch/blockedByReference)
- patch_task_body: edit part of a task's description, technicalNotes or acceptanceCriteria in place, instead of resending the whole field. Takes the task identity, field ("description", "technicalNotes" or "acceptanceCriteria"), and edits — an ordered list of {find, replace} pairs, each an exact string match against the current stored markdown, applied in sequence. Every find must match exactly once: if one is missing or appears more than once, the entire call fails and nothing is written, so a failed patch never leaves a half-edited body. Use this for every change to a body that already has content; update_task's whole-field write is for creating a body or replacing one on purpose.
- move_task: move a task to a different column (identify the task, plus columnId and optional position — it goes to the bottom of the column if position is omitted)
- delete_task: delete a task and ALL its subtasks (requires boardId, taskId)
- get_task: get task with its comments, subtasks (id, reference, and title only — call get_task with a subtask's reference for its own body), ancestor chain, and the board and columns it lives on (identify the task)
- create_comment: add a comment to a task (identify the task, plus content)

IDENTIFYING A TASK:
update_task, move_task, get_task and create_comment take the task either way:
- reference: the human-readable id shown on the card, e.g. "APRAS-001". Found anywhere in the project, so no boardId is needed. Use this when the user quoted an id.
- taskId + boardId: the uuids, as returned by get_board.
Every task has a reference, assigned at creation from the project's initials and a running number. It never changes and is never reused, so it is safe to put in a branch name or a commit message.

THE BRANCH FIELD:
branch holds the git branch the work for this task lives on. Set it when you cut the branch; clear it by passing an empty string. It is a plain branch name (feature/apras-001-rfid-tap), not a URL and not a remote.

BLOCKERS:
blockedByReference names the one task that has to land before this one can start, by its reference ("APRAS-001"). It may be any task in the project, on any board. Clear it by passing an empty string. A task cannot block itself, and a chain that would loop back on itself is rejected.

THE THREE PARTS OF A TASK:
A task has three separate bodies, shown as tabs in its card. Keep them apart.
- description: what must be true and why, for whoever decides whether this gets built. No code, no class or table names, no framework vocabulary, no file paths.
- technicalNotes: what the implementer needs — the files and modules involved, what already exists to reuse, constraints and gotchas found while researching.
- acceptanceCriteria: how anyone can tell it is done — a checklist of observable outcomes, one "- [ ] " item each, each checkable by a reviewer without reading the code. No implementation detail; that belongs in technicalNotes. Do not also repeat them as a heading inside description — the field is the one place they live.
Every path in technicalNotes MUST be relative to the project root (src/kanban/kanban.service.ts), never absolute (/home/someone/projects/...). An absolute path leaks one machine's layout and is wrong for everyone else who clones the repo. The same goes for localhost URLs and personal directory names.

EDITING A BODY IN PLACE:
A body you did not just write belongs to whoever wrote it — patch it, do not replace it. Copy each find verbatim out of a fresh get_task rather than retyping it or reusing text from earlier in the conversation: a card someone has opened in the browser comes back through the editor's markdown serialiser, and its spacing, list markers and escaping may differ from what was originally sent. Include the heading above a line, or the line after it, when a bare bullet would match in more than one place. There is no insert-at-a-point mode: to add a line, put the line before it in find and repeat that line plus the new one in replace. Deleting a numbered item means renumbering the ones that follow, in the same call. If a find fails to match, re-read the body — never fall back to update_task, which would overwrite everything anyone else has changed since.

DESCRIPTION & COMMENT FORMATTING:
Task descriptions, technical notes, acceptance criteria, and comments are displayed in a BlockNote rich-text editor. Write them as GitHub-Flavored Markdown — the editor parses that markdown into blocks, so anything outside the syntax below (raw HTML, footnotes, nested tables, LaTeX) is dropped or flattened to plain text. Supported syntax:

HEADINGS:
# H1 (top-level)    ## H2 (section)    ### H3 (subsection)
BlockNote renders headings one through six; prefer ## and ### inside a description.

TEXT STYLES:
**bold**   _italic_   ~~strikethrough~~   \`inline code\`

CODE BLOCKS (always tag the language so it highlights):
\`\`\`typescript
const x = 1;
\`\`\`

LISTS:
- bullet item
1. numbered item
- [ ] unchecked task
- [x] completed task

TABLES:
| Col A | Col B |
|-------|-------|
| val1  | val2  |

BLOCKQUOTES:
> quoted text

LINKS AND IMAGES:
[label](https://example.com)    ![alt](https://example.com/img.png)

DIVIDER:
---

BEST PRACTICES:
- Give every non-trivial task a structured description: a short overview paragraph, then ## sections such as Overview, Behaviour, Notes. Acceptance criteria have their own field — do not open a section for them here.
- Write acceptanceCriteria as a "- [ ] " checklist; the items stay checkable in the editor. Use checklists for action items too.
- Use tables for structured data (endpoints, config values, options).
- Use fenced code blocks with a language for snippets, commands, and terminal output.
- Separate blocks with a blank line; the parser needs it to end a list or paragraph.
- For a short or trivial task a couple of plain sentences is fine — do not over-format.`,
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform',
            enum: [
              'list_boards', 'get_board', 'create_board', 'update_board',
              'delete_board', 'create_column', 'update_column', 'delete_column',
              'create_task', 'update_task', 'patch_task_body', 'move_task',
              'delete_task', 'get_task', 'create_comment',
            ],
          },
          boardId: { type: 'string', description: 'Board ID' },
          columnId: { type: 'string', description: 'Column ID' },
          taskId: {
            type: 'string',
            description: 'Task ID (uuid) — pair it with boardId',
          },
          reference: {
            type: 'string',
            description:
              'Human-readable task id, e.g. "APRAS-001". An alternative to taskId for get_task, update_task, move_task and create_comment; it is resolved across the whole project, so no boardId is needed.',
          },
          parentTaskId: {
            type: 'string',
            description:
              'Parent task ID (optional for create_task) — nests the new task as a subtask instead of a board card. Must be a top-level task; subtasks cannot have subtasks.',
          },
          name: { type: 'string', description: 'Board or column name' },
          title: { type: 'string', description: 'Task title' },
          description: {
            type: 'string',
            description:
              'Task description as GitHub-Flavored Markdown, rendered in a BlockNote rich-text editor. The stakeholder-facing body — see THE THREE PARTS OF A TASK in the tool description.',
          },
          technicalNotes: {
            type: 'string',
            description:
              'The implementer-facing body of the task (optional for create_task, update_task), same markdown support as the description. Files, modules, existing pieces to reuse, constraints. Every path relative to the project root, never absolute.',
          },
          acceptanceCriteria: {
            type: 'string',
            description:
              'How anyone can tell the task is done (optional for create_task, update_task) — a markdown checklist of observable outcomes, one "- [ ] " item each, checkable without reading the code. No implementation detail.',
          },
          branch: {
            type: 'string',
            description:
              'Git branch the work for this task lives on (optional for create_task, update_task). A plain branch name; pass an empty string to clear it.',
          },
          blockedByReference: {
            type: 'string',
            description:
              'Reference of the task that blocks this one, e.g. "APRAS-001" (optional for create_task, update_task). Any task in the project, on any board. Pass an empty string to clear it.',
          },
          content: {
            type: 'string',
            description:
              'Comment content as GitHub-Flavored Markdown, rendered in a BlockNote rich-text editor. Same supported syntax as a task description.',
          },
          field: {
            type: 'string',
            enum: ['description', 'technicalNotes', 'acceptanceCriteria'],
            description:
              'Which body patch_task_body edits — the stakeholder-facing description, the implementer-facing technicalNotes, or the acceptanceCriteria checklist.',
          },
          edits: {
            type: 'array',
            description:
              'Ordered find/replace pairs for patch_task_body, applied in sequence to the current stored markdown. Every find must appear exactly once in the body as it stands; if any is missing or matches more than once, the whole call fails and the field is left untouched.',
            items: {
              type: 'object',
              properties: {
                find: {
                  type: 'string',
                  description:
                    'Exact text to replace, copied verbatim from a fresh get_task — every space, list marker, blank line and line break. Extend it with surrounding lines until it appears exactly once.',
                },
                replace: {
                  type: 'string',
                  description:
                    'What that text becomes. An empty string deletes it.',
                },
              },
              required: ['find', 'replace'],
            },
          },
          position: { type: 'number', description: 'Column or task position' },
        },
        required: ['action'],
      },
    },
    {
      name: 'search_tasks',
      description: `Find tasks by meaning rather than by exact wording. Search this before enumerating boards with kanban_manage get_board — it returns the specific passage that matched, so you can decide which tickets are worth reading in full.

Each result carries the task's \`reference\`, so the follow-up is \`kanban_manage\` with action \`get_task\` and that reference.

Written for natural language: describe the concept you are looking for ("how do we avoid refetching the whole board", "the decision about token storage") rather than guessing keywords. Matches are made against the title, the description, the technical notes, the acceptance criteria, and comments; \`sourceType\` on each result says which.

Two things to read carefully in the response:
- \`indexedTaskCount\` — only tasks a human has indexed from the web UI are searchable. When this is 0 the project has nothing indexed at all, which is NOT the same as "no such task exists"; a \`hint\` explaining that comes back with it. Say so rather than reporting the task is missing.
- \`stale: true\` on a result — that ticket was edited after it was indexed, so the passage may be out of date. Pull the current version with get_task before relying on it.`,
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'What to look for, in natural language. Describe the concept, not keywords.',
          },
          limit: {
            type: 'number',
            description: 'Maximum results to return. Default 8, maximum 25.',
          },
          boardId: {
            type: 'string',
            description:
              'Restrict the search to one board. Omit to search every board in the project.',
          },
          includeComments: {
            type: 'boolean',
            description:
              'Whether to search comment threads as well as the ticket bodies. Default true.',
          },
          minScore: {
            type: 'number',
            description:
              'Cosine similarity floor between 0 and 1. Default 0.3. Raise it if results are too loose, lower it if a search you expect to match comes back empty.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'get_task_image',
      description: `Fetch an image attachment so you can actually see it — not just its url.

A task or comment body can reference an image as \`![alt](url)\` or as an image block. get_task and get_board hand that url back as plain text, which is a reference, not something you can look at. Call this with that exact url to get the image itself back as visible content.

Only jpeg, png, gif and webp are viewable this way. Other attachment types — pdf, video, audio, zip, or an image format outside that list — cannot be viewed through this tool; there is currently no way to see or read those, only to know they exist.`,
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description:
              'The exact attachment url copied from a task or comment body.',
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'attach_task_image',
      description: `Upload an image and get back a url for it — a screenshot, a diagram, a file from the repo.

This only stores the image; it does not touch any task. Put the returned url into a body yourself, as \`![alt](url)\`, with update_task, patch_task_body, or create_comment — the same as any other image.

Give it either \`filePath\` (an absolute path on this machine — the plugin reads and encodes the file itself, so you never handle the bytes) or \`data\`+\`filename\` (base64 bytes you already have). Prefer \`filePath\` whenever the image already exists on disk — a Playwright screenshot, a file from the repo — it is both simpler and more reliable than reproducing base64 by hand.

Only jpeg, png, gif and webp are accepted, matching what get_task_image can read back. Max 5MB — resize anything bigger before calling this.`,
      inputSchema: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
            description:
              'Absolute path to an image file on this machine, read and encoded locally by the plugin. Preferred over data for anything already on disk.',
          },
          data: {
            type: 'string',
            description:
              'Base64-encoded image bytes, no `data:` url prefix. Only needed when filePath is not usable — e.g. bytes that exist only in memory.',
          },
          filename: {
            type: 'string',
            description:
              'Filename with extension, e.g. "screenshot.png" — the extension determines the accepted type. Required with data; ignored when filePath is given, since the file\'s own basename is used instead.',
          },
        },
      },
    },
    {
      name: 'list_documents',
      description: `List every document in the current project that you have access to — owned outright, or shared with you directly or through the folder it sits in.

Each entry has the document's id (needed for get_document), title, folder ({id, name}, or null if it sits at the project root), owner, and accessLevel ("owner", "edit", or "view"). An empty list does not mean the project has no documents — a document is private until its owner shares it or its folder, so this only ever shows what you can actually reach.`,
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_document',
      description: `Read one document's content and metadata by its id, from list_documents.

Content comes back as GitHub-Flavored Markdown — the same format task descriptions use. An image inside it shows as \`![alt](url)\`, which is a reference, not something you can see; call get_document_image with that exact url to view it.

A document you have no access to reads as "Document not found", the same as one that does not exist — it never reveals that a document is there but private.`,
      inputSchema: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: 'Document id, from list_documents.',
          },
        },
        required: ['documentId'],
      },
    },
    {
      name: 'get_document_image',
      description: `Fetch an image attachment from a document's content so you can actually see it — not just its url.

get_document hands an embedded image back as \`![alt](url)\`, which is plain text. Call this with that exact url to get the image itself back as visible content.

Only jpeg, png, gif and webp are viewable this way. Other attachment types — pdf, video, audio, zip, or an image format outside that list — cannot be viewed through this tool; there is currently no way to see or read those, only to know they exist.`,
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: "The exact attachment url copied from a document's content.",
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'get_document_outline',
      description: `A document's layout without its text: every heading with its words, its block id, and how many blocks sit under it (until the next heading of the same or a higher level).

Use this on a long document to decide which part to read, then fetch just that part with get_document_blocks (underHeading = a heading's id). Much cheaper than get_document, which returns everything. leadingBlocks counts the blocks before the first heading.`,
      inputSchema: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: 'Document id, from list_documents.',
          },
        },
        required: ['documentId'],
      },
    },
    {
      name: 'search_document',
      description: `Find the blocks of one document that contain a word or phrase, without reading the whole document.

This is a literal text match (case and spacing ignored), not a search by meaning — search for words that would actually appear in the text, and try a shorter or different phrase if nothing comes back. Each match comes with its markdown, its block id and version (what edit_document_blocks needs), the nearest heading above it, and a short excerpt of the blocks before and after it.`,
      inputSchema: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: 'Document id, from list_documents.',
          },
          query: {
            type: 'string',
            description: 'The word or phrase to look for.',
          },
          limit: {
            type: 'number',
            description: 'Most matches to return. Default 20, max 50.',
          },
        },
        required: ['documentId', 'query'],
      },
    },
    {
      name: 'get_document_blocks',
      description: `Read only part of a document: specific blocks by id, or one heading's whole section. Pass exactly one of ids or underHeading.

Each block comes back with its id, parentId, depth (0 = top level), type, version and markdown. A block's markdown is its own content only — blocks nested under it (sub-bullets, say) are separate entries right after it. The version is what edit_document_blocks needs as expectedVersion. At most 200 blocks are returned; truncated says there were more.`,
      inputSchema: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: 'Document id, from list_documents.',
          },
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Block ids to read.',
          },
          underHeading: {
            type: 'string',
            description:
              'A heading block id (from get_document_outline): returns the heading and everything under it.',
          },
          includeChildren: {
            type: 'boolean',
            description:
              'With ids: also return the blocks nested under them. Default true.',
          },
        },
        required: ['documentId'],
      },
    },
    {
      name: 'edit_document_blocks',
      description: `Change a document block by block, in markdown: replace a block's content, insert new blocks, or delete blocks. Edits apply in order, all or nothing.

- replace { id, expectedVersion, markdown }: replaces that block's own content; blocks nested under it are kept. If the markdown holds several blocks, the first replaces the block and the rest are inserted right after it.
- insert { markdown, afterId?, position? }: new blocks go right after afterId, as its siblings; without afterId, at the "start" or "end" (default) of the document.
- delete { id, expectedVersion }: removes the block and everything nested under it.

expectedVersion is the block's version from get_document_blocks or search_document. If anyone changed one of those blocks since you read it — the user may be editing in the browser — the whole call is refused and lists the conflicts: re-read those blocks, apply your change to their current content, and try again. Never retry with a guessed version.

Prefer small, targeted edits over rewriting whole sections. Every call is saved as its own version in the document's History, so the user can see exactly what you changed and restore the old text.`,
      inputSchema: {
        type: 'object',
        properties: {
          documentId: {
            type: 'string',
            description: 'Document id, from list_documents.',
          },
          edits: {
            type: 'array',
            description: 'Up to 50 edits, applied in order.',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['replace', 'insert', 'delete'] },
                id: {
                  type: 'string',
                  description: 'The block to replace or delete.',
                },
                expectedVersion: {
                  type: 'number',
                  description:
                    'The block version you read. Required for replace and delete.',
                },
                markdown: {
                  type: 'string',
                  description: 'New content. Required for replace and insert.',
                },
                afterId: {
                  type: 'string',
                  description: 'insert: put the new blocks right after this one.',
                },
                position: {
                  type: 'string',
                  enum: ['start', 'end'],
                  description: 'insert without afterId: where in the document.',
                },
              },
              required: ['op'],
            },
          },
        },
        required: ['documentId', 'edits'],
      },
    },
    {
      name: 'create_document',
      description: `Create a new document in the current project from a title and markdown. You become its owner and it is private to you until shared, like any document.

folderId (from list_documents' folder ids) puts it in a folder you can create in; without it the document sits at the project root.`,
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Up to 200 characters.' },
          markdown: {
            type: 'string',
            description: 'The body, as GitHub-flavored markdown.',
          },
          folderId: { type: 'string', description: 'Optional folder id.' },
        },
        required: ['title'],
      },
    },
  ];

  async processMessage(
    message: JsonRpcRequest,
    project: ProjectInfo,
    userId: string,
    agentName?: string | null,
  ): Promise<JsonRpcResponse> {
    switch (message.method) {
      case 'initialize':
        return this.handleInitialize(message);
      case 'notifications/initialized':
        return { jsonrpc: '2.0', id: message.id };
      case 'tools/list':
        return this.handleToolsList(message);
      case 'tools/call':
        return this.handleToolsCall(message, project, userId, agentName);
      default:
        return {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32601,
            message: `Method not found: ${message.method}`,
          },
        };
    }
  }

  /**
   * Account-scoped entry point: the caller is a user, not a project.
   *
   * The project tools appear only once the directory resolves to a project, so
   * the model can't call them against nothing — and they materialise the moment
   * a link lands, which is what `tools/list_changed` is for.
   */
  async processAccountMessage(
    message: JsonRpcRequest,
    session: AccountSession,
  ): Promise<JsonRpcResponse> {
    switch (message.method) {
      case 'initialize':
        return this.handleInitialize(message);
      case 'notifications/initialized':
        return { jsonrpc: '2.0', id: message.id };
      case 'tools/list': {
        const linked = await this.resolveSessionProject(session);
        const tools = [...this.linkingTools];
        if (linked) tools.push(this.unlinkTool, ...this.tools);
        return { jsonrpc: '2.0', id: message.id, result: { tools } };
      }
      case 'tools/call':
        return this.handleAccountToolsCall(message, session);
      default:
        return {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32601,
            message: `Method not found: ${message.method}`,
          },
        };
    }
  }

  private async resolveSessionProject(
    session: AccountSession,
  ): Promise<ProjectInfo | null> {
    if (!session.workspacePath) return null;
    const resolved = await this.workspaceLinks.resolve(
      session.userId,
      session.workspacePath,
    );
    if (!resolved) return null;
    // A legacy project-scoped token must not reach past its own project.
    if (session.pinnedProjectId && resolved.project.id !== session.pinnedProjectId) {
      return null;
    }
    return {
      id: resolved.project.id,
      name: resolved.project.name,
      description: resolved.project.description ?? null,
    };
  }

  private async handleAccountToolsCall(
    request: JsonRpcRequest,
    session: AccountSession,
  ): Promise<JsonRpcResponse> {
    const params = request.params as {
      name?: string;
      arguments?: Record<string, unknown>;
    };
    if (!params?.name) {
      return {
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32602, message: 'Missing tool name' },
      };
    }
    const args = params.arguments ?? {};

    const ok = (payload: unknown): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      },
    });
    const failed = (message: string): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        isError: true,
      },
    });

    try {
      switch (params.name) {
        case 'list_projects': {
          const projects = await this.workspaceLinks.listProjectsFor(
            session.userId,
            {
              workspacePath: session.workspacePath,
              gitRemote: session.gitRemote,
            },
          );
          const visible = session.pinnedProjectId
            ? projects.filter((p) => p.id === session.pinnedProjectId)
            : projects;
          return ok({
            workspace_path: session.workspacePath,
            projects: visible,
            ...(visible.length === 0
              ? {
                  hint: 'This account has no projects yet. Create one in the web app, then run setup again.',
                }
              : {}),
            ...(session.pinnedProjectId
              ? {
                  note: 'This is a project-scoped token, so it can only see the project it was issued for. An account token (Settings → MCP) reaches every project you belong to.',
                }
              : {}),
          });
        }

        case 'link_project': {
          const projectId = args.project_id;
          if (typeof projectId !== 'string' || !projectId) {
            return failed('project_id is required — get one from list_projects');
          }
          if (!session.workspacePath) {
            return failed(
              'This session did not report a working directory, so there is nothing to link.',
            );
          }
          if (session.pinnedProjectId && projectId !== session.pinnedProjectId) {
            return failed(
              `This project-scoped token can only link the project it was issued for (${session.pinnedProjectId}).`,
            );
          }
          const { project } = await this.workspaceLinks.link({
            userId: session.userId,
            projectId,
            workspacePath: session.workspacePath,
            gitRemote: session.gitRemote,
            hostLabel: session.hostLabel,
          });
          const boards = await this.kanbanService.executeToolAction(
            project.id,
            'list_boards',
            {},
            session.userId,
          );
          return ok({
            linked: true,
            project: { id: project.id, name: project.name },
            workspace_path: session.workspacePath,
            boards: this.safeParse(boards),
          });
        }

        case 'current_project': {
          const project = await this.resolveSessionProject(session);
          if (!project) {
            return ok({
              linked: false,
              workspace_path: session.workspacePath,
              hint: session.workspacePath
                ? 'This directory is not linked to a project. Call list_projects, then link_project.'
                : 'This session did not report a working directory.',
            });
          }
          return ok({ linked: true, project });
        }

        case 'unlink_project': {
          if (!session.workspacePath) return failed('No working directory in this session.');
          const removed = await this.workspaceLinks.unlink(
            session.userId,
            session.workspacePath,
          );
          return ok({
            unlinked: removed,
            workspace_path: session.workspacePath,
            hint: removed
              ? 'This directory is no longer linked. Run setup to link a different project.'
              : 'This directory was not linked to begin with.',
          });
        }

        default: {
          // Everything else is a project tool: resolve the link, then reuse the
          // project-scoped path so there is one implementation of each tool.
          const project = await this.resolveSessionProject(session);
          if (!project) {
            return failed(
              'This directory is not linked to a project yet. Call list_projects, then link_project.',
            );
          }
          return this.handleToolsCall(
            request,
            project,
            session.userId,
            session.tokenName,
          );
        }
      }
    } catch (err) {
      return failed(
        err instanceof Error ? err.message : 'Tool execution failed',
      );
    }
  }

  private safeParse(value: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  /**
   * Attach a `_link` to the boards and tasks this action just created, so the
   * caller can hand the user a URL instead of a UUID. Only create_board and
   * create_task return something a link can point at; every other action is
   * passed through untouched. A task links to its card via the `taskId` query
   * param the board page reads.
   */
  private withLink(text: string, projectId: string, action: string): string {
    if (action !== 'create_board' && action !== 'create_task') return text;

    const parsed = this.safeParse(text) as Record<string, unknown> | string;
    if (typeof parsed !== 'object' || parsed === null) return text;
    if ('error' in parsed) return text;

    const frontendUrl = (
      process.env.FRONTEND_URL ?? 'http://localhost:3000'
    ).replace(/\/$/, '');

    const boardId =
      action === 'create_board' ? parsed.id : parsed.boardId;
    if (typeof boardId !== 'string' || !boardId) return text;

    let link = `${frontendUrl}/projects/${projectId}/kanban/${boardId}`;
    if (action === 'create_task' && typeof parsed.id === 'string') {
      link += `?taskId=${parsed.id}`;
    }

    return JSON.stringify({ ...parsed, _link: link }, null, 2);
  }

  private handleInitialize(request: JsonRpcRequest): JsonRpcResponse {
    return {
      jsonrpc: '2.0',
      id: request.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'ai-project-manager',
          version: '1.0.0',
        },
      },
    };
  }

  private handleToolsList(request: JsonRpcRequest): JsonRpcResponse {
    return {
      jsonrpc: '2.0',
      id: request.id,
      result: { tools: this.tools },
    };
  }

  private async handleToolsCall(
    request: JsonRpcRequest,
    project: ProjectInfo,
    userId: string,
    agentName?: string | null,
  ): Promise<JsonRpcResponse> {
    const params = request.params as { name?: string; arguments?: Record<string, unknown> };

    if (!params?.name) {
      return {
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32602, message: 'Missing tool name' },
      };
    }

    const args = params.arguments ?? {};

    try {
      let text: string;

      switch (params.name) {
        case 'get_project_info':
          text = JSON.stringify({
            id: project.id,
            name: project.name,
            description: project.description,
          }, null, 2);
          break;

        case 'kanban_manage':
          text = await this.kanbanService.executeToolAction(
            project.id,
            args.action as string,
            args,
            userId,
            agentName,
          );
          text = this.withLink(text, project.id, args.action as string);
          break;

        case 'search_tasks':
          text = JSON.stringify(
            await this.taskEmbeddings.search(project.id, {
              query: args.query as string,
              limit: args.limit as number | undefined,
              boardId: args.boardId as string | undefined,
              includeComments: args.includeComments as boolean | undefined,
              minScore: args.minScore as number | undefined,
            }),
            null,
            2,
          );
          break;

        case 'get_task_image':
        case 'get_document_image':
          // Awaited, not just returned: a rejection here (e.g. a url that
          // isn't a valid attachment reference) must settle inside this try
          // block to reach the catch below — a returned-but-unawaited
          // promise leaves the try before it rejects, so the catch never
          // sees it and the error escapes as an unhandled rejection instead
          // of the isError response callers expect.
          return await this.handleGetImage(request.id, args.url as string);

        case 'attach_task_image':
          // filePath is resolved into data+filename by the plugin's local
          // proxy (mcp-server.js) before the call reaches here — this
          // backend never reads the local filesystem of whoever is calling
          // it. A filePath that arrives unresolved means the caller isn't
          // that plugin (or its proxy failed to rewrite the call).
          if (args.filePath && !args.data) {
            return {
              jsonrpc: '2.0',
              id: request.id,
              result: {
                content: [{
                  type: 'text',
                  text: JSON.stringify({
                    error:
                      'filePath must be resolved to data+filename before reaching this backend — the ai-project-manager plugin does this automatically. If calling this endpoint directly, read the file yourself and pass its base64 data.',
                  }),
                }],
                isError: true,
              },
            };
          }
          // Same reasoning as get_task_image/get_document_image above.
          return await this.handleAttachTaskImage(
            request.id,
            args.data as string,
            args.filename as string,
          );

        case 'list_documents':
          text = JSON.stringify(
            await this.listDocumentsForTool(project.id, userId),
            null,
            2,
          );
          break;

        case 'get_document': {
          const documentId = args.documentId;
          if (typeof documentId !== 'string' || !documentId) {
            throw new Error('documentId is required — get one from list_documents');
          }
          text = JSON.stringify(
            await this.getDocumentForTool(project.id, documentId, userId),
            null,
            2,
          );
          break;
        }

        case 'get_document_outline': {
          const doc = await this.documents.getDocument(
            project.id,
            this.requireDocumentId(args),
            userId,
          );
          text = JSON.stringify(
            {
              id: doc.id,
              title: doc.title,
              version: doc.version,
              ...buildOutline(doc.contentJson),
            },
            null,
            2,
          );
          break;
        }

        case 'search_document':
          text = JSON.stringify(
            await this.searchDocumentForTool(project.id, args, userId),
            null,
            2,
          );
          break;

        case 'get_document_blocks':
          text = JSON.stringify(
            await this.getDocumentBlocksForTool(project.id, args, userId),
            null,
            2,
          );
          break;

        case 'edit_document_blocks': {
          const documentId = this.requireDocumentId(args);
          const edits = this.parseDocumentEdits(args.edits);
          try {
            text = JSON.stringify(
              await this.documents.editBlocksWithMarkdown(
                project.id,
                documentId,
                edits,
                userId,
              ),
              null,
              2,
            );
          } catch (err) {
            // The conflict list is the useful part — which blocks to re-read
            // — and the generic handler below would keep only the message.
            if (err instanceof ConflictException) {
              return {
                jsonrpc: '2.0',
                id: request.id,
                result: {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({ error: err.getResponse() }, null, 2),
                    },
                  ],
                  isError: true,
                },
              };
            }
            throw err;
          }
          break;
        }

        case 'create_document': {
          const title = args.title;
          if (typeof title !== 'string' || !title.trim()) {
            throw new Error('title is required');
          }
          const created = await this.documents.createDocument(
            project.id,
            {
              title: title.trim().slice(0, 200),
              content:
                typeof args.markdown === 'string' ? args.markdown : undefined,
              folderId:
                typeof args.folderId === 'string' ? args.folderId : undefined,
            },
            userId,
          );
          const frontendUrl = (
            process.env.FRONTEND_URL ?? 'http://localhost:3000'
          ).replace(/\/$/, '');
          text = JSON.stringify(
            {
              id: created.id,
              title: created.title,
              _link: `${frontendUrl}/projects/${project.id}/documents/${created.id}`,
            },
            null,
            2,
          );
          break;
        }

        default:
          return {
            jsonrpc: '2.0',
            id: request.id,
            error: { code: -32601, message: `Unknown tool: ${params.name}` },
          };
      }

      return {
        jsonrpc: '2.0',
        id: request.id,
        result: {
          content: [{ type: 'text', text }],
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tool execution failed';
      return {
        jsonrpc: '2.0',
        id: request.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
          isError: true,
        },
      };
    }
  }

  /**
   * Fetches an attachment url and, if it's a viewable image, returns it as an
   * MCP image content block so the model actually sees it — text content
   * alone is never enough for that. Shared by get_task_image and
   * get_document_image: an upload's key/bytes lookup does not care which
   * entity's body referenced it.
   */
  private async handleGetImage(
    id: JsonRpcRequest['id'],
    url: string,
  ): Promise<JsonRpcResponse> {
    const failed = (message: string): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        isError: true,
      },
    });

    const key = this.extractUploadKey(url ?? '');
    if (!key) return failed('That does not look like an attachment url');

    const image = await this.uploads.getImageBytes(key);
    if (!image) return failed('No attachment found at that url');
    if (!VIEWABLE_IMAGE_TYPES.has(image.mimeType)) {
      return failed(
        `${image.mimeType} cannot be viewed through this tool; supported types are jpeg, png, gif, webp`,
      );
    }

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [
          {
            type: 'image',
            data: image.data.toString('base64'),
            mimeType: image.mimeType,
          },
        ],
      },
    };
  }

  /** The generated filename is the last path segment of an attachment url. */
  private extractUploadKey(url: string): string {
    const withoutQuery = url.split(/[?#]/)[0];
    const segments = withoutQuery.split('/').filter(Boolean);
    return segments[segments.length - 1] ?? '';
  }

  /**
   * Stores an image and hands back its url — the write half of
   * `get_task_image`. Placing that url into a body is left to
   * update_task/patch_task_body/create_comment, so upload logic lives in one
   * place regardless of which of those the caller uses next.
   */
  private async handleAttachTaskImage(
    id: JsonRpcRequest['id'],
    data: string,
    filename: string,
  ): Promise<JsonRpcResponse> {
    const failed = (message: string): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
        isError: true,
      },
    });

    if (!data || !filename) {
      return failed('Both data and filename are required');
    }

    const mimetype = ATTACHABLE_IMAGE_EXTENSIONS[extname(filename).toLowerCase()];
    if (!mimetype) {
      return failed(
        'Only jpeg, png, gif and webp images can be attached this way — matching what get_task_image can read back',
      );
    }

    const buffer = Buffer.from(data, 'base64');
    if (buffer.length > MAX_ATTACH_IMAGE_BYTES) {
      return failed(
        `Image is ${(buffer.length / 1024 / 1024).toFixed(1)}MB, over the ${MAX_ATTACH_IMAGE_BYTES / 1024 / 1024}MB limit for this tool — resize it first`,
      );
    }

    const { url } = await this.uploads.save({
      originalname: filename,
      mimetype,
      size: buffer.length,
      buffer,
    });

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ url }) }],
      },
    };
  }

  private requireDocumentId(args: Record<string, unknown>): string {
    const documentId = args.documentId;
    if (typeof documentId !== 'string' || !documentId) {
      throw new Error('documentId is required — get one from list_documents');
    }
    return documentId;
  }

  /** search_document: text hits, each with what an edit of it needs. */
  private async searchDocumentForTool(
    projectId: string,
    args: Record<string, unknown>,
    userId: string,
  ): Promise<unknown> {
    const query = args.query;
    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('query is required');
    }
    const limit = Math.min(
      50,
      Math.max(1, typeof args.limit === 'number' ? Math.floor(args.limit) : 20),
    );
    const doc = await this.documents.getDocument(
      projectId,
      this.requireDocumentId(args),
      userId,
    );
    const nodes = new Map(
      flattenNodes(doc.contentJson).map((f) => [f.node.id, f.node]),
    );
    const { hits, truncated } = searchBlocks(doc.contentJson, query, limit);
    return {
      version: doc.version,
      matches: await Promise.all(
        hits.map(async (hit) => {
          const node = nodes.get(hit.id)!;
          return {
            id: hit.id,
            type: node.type,
            version: doc.blockVersions[hit.id],
            markdown: await this.documents.blockMarkdown(node),
            heading: hit.heading,
            before: hit.before,
            after: hit.after,
          };
        }),
      ),
      truncated,
    };
  }

  /** get_document_blocks: a slice of the document, by ids or by section. */
  private async getDocumentBlocksForTool(
    projectId: string,
    args: Record<string, unknown>,
    userId: string,
  ): Promise<unknown> {
    const ids = Array.isArray(args.ids)
      ? args.ids.filter((id): id is string => typeof id === 'string')
      : null;
    const underHeading =
      typeof args.underHeading === 'string' ? args.underHeading : null;
    if ((ids === null) === (underHeading === null)) {
      throw new Error('Pass exactly one of ids or underHeading');
    }

    const doc = await this.documents.getDocument(
      projectId,
      this.requireDocumentId(args),
      userId,
    );
    const flat = flattenNodes(doc.contentJson);
    let wanted: Set<string>;
    let missing: string[] = [];

    if (underHeading !== null) {
      const section = sectionBlockIds(doc.contentJson, underHeading);
      if (!section) {
        throw new Error(
          `${underHeading} is not a heading in this document — take a heading id from get_document_outline`,
        );
      }
      wanted = new Set(section);
    } else {
      const present = new Set(flat.map((f) => f.node.id));
      missing = ids!.filter((id) => !present.has(id));
      wanted = new Set(ids!.filter((id) => present.has(id)));
      if (args.includeChildren !== false) {
        // Flattened order puts every descendant after its parent, so one
        // pass picks up whole subtrees.
        for (const f of flat) {
          if (f.parentId !== null && wanted.has(f.parentId)) {
            wanted.add(f.node.id);
          }
        }
      }
    }

    const selected = flat.filter((f) => wanted.has(f.node.id));
    const MAX_BLOCKS = 200;
    const blocks = await Promise.all(
      selected.slice(0, MAX_BLOCKS).map(async (f) => ({
        id: f.node.id,
        parentId: f.parentId,
        depth: f.depth,
        type: f.node.type,
        version: doc.blockVersions[f.node.id],
        markdown: await this.documents.blockMarkdown(f.node),
      })),
    );
    return {
      version: doc.version,
      blocks,
      truncated: selected.length > MAX_BLOCKS,
      ...(missing.length > 0 ? { missing } : {}),
    };
  }

  /** Validates edit_document_blocks' edits into the service's shape. */
  private parseDocumentEdits(raw: unknown): MarkdownEditInput[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new Error('edits must be a non-empty array');
    }
    if (raw.length > 50) throw new Error('At most 50 edits per call');
    return raw.map((item: unknown, i): MarkdownEditInput => {
      const edit = (item ?? {}) as Record<string, unknown>;
      const where = `edits[${i}]`;
      const str = (key: string) =>
        typeof edit[key] === 'string' ? (edit[key] as string) : undefined;
      const version = () => {
        const v = edit.expectedVersion;
        if (typeof v !== 'number' || !Number.isInteger(v)) {
          throw new Error(
            `${where}: expectedVersion is required — the block's version from get_document_blocks`,
          );
        }
        return v;
      };
      const id = () => {
        const v = str('id');
        if (!v) throw new Error(`${where}: id is required`);
        return v;
      };
      const markdown = () => {
        const v = str('markdown');
        if (v === undefined) throw new Error(`${where}: markdown is required`);
        return v;
      };

      switch (edit.op) {
        case 'replace':
          return {
            op: 'replace',
            id: id(),
            expectedVersion: version(),
            markdown: markdown(),
          };
        case 'delete':
          return { op: 'delete', id: id(), expectedVersion: version() };
        case 'insert': {
          const position = str('position');
          if (position !== undefined && position !== 'start' && position !== 'end') {
            throw new Error(`${where}: position must be "start" or "end"`);
          }
          return {
            op: 'insert',
            markdown: markdown(),
            afterId: str('afterId'),
            position,
          };
        }
        default:
          throw new Error(`${where}: op must be replace, insert or delete`);
      }
    });
  }

  /** list_documents' shape: flat, each document's folder resolved to a name. */
  private async listDocumentsForTool(
    projectId: string,
    userId: string,
  ): Promise<unknown[]> {
    const [docs, folderList] = await Promise.all([
      this.documents.listDocuments(projectId, userId),
      this.folders.listFolders(projectId, userId),
    ]);
    const folderNames = new Map(folderList.map((f) => [f.id, f.name]));
    return docs.map((doc) => ({
      id: doc.id,
      title: doc.title,
      folder: doc.folderId
        ? { id: doc.folderId, name: folderNames.get(doc.folderId) ?? null }
        : null,
      owner: this.formatOwner(doc.owner),
      accessLevel: doc.accessLevel,
      updatedAt: doc.updatedAt,
    }));
  }

  /** get_document's shape: the same metadata as list_documents, plus content. */
  private async getDocumentForTool(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<unknown> {
    const [doc, folderList] = await Promise.all([
      this.documents.getDocument(projectId, documentId, userId),
      this.folders.listFolders(projectId, userId),
    ]);
    return {
      id: doc.id,
      title: doc.title,
      folder: doc.folderId
        ? {
            id: doc.folderId,
            name: folderList.find((f) => f.id === doc.folderId)?.name ?? null,
          }
        : null,
      owner: this.formatOwner(doc.owner),
      accessLevel: doc.accessLevel,
      content: doc.content,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private formatOwner(
    owner: OwnerView | null,
  ): { id: string; name: string; email: string } | null {
    if (!owner) return null;
    return {
      id: owner.id,
      name: `${owner.firstName} ${owner.lastName}`.trim(),
      email: owner.email,
    };
  }
}
