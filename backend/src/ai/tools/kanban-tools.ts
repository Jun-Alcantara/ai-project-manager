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
- create_task: create a task in a column — description supports markdown (requires boardId, columnId, title, optional description, optional position). Returns a _link to the task.
- update_task: update a task's title or description (requires boardId, taskId, optional title/description)
- move_task: move a task to a different column — use for status transitions like To Do → In Progress → Done (requires boardId, taskId, columnId, position)
- delete_task: delete a task (requires boardId, taskId)
- get_task: get task with all its comments (requires boardId, taskId)
- create_comment: add a markdown comment to a task (requires boardId, taskId, content)`,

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
            'Description content in markdown (optional for create_board, update_board, create_task, update_task)',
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
            name: input.name,
            title: input.title,
            description: input.description,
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
