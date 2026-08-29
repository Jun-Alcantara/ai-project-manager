import { createKanbanManageTool } from './kanban-tools';
import type { KanbanService } from '../../kanban/kanban.service';

/**
 * The in-app agent path does not forward the whole input: execute() hand-copies
 * a fixed list of keys into executeToolAction. A parameter missing from that
 * list is dropped silently and only for this path — the MCP path passes args
 * wholesale, so the bug looks like a model error rather than a plumbing one.
 */
describe('kanban_manage tool', () => {
  function toolWithSpy() {
    const calls: { action: string; params: Record<string, unknown> }[] = [];
    const kanbanService = {
      executeToolAction: (
        _projectId: string,
        action: string,
        params: Record<string, unknown>,
      ) => {
        calls.push({ action, params });
        return Promise.resolve('{}');
      },
    } as unknown as KanbanService;
    return { tool: createKanbanManageTool(kanbanService, 'http://x'), calls };
  }

  it('forwards field and edits to the service', async () => {
    const { tool, calls } = toolWithSpy();
    const edits = [{ find: 'a', replace: 'b' }];

    await tool.execute(
      {
        action: 'patch_task_body',
        reference: 'APRAS-004',
        field: 'description',
        edits,
      },
      { workspaceRoot: '/repo', projectId: 'p1' },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].action).toBe('patch_task_body');
    expect(calls[0].params.field).toBe('description');
    expect(calls[0].params.edits).toBe(edits);
  });

  it('advertises patch_task_body in the action enum', () => {
    const { tool } = toolWithSpy();
    const action = tool.inputSchema.properties.action as { enum: string[] };
    expect(action.enum).toContain('patch_task_body');
    expect(tool.inputSchema.properties.field).toBeDefined();
    expect(tool.inputSchema.properties.edits).toBeDefined();
  });
});
