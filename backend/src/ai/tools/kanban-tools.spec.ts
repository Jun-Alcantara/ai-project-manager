import { createKanbanManageTool } from './kanban-tools';
import type { KanbanService } from '../../kanban/kanban.service';

/**
 * The chat and Slack agents reach the kanban tool through this file, and it
 * copies its arguments across to the service one field at a time. A parameter
 * declared in the schema but missing from that copy validates, reports success
 * and is then dropped — silently, and only on this path, so the identical call
 * through MCP works and hides it. These tests exist to catch that.
 */
describe('kanban_manage', () => {
  const calls: { action: string; params: Record<string, unknown> }[] = [];
  const kanbanService = {
    executeToolAction: (
      _projectId: string,
      action: string,
      params: Record<string, unknown>,
    ) => {
      calls.push({ action, params });
      return Promise.resolve(JSON.stringify({ ok: true }));
    },
  } as unknown as KanbanService;

  const tool = createKanbanManageTool(kanbanService, 'http://localhost:3000');
  const context = { projectId: 'p1' } as never;

  beforeEach(() => {
    calls.length = 0;
  });

  it('forwards every parameter its own schema declares', async () => {
    const declared = Object.keys(
      tool.inputSchema.properties as Record<string, unknown>,
    ).filter((key) => key !== 'action');

    await tool.execute({ action: 'update_task', reference: 'X-1' }, context);
    const forwarded = Object.keys(calls[0].params);

    expect(declared.filter((key) => !forwarded.includes(key))).toEqual([]);
  });

  it('offers the same actions the service knows about', () => {
    const actions = (
      tool.inputSchema.properties as { action: { enum: string[] } }
    ).action.enum;
    expect(actions).toContain('list_epics');
    expect(actions).toContain('create_epic');
  });

  it('passes an epic name through instead of dropping it', async () => {
    await tool.execute(
      { action: 'update_task', reference: 'X-1', epicName: 'Billing rewrite' },
      context,
    );
    expect(calls[0].params.epicName).toBe('Billing rewrite');
  });
});
