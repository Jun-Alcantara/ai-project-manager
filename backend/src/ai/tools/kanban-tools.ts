import type { AITool } from './tool.interface';
import type { KanbanService } from '../../kanban/kanban.service';

export function createKanbanManageTool(
  kanbanService: KanbanService,
  frontendUrl: string,
): AITool {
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
- create_task: create a task in a column — description is rendered with a rich-text BlockNote editor that supports GitHub-Flavored Markdown (see FORMATTING below). Requires boardId, columnId, title, optional description, optional technicalNotes, optional position, optional parentTaskId to make it a subtask. Returns a _link to the task.
- update_task: update a task's title, description, or technical notes — same formatting support as create_task (requires boardId, taskId, optional title/description/technicalNotes)
- move_task: move a task to a different column — use for status transitions like To Do → In Progress → Done (requires boardId, taskId, columnId, position)
- delete_task: delete a task (requires boardId, taskId)
- get_task: get task with all its comments (requires boardId, taskId)
- create_comment: add a comment to a task — comments use the same BlockNote rich-text editor, supports the same markdown formatting as task descriptions (requires boardId, taskId, content)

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
- For short/trivial tasks a few lines of plain text is fine — no need to over-format.`,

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
            'Task ID (required for update_task, move_task, delete_task, get_task, create_comment)',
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
            'Task title (required for create_task, optional for update_task)',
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
        content: {
          type: 'string',
          description:
            'Comment content in markdown (required for create_comment)',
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
        const result = await kanbanService.executeToolAction(
          projectId,
          action,
          {
            boardId: input.boardId,
            columnId: input.columnId,
            taskId: input.taskId,
            parentTaskId: input.parentTaskId,
            name: input.name,
            title: input.title,
            description: input.description,
            technicalNotes: input.technicalNotes,
            content: input.content,
            position: input.position,
          },
        );

        if (action === 'create_board' || action === 'create_task') {
          const parsed = JSON.parse(result);
          const boardId =
            action === 'create_board'
              ? (parsed as { id: string }).id
              : ((input.boardId ??
                  (parsed as { boardId?: string }).boardId) as string);

          const linkPath = `${frontendUrl}/projects/${projectId}/kanban/${boardId}`;

          return JSON.stringify({
            ...parsed,
            _link: linkPath,
          });
        }

        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        return JSON.stringify({ error: message });
      }
    },
  };
}
