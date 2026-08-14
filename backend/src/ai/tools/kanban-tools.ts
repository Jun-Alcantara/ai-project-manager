import type { AITool } from './tool.interface';
import type { KanbanService } from '../../kanban/kanban.service';

// `_link` is built by KanbanService now, so both this tool and the MCP server
// return one — previously only this path did.
export function createKanbanManageTool(kanbanService: KanbanService): AITool {
  return {
    name: 'kanban_manage',
    description: `Manage kanban boards for the current project. Call this tool FIRST to understand the board state before making changes.

Actions:
- list_boards: get all boards (id, name, description)
- get_board: get a board with all columns and tasks (requires boardId)
- create_board: create a new board with 3 default columns: To Do, In Progress, Done (requires name, optional description). Returns a _link to the new board.
- update_board: rename a board or update its description (requires boardId, optional name/description)
- delete_board: permanently delete a board and ALL its columns and tasks (requires boardId)
- create_column: add a new column to a board (requires boardId, name, optional position)
- update_column: rename a column (requires boardId, columnId, name)
- delete_column: delete a column and ALL its tasks (requires boardId, columnId)
- create_task: create a task in a column — description is rendered with a rich-text BlockNote editor that supports GitHub-Flavored Markdown (see FORMATTING below). Requires boardId, columnId, title, optional description, optional technicalNotes, optional branch, optional position, optional parentTaskId to make it a subtask. Returns a _link to the task.
- update_task: update a task's title, description, technical notes, branch, or blocker — same formatting support as create_task (identify the task, plus optional title/description/technicalNotes/branch/blockedByReference)
- move_task: move a task to a different column — use for status transitions like To Do → In Progress → Done (identify the task, plus columnId and optional position; omitting position puts it at the bottom)
- delete_task: delete a task (requires boardId, taskId)
- get_task: get task with all its comments and attached context documents, plus the board and columns it lives on (identify the task)
- create_comment: add a comment to a task — comments use the same BlockNote rich-text editor, supports the same markdown formatting as task descriptions (identify the task, plus content)
- attach_document: write a markdown context document onto a task, optionally announcing it with a comment (requires boardId, taskId, title, content; optional slug, comment, expectedVersion). See CONTEXT DOCUMENTS below.
- list_documents: list a task's context documents without their bodies (requires boardId, taskId)
- get_document: read one context document in full (requires boardId, and either documentId or both taskId and slug)
- delete_document: permanently delete a context document and its version history (requires boardId, documentId)

IDENTIFYING A TASK:
update_task, move_task, get_task and create_comment take the task either way:
- reference: the human-readable id shown on the card, e.g. "APRAS-001". Resolved anywhere in the project, so no boardId is needed. Use it when the user quoted an id.
- taskId + boardId: the uuids, as returned by get_board.
Every task has a reference, assigned at creation from the project's initials and a running number. It never changes and is never reused, so it is safe in a branch name or a commit message.

THE BRANCH FIELD:
branch holds the git branch the work for this task lives on — a plain branch name like feature/apras-001-rfid-tap, not a URL. Pass an empty string to clear it.

BLOCKERS:
blockedByReference names the one task that has to land before this one can start, by its reference ("APRAS-001"). It may be any task in the project, on any board. Pass an empty string to clear it. A task cannot block itself, and a chain that would loop back on itself is rejected.

THE TWO HALVES OF A TASK:
A task has two separate bodies, shown as tabs in its card. Keep them apart.
- description: what must be true and why, for whoever decides whether this gets built. No code, no class or table names, no framework vocabulary, no file paths.
- technicalNotes: what the implementer needs — the files and modules involved, what already exists to reuse, constraints and gotchas found while researching.
Every path in technicalNotes MUST be relative to the project root (src/kanban/kanban.service.ts), never absolute (/home/someone/projects/...). An absolute path leaks one machine's layout and is wrong for everyone else who clones the repo. The same goes for localhost URLs and personal directory names.

DESCRIPTION & COMMENT FORMATTING:
Task descriptions, technical notes, and comments use a BlockNote rich-text editor. Use GitHub-Flavored Markdown. Always include a well-structured description for task bodies. Supported syntax:

HEADINGS:
# H1 (top-level)    ## H2 (section)    ### H3 (subsection)
#### H4    ##### H5    ###### H6

TEXT STYLES:
**bold**   _italic_   ~~strikethrough~~   \`inline code\`

CODE BLOCKS (with language hint):
\`\`\`typescript
const x = 1;
\`\`\`

LISTS:
- bullet item
- another bullet

1. numbered item
2. second item

- [ ] unchecked task
- [x] completed task

TABLES:
| Col A | Col B |
|-------|-------|
| val1  | val2  |

BLOCKQUOTES:
> quoted text

DIVIDER:
---

BEST PRACTICES:
- Structure tasks with a clear overview paragraph followed by organized sections.
- Use headings to separate sections (e.g. ## Overview, ## Acceptance Criteria, ## Notes).
- Use tables for structured data (APIs, endpoints, config values).
- Use checklists for action items or subtasks.
- Use code blocks (with language) for code snippets, commands, or terminal output.
- For short/trivial tasks a few lines of plain text is fine — no need to over-format.

CONTEXT DOCUMENTS:
A context document is a markdown dossier attached to a task — research and technical detail that would clutter the ticket itself. It renders on its own web page rather than in BlockNote, so full GitHub-Flavored Markdown survives: long content, wide tables, fenced code blocks. attach_document returns a \`url\` worth showing the user. Keep a document under 256 KB.

Each document is filed under a \`slug\` unique within its task, e.g. "implementation-context", so a later run refreshes it instead of stacking duplicates. That is also the hazard: WRITING TO AN EXISTING SLUG REPLACES THE WHOLE DOCUMENT. Call get_document first, merge into what is there, and send the complete merged text back with the \`expectedVersion\` you read — never just your new findings. Previous versions are kept, but recovering one is a manual step for a human.`,

    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description: 'The action to perform',
          enum: [
            'list_boards',
            'get_board',
            'create_board',
            'update_board',
            'delete_board',
            'create_column',
            'update_column',
            'delete_column',
            'create_task',
            'update_task',
            'move_task',
            'delete_task',
            'get_task',
            'create_comment',
            'attach_document',
            'list_documents',
            'get_document',
            'delete_document',
          ],
        },
        boardId: {
          type: 'string',
          description:
            'Board ID (required for all actions except list_boards and create_board)',
        },
        columnId: {
          type: 'string',
          description:
            'Column ID (required for create_task, update_column, delete_column, move_task)',
        },
        taskId: {
          type: 'string',
          description:
            'Task ID as a uuid (required for delete_task; for update_task, move_task, get_task and create_comment either this with boardId, or reference)',
        },
        reference: {
          type: 'string',
          description:
            'Human-readable task id, e.g. "APRAS-001". An alternative to taskId for update_task, move_task, get_task and create_comment; resolved across the whole project, so no boardId is needed.',
        },
        parentTaskId: {
          type: 'string',
          description:
            'Parent task ID (optional for create_task) — creates the task as a subtask nested under that task instead of a standalone card on the board. Must be a top-level task; subtasks cannot have subtasks.',
        },
        name: {
          type: 'string',
          description:
            'Board or column name (required for create_board, create_column, update_column)',
        },
        title: {
          type: 'string',
          description:
            'Task title (required for create_task, optional for update_task), or the context document title (required for attach_document)',
        },
        description: {
          type: 'string',
          description:
            'Description content in markdown (optional for create_board, update_board, create_task, update_task). For a task this is the stakeholder-facing half — see THE TWO HALVES OF A TASK above.',
        },
        technicalNotes: {
          type: 'string',
          description:
            'The implementer-facing half of a task in markdown (optional for create_task, update_task). Files, modules, existing pieces to reuse, constraints. Every path relative to the project root, never absolute.',
        },
        branch: {
          type: 'string',
          description:
            'Git branch the work for this task lives on (optional for create_task, update_task). Pass an empty string to clear it.',
        },
        blockedByReference: {
          type: 'string',
          description:
            'Reference of the task that blocks this one, e.g. "APRAS-001" (optional for create_task, update_task). Any task in the project, on any board. Pass an empty string to clear it.',
        },
        content: {
          type: 'string',
          description:
            'Comment content in markdown (required for create_comment), or the document body in markdown (required for attach_document)',
        },
        documentId: {
          type: 'string',
          description:
            'Context document ID (required for delete_document, optional for get_document)',
        },
        slug: {
          type: 'string',
          description:
            'Context document slug — lowercase letters, digits and hyphens, unique within the task. Optional for attach_document (derived from the title when omitted); usable with taskId for get_document. Reusing a slug REPLACES that document.',
        },
        comment: {
          type: 'string',
          description:
            'Optional for attach_document — a short comment announcing the document in the task thread.',
        },
        expectedVersion: {
          type: 'number',
          description:
            'Optional for attach_document — the version you read with get_document. The write is rejected if the stored version has moved on.',
        },
        position: {
          type: 'number',
          description: 'Column or task position (optional, auto-assigned)',
        },
      },
      required: ['action'],
    },

    async execute(input, context) {
      const action = input.action as string;
      const projectId = context.projectId;

      if (!projectId) {
        return JSON.stringify({
          error:
            'No projectId in tool context. This tool must be called within a project chat session.',
        });
      }

      try {
        // Params are hand-listed, so anything missing here is silently dropped
        // before it reaches the service. Add new fields in both places.
        const result = await kanbanService.executeToolAction(
          projectId,
          action,
          {
            boardId: input.boardId,
            columnId: input.columnId,
            taskId: input.taskId,
            reference: input.reference,
            parentTaskId: input.parentTaskId,
            name: input.name,
            title: input.title,
            description: input.description,
            technicalNotes: input.technicalNotes,
            branch: input.branch,
            blockedByReference: input.blockedByReference,
            content: input.content,
            documentId: input.documentId,
            slug: input.slug,
            comment: input.comment,
            expectedVersion: input.expectedVersion,
            position: input.position,
          },
        );

        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        return JSON.stringify({ error: message });
      }
    },
  };
}
