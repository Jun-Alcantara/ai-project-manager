import { KanbanService } from './kanban.service';
import { KanbanTask } from '../entities/kanban-task.entity';

/**
 * Covers who hears about a card changing hands or columns.
 *
 * The rules worth pinning down are the negative ones: a drag that only reorders
 * is not a status change, someone already on a card is not newly assigned, and
 * an inbox that throws does not take the board write down with it. Which of the
 * recipients is the actor is `NotificationsService`'s call, not this one's, so
 * these assert what is handed over rather than what is ultimately delivered.
 */
const COLUMN_NAMES: Record<string, string> = {
  c1: 'In Build',
  c2: 'UX Review',
};

function serviceWith(
  options: { task?: Partial<KanbanTask>; assignees?: string[] } = {},
) {
  const stored = {
    id: 't1',
    boardId: 'b1',
    columnId: 'c1',
    reference: 'UNITY-066',
    title: 'Notify the assignee',
    dueDate: null,
    blockedByTaskId: null,
    position: 1024,
    ...options.task,
  } as KanbanTask;

  // Mutable, so a read taken before `setAssignees` really does see the old list
  // and one taken after sees the new — which is the whole point of the order
  // `updateTask` does those two things in.
  let assigneeRows = (options.assignees ?? []).map((userId) => ({
    taskId: stored.id,
    userId,
  }));

  const notifications = {
    notifyAssigned: jest.fn().mockResolvedValue(undefined),
    notifyStatusChange: jest.fn().mockResolvedValue(undefined),
  };

  const service = new KanbanService(
    null as never, // projectRepo
    { findOne: () => Promise.resolve({ id: 'b1', projectId: 'p1' }) } as never,
    {
      findOne: ({ where }: { where: { id: string } }) =>
        Promise.resolve(
          COLUMN_NAMES[where.id]
            ? { id: where.id, boardId: 'b1', name: COLUMN_NAMES[where.id] }
            : null,
        ),
    } as never,
    {
      findOne: () => Promise.resolve(stored),
      find: () => Promise.resolve([stored]),
      save: (task: KanbanTask) => Promise.resolve(task),
    } as never,
    null as never, // commentRepo
    {
      find: () => Promise.resolve([...assigneeRows]),
      delete: () => {
        assigneeRows = [];
        return Promise.resolve({});
      },
      insert: (rows: { taskId: string; userId: string }[]) => {
        assigneeRows = [...rows];
        return Promise.resolve({});
      },
    } as never,
    // tagRepo and taskTagRepo. Untagged tasks throughout these tests, so the
    // empty find is enough to let `loadTags` bail out before it reaches the
    // tags themselves.
    {
      find: () => Promise.resolve([]),
      count: () => Promise.resolve(0),
    } as never,
    { find: () => Promise.resolve([]) } as never,
    {
      findOne: ({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id, firstName: 'Jun', lastName: 'A' }),
      find: () => Promise.resolve([]),
    } as never,
    null as never, // realtime
    null as never, // aiRuns
    notifications as never,
    {
      findOne: () => Promise.resolve({ id: 'p1' }),
      getRole: () => Promise.resolve({ key: 'member' }),
    } as never,
    null as never, // taskEmbeddings
    null as never, // dataSource
  );

  return { service, notifications, stored };
}

/** The three arguments every notify method takes: recipients, actor, notice. */
type NotifyCall<TNotice> = [string[], string | null, TNotice];

/**
 * The arguments of the first call, typed. `jest.Mock` records them as `any`,
 * which the lint rules rightly refuse to let a test read field by field.
 */
function firstCall<TNotice>(mock: jest.Mock): NotifyCall<TNotice> {
  return mock.mock.calls[0] as NotifyCall<TNotice>;
}

interface StatusNotice {
  taskId: string;
  taskReference: string | null;
  actorName: string;
  fromColumn: string;
  toColumn: string;
}

interface AssignedNotice {
  columnName: string;
  dueDate: string | null;
}

describe('moveTask › status notices', () => {
  it('tells the assignees when the card lands in a different column', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2', 'u3'] });

    await service.moveTask(
      'p1',
      'b1',
      't1',
      { columnId: 'c2', position: 2048 },
      'u1',
    );

    expect(notifications.notifyStatusChange).toHaveBeenCalledTimes(1);
    const [userIds, actorUserId, notice] = firstCall<StatusNotice>(
      notifications.notifyStatusChange,
    );
    expect(userIds).toEqual(['u2', 'u3']);
    expect(actorUserId).toBe('u1');
    expect(notice).toMatchObject({
      taskId: 't1',
      taskReference: 'UNITY-066',
      actorName: 'Jun A',
      fromColumn: 'In Build',
      toColumn: 'UX Review',
    });
  });

  it('stays quiet when the card only changes rank inside its column', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2'] });

    // What the board sends to reorder a subtask: same column, new position.
    await service.moveTask(
      'p1',
      'b1',
      't1',
      { columnId: 'c1', position: 512 },
      'u1',
    );

    expect(notifications.notifyStatusChange).not.toHaveBeenCalled();
  });

  it('stays quiet when nobody is assigned to the card', async () => {
    const { service, notifications } = serviceWith({ assignees: [] });

    await service.moveTask(
      'p1',
      'b1',
      't1',
      { columnId: 'c2', position: 2048 },
      'u1',
    );

    expect(notifications.notifyStatusChange).not.toHaveBeenCalled();
  });

  it('names the agent when the AI is the one moving the card', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2'] });

    await service.executeToolAction(
      'p1',
      'move_task',
      { taskId: 't1', boardId: 'b1', columnId: 'c2' },
      undefined,
      'AI Joe',
    );

    const [, actorUserId, notice] = firstCall<StatusNotice>(
      notifications.notifyStatusChange,
    );
    expect(actorUserId).toBeNull();
    expect(notice.actorName).toBe('AI Joe');
  });
});

describe('updateTask › assignment notices', () => {
  it('tells only the person newly added, not the one already there', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2'] });

    await service.updateTask(
      'p1',
      'b1',
      't1',
      { assigneeUserIds: ['u2', 'u3'] },
      'u1',
    );

    expect(notifications.notifyAssigned).toHaveBeenCalledTimes(1);
    const [userIds, actorUserId, notice] = firstCall<AssignedNotice>(
      notifications.notifyAssigned,
    );
    expect(userIds).toEqual(['u3']);
    expect(actorUserId).toBe('u1');
    expect(notice).toMatchObject({ columnName: 'In Build', dueDate: null });
  });

  it('carries the due date when the card has one', async () => {
    const { service, notifications } = serviceWith({
      task: { dueDate: '2026-09-24' },
    });

    await service.updateTask(
      'p1',
      'b1',
      't1',
      { assigneeUserIds: ['u3'] },
      'u1',
    );

    const [, , notice] = firstCall<AssignedNotice>(
      notifications.notifyAssigned,
    );
    expect(notice).toMatchObject({ dueDate: '2026-09-24' });
  });

  it('stays quiet when a card is edited without touching its assignees', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2'] });

    await service.updateTask('p1', 'b1', 't1', { title: 'Renamed' }, 'u1');

    expect(notifications.notifyAssigned).not.toHaveBeenCalled();
  });

  it('stays quiet when someone is taken off the card', async () => {
    const { service, notifications } = serviceWith({ assignees: ['u2', 'u3'] });

    await service.updateTask(
      'p1',
      'b1',
      't1',
      { assigneeUserIds: ['u2'] },
      'u1',
    );

    expect(notifications.notifyAssigned).not.toHaveBeenCalled();
  });

  it('still saves the card when the inbox throws', async () => {
    const { service, notifications } = serviceWith({ assignees: [] });
    notifications.notifyAssigned.mockRejectedValue(new Error('inbox is down'));

    const view = await service.updateTask(
      'p1',
      'b1',
      't1',
      { assigneeUserIds: ['u3'] },
      'u1',
    );

    expect(view.id).toBe('t1');
  });
});
