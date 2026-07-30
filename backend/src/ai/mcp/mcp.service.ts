import { Injectable } from '@nestjs/common';
import { KanbanService } from '../../kanban/kanban.service';

interface ProjectInfo {
  id: string;
  name: string;
  description: string | null;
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
  constructor(private readonly kanbanService: KanbanService) {}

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
- create_task: create a task in a column (requires boardId, columnId, title, optional description, optional position, optional parentTaskId to nest it as a subtask). Nesting is one level deep only: passing the id of a task that is itself a subtask is rejected.
- update_task: update a task's title or description (requires boardId, taskId, optional title/description)
- move_task: move a task to a different column (requires boardId, taskId, columnId, position)
- delete_task: delete a task and ALL its subtasks (requires boardId, taskId)
- get_task: get task with its comments, subtasks, and ancestor chain (requires boardId, taskId)
- create_comment: add a comment to a task (requires boardId, taskId, content)

Task descriptions and comments use GitHub-Flavored Markdown.`,
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'The action to perform',
            enum: [
              'list_boards', 'get_board', 'create_board', 'update_board',
              'delete_board', 'create_column', 'update_column', 'delete_column',
              'create_task', 'update_task', 'move_task', 'delete_task',
              'get_task', 'create_comment',
            ],
          },
          boardId: { type: 'string', description: 'Board ID' },
          columnId: { type: 'string', description: 'Column ID' },
          taskId: { type: 'string', description: 'Task ID' },
          parentTaskId: {
            type: 'string',
            description:
              'Parent task ID (optional for create_task) — nests the new task as a subtask instead of a board card. Must be a top-level task; subtasks cannot have subtasks.',
          },
          name: { type: 'string', description: 'Board or column name' },
          title: { type: 'string', description: 'Task title' },
          description: { type: 'string', description: 'Description in markdown' },
          content: { type: 'string', description: 'Comment content in markdown' },
          position: { type: 'number', description: 'Column or task position' },
        },
        required: ['action'],
      },
    },
  ];

  async processMessage(
    message: JsonRpcRequest,
    project: ProjectInfo,
    userId: string,
  ): Promise<JsonRpcResponse> {
    switch (message.method) {
      case 'initialize':
        return this.handleInitialize(message);
      case 'notifications/initialized':
        return { jsonrpc: '2.0', id: message.id };
      case 'tools/list':
        return this.handleToolsList(message);
      case 'tools/call':
        return this.handleToolsCall(message, project, userId);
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
          );
          break;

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
}
