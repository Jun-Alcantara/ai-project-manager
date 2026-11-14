import { KanbanService } from './kanban.service';
import { KanbanTag } from '../entities/kanban-tag.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskTag } from '../entities/kanban-task-tag.entity';
import { Notification } from '../entities/notification.entity';
import { TaskEmbeddingChunk } from '../entities/task-embedding-chunk.entity';

/**
 * Covers the one write in the project kanban home that can lose data.
 *
 * A transfer rewrites every field on a card that names a board, and the rules
 * worth pinning down are the ones a reader would not guess: a subtask's rank is
 * left alone while its board and column are not, tags are re-applied by name
 * rather than deleted, the source board is told the card has gone, and a card
 * that is itself a subtask cannot be moved on its own.
 */

const BOARDS: Record<string, { id: string; projectId: string }> = {
  b1: { id: 'b1', projectId: 'p1' },
  b2: { id: 'b2', projectId: 'p1' },
};

const COLUMNS: Record<string, { id: string; boardId: string; name: string }> = {
  c1: { id: 'c1', boardId: 'b1', name: 'In Progress' },
  c2: { id: 'c2', boardId: 'b2', name: 'Triage' },
};

/** Both boards' tag vocabularies. "bug" is on both, "spike" only on b1. */
const TAGS: KanbanTag[] = [
  {
    id: 'tag-b1-bug',
    boardId: 'b1',
    name: 'bug',
    color: '#ef4444',
  } as KanbanTag,
  {
    id: 'tag-b1-spike',
    boardId: 'b1',
    name: 'Spike',
    color: '#22c55e',
  } as KanbanTag,
  {
    id: 'tag-b2-bug',
    boardId: 'b2',
    name: 'Bug',
    color: '#f97316',
  } as KanbanTag,
];

interface Harness {
  task?: Partial<KanbanTask>;
  subtasks?: Partial<KanbanTask>[];
  /** Join rows the card and its subtasks wear before the move. */
  taskTags?: { taskId: string; tagId: string }[];
}

function serviceWith(options: Harness = {}) {
  const stored = {
    id: 't1',
    boardId: 'b1',
    columnId: 'c1',
    parentTaskId: null,
    reference: 'UNITY-014',
    title: 'Rework the invite flow',
    dueDate: null,
    blockedByTaskId: null,
    position: 1024,
    ...options.task,
  } as KanbanTask;

  const subtasks = (options.subtasks ?? []).map(
    (subtask) =>
      ({
        boardId: 'b1',
        columnId: 'c1',
        parentTaskId: 't1',
        reference: null,
        title: 'A subtask',
        position: 1024,
        ...subtask,
      }) as KanbanTask,
  );

  let taskTagRows = [...(options.taskTags ?? [])];

  // Every write the transaction makes, in order, so a test can assert on what
  // was rewritten *and* on what was left alone.
  const updates: { entity: unknown; where: unknown; set: unknown }[] = [];
  const saved: KanbanTask[] = [];

  const manager = {
    findOne: (entity: unknown, { where }: { where: { id: string } }) =>
      Promise.resolve(where.id === stored.id ? stored : null),
    find: (entity: unknown, { where }: { where: Record<string, unknown> }) => {
      if (entity === KanbanTask) return Promise.resolve(subtasks);
      if (entity === KanbanTaskTag) return Promise.resolve([...taskTagRows]);
      if (entity === KanbanTag) {
        const boardId = (where as { boardId?: string }).boardId;
        return Promise.resolve(
          boardId
            ? TAGS.filter((tag) => tag.boardId === boardId)
            : TAGS.filter((tag) =>
                (
                  (where as { id?: { _value?: string[] } }).id?._value ?? []
                ).includes(tag.id),
              ),
        );
      }
      return Promise.resolve([]);
    },
    save: (task: KanbanTask) => {
      saved.push(task);
      return Promise.resolve(task);
    },
    update: (entity: unknown, where: unknown, set: unknown) => {
      updates.push({ entity, where, set });
      if (entity === KanbanTask) {
        for (const subtask of subtasks) Object.assign(subtask, set);
      }
      return Promise.resolve({});
    },
    delete: (entity: unknown) => {
      if (entity === KanbanTaskTag) taskTagRows = [];
      return Promise.resolve({});
    },
    insert: (entity: unknown, rows: { taskId: string; tagId: string }[]) => {
      if (entity === KanbanTaskTag) taskTagRows = [...rows];
      return Promise.resolve({});
    },
  };

  /** Chainable enough for the two grouped comment counts, which find nothing. */
  const queryBuilder: Record<string, unknown> = {
    getRawMany: () => Promise.resolve([]),
  };
  for (const method of [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'groupBy',
  ]) {
    queryBuilder[method] = () => queryBuilder;
  }

  const realtime = { publishToBoard: jest.fn() };
  const notifications = {
    notifyAssigned: jest.fn().mockResolvedValue(undefined),
    notifyStatusChange: jest.fn().mockResolvedValue(undefined),
  };

  const service = new KanbanService(
    null as never, // projectRepo
    {
      findOne: ({ where }: { where: { id: string; projectId: string } }) =>
        Promise.resolve(
          BOARDS[where.id]?.projectId === where.projectId
            ? BOARDS[where.id]
            : null,
        ),
    } as never,
    {
      findOne: ({ where }: { where: { id: string; boardId?: string } }) => {
        const column = COLUMNS[where.id];
        if (!column) return Promise.resolve(null);
        if (where.boardId && column.boardId !== where.boardId) {
          return Promise.resolve(null);
        }
        return Promise.resolve(column);
      },
    } as never,
    {
      findOne: ({ where }: { where: { id?: string; boardId?: string } }) =>
        Promise.resolve(where.id === stored.id ? stored : null),
      find: () => Promise.resolve([stored, ...subtasks]),
      save: (task: KanbanTask) => Promise.resolve(task),
    } as never,
    // commentRepo. The counts the published view carries are grouped queries;
    // nothing here has comments, so the builder only has to be chainable.
    {
      find: () => Promise.resolve([]),
      createQueryBuilder: () => queryBuilder,
    } as never,
    { find: () => Promise.resolve([]) } as never, // taskAssigneeRepo
    {
      find: () => Promise.resolve([]),
      // What `assertTagsAllowed` checks after the move: every tag now on the
      // card is one the destination board defines.
      count: ({
        where,
      }: {
        where: { boardId: string; id: { _value: string[] } };
      }) =>
        Promise.resolve(
          TAGS.filter(
            (tag) =>
              tag.boardId === where.boardId && where.id._value.includes(tag.id),
          ).length,
        ),
    } as never,
    { find: () => Promise.resolve([...taskTagRows]) } as never,
    { find: () => Promise.resolve([]) } as never, // userRepo
    realtime as never,
    null as never, // aiRuns
    notifications as never,
    { findOne: () => Promise.resolve({ id: 'p1' }) } as never,
    null as never, // taskEmbeddings
    {
      transaction: (run: (m: typeof manager) => Promise<KanbanTask>) =>
        run(manager),
    } as never,
  );

  return { service, realtime, stored, subtasks, updates, saved, manager };
}

/** The join rows the card wears after the move, read off the fake manager. */
function appliedTagIds(
  updates: { entity: unknown; where: unknown; set: unknown }[],
  entity: unknown,
): { where: unknown; set: unknown }[] {
  return updates.filter((update) => update.entity === entity);
}

describe('transferTask', () => {
  it('rehomes the card and appends it to the bottom of the target column', async () => {
    const { service, stored } = serviceWith();

    const result = await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2' },
      'u1',
    );

    expect(stored.boardId).toBe('b2');
    expect(stored.columnId).toBe('c2');
    // `nextTaskPosition` saw no card in c2, so the first slot is one step in.
    expect(stored.position).toBe(1024);
    expect(result.subtasksMoved).toBe(0);
  });

  it('moves a subtask’s board and column but never its rank', async () => {
    const { service, subtasks } = serviceWith({
      subtasks: [{ id: 't1a', position: 2048 }],
    });

    const result = await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2' },
      'u1',
    );

    expect(result.subtasksMoved).toBe(1);
    expect(subtasks[0].boardId).toBe('b2');
    // Repointed because it is a live cascading key to the *source* board's
    // column, which would otherwise take the subtask with it.
    expect(subtasks[0].columnId).toBe('c2');
    // Left alone: a subtask's rank orders it inside its parent and takes no
    // part in column ordering, so re-appending it would scramble the list.
    expect(subtasks[0].position).toBe(2048);
  });

  it('re-applies tags the destination board defines and reports the rest', async () => {
    const { service, manager } = serviceWith({
      taskTags: [
        { taskId: 't1', tagId: 'tag-b1-bug' },
        { taskId: 't1', tagId: 'tag-b1-spike' },
      ],
    });

    const result = await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2' },
      'u1',
    );

    // Matched case-insensitively: b1 spells it "bug", b2 spells it "Bug".
    expect(result.tagsMatched).toEqual(['bug']);
    expect(result.tagsDropped).toEqual(['Spike']);
    const remaining = await manager.find(KanbanTaskTag, { where: {} });
    expect(remaining).toEqual([{ taskId: 't1', tagId: 'tag-b2-bug' }]);
  });

  it('clears every tag when asked to drop them', async () => {
    const { service, manager } = serviceWith({
      taskTags: [{ taskId: 't1', tagId: 'tag-b1-bug' }],
    });

    const result = await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2', tagMode: 'drop' },
      'u1',
    );

    expect(result.tagsMatched).toEqual([]);
    expect(result.tagsDropped).toEqual(['bug']);
    expect(await manager.find(KanbanTaskTag, { where: {} })).toEqual([]);
  });

  it('repoints the denormalised boardId on notifications and embedding chunks', async () => {
    const { service, updates } = serviceWith();

    await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2' },
      'u1',
    );

    // An inbox notice left pointing at the old board links to a card the
    // server will not find there.
    expect(appliedTagIds(updates, Notification)).toHaveLength(1);
    expect(appliedTagIds(updates, Notification)[0].set).toEqual({
      boardId: 'b2',
    });
    expect(appliedTagIds(updates, TaskEmbeddingChunk)[0].set).toEqual({
      boardId: 'b2',
    });
  });

  it('tells the source board the card has gone', async () => {
    const { service, realtime } = serviceWith();

    await service.transferTask(
      'p1',
      'b1',
      't1',
      { toBoardId: 'b2', toColumnId: 'c2' },
      'u1',
    );

    expect(realtime.publishToBoard).toHaveBeenCalledWith('b1', {
      type: 'task.removed',
      taskId: 't1',
      toBoardId: 'b2',
    });
    // And the destination hears about the arrival.
    expect(realtime.publishToBoard).toHaveBeenCalledWith(
      'b2',
      expect.objectContaining({ type: 'task.updated', taskId: 't1' }),
    );
  });

  it('refuses to move a subtask on its own', async () => {
    const { service } = serviceWith({ task: { parentTaskId: 'parent' } });

    await expect(
      service.transferTask(
        'p1',
        'b1',
        't1',
        { toBoardId: 'b2', toColumnId: 'c2' },
        'u1',
      ),
    ).rejects.toThrow('Move the parent task');
  });

  it('refuses a move to the board the card is already on', async () => {
    const { service } = serviceWith();

    await expect(
      service.transferTask(
        'p1',
        'b1',
        't1',
        { toBoardId: 'b1', toColumnId: 'c1' },
        'u1',
      ),
    ).rejects.toThrow('already on this board');
  });

  it('refuses a column that belongs to a different board', async () => {
    const { service } = serviceWith();

    await expect(
      service.transferTask(
        'p1',
        'b1',
        't1',
        // c1 is on b1, not on the board being moved to.
        { toBoardId: 'b2', toColumnId: 'c1' },
        'u1',
      ),
    ).rejects.toThrow('Column not found');
  });
});
