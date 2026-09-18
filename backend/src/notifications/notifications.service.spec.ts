import { NotificationsService } from './notifications.service';
import { Notification } from '../entities/notification.entity';

/**
 * Covers the fan-out every kind of notice shares: who is dropped, what the
 * stored row holds, and that the Slack DM quotes the same detail line the inbox
 * row shows. The wording itself is asserted here rather than left to a reader,
 * because the detail line is the only place a column name or a due date is ever
 * composed.
 */
function serviceWith(members: { userId: string; email?: string | null }[]) {
  const saved: Notification[] = [];
  const published: { userId: string; type: string }[] = [];

  const slackNotifier = {
    sendMentionDm: jest.fn().mockResolvedValue(undefined),
    sendAssignedDm: jest.fn().mockResolvedValue(undefined),
    sendStatusChangeDm: jest.fn().mockResolvedValue(undefined),
  };

  const service = new NotificationsService(
    {
      create: (row: Notification) => ({ ...row, id: `n-${row.userId}` }),
      // `createdAt` is a @CreateDateColumn, so the row only has one once it has
      // been through the database — and `toView` reads it straight afterwards.
      save: (rows: Notification[]) => {
        const stored = rows.map((row) => ({ ...row, createdAt: new Date() }));
        saved.push(...stored);
        return Promise.resolve(stored);
      },
    } as never,
    {
      // Stands in for the membership filter: only the ids handed in here are
      // ever members, so a target missing from this list is dropped.
      find: ({ where }: { where: { userId: { value: string[] } } }) => {
        const asked = where.userId.value;
        return Promise.resolve(
          members
            .filter((member) => asked.includes(member.userId))
            .map((member) => ({
              userId: member.userId,
              user:
                member.email === null
                  ? null
                  : { email: member.email ?? `${member.userId}@example.com` },
            })),
        );
      },
    } as never,
    {
      publishToUser: (
        userId: string,
        event: { notification: { type: string } },
      ) => published.push({ userId, type: event.notification.type }),
    } as never,
    slackNotifier as never,
  );

  return { service, slackNotifier, saved, published };
}

const card = {
  projectId: 'p1',
  boardId: 'b1',
  taskId: 't1',
  actorName: 'Jun A',
  taskReference: 'UNITY-066',
  taskTitle: 'Notify the assignee',
};

describe('notifyAssigned', () => {
  it('files a notice whose detail line is the column and the due date', async () => {
    const { service, slackNotifier, saved, published } = serviceWith([
      { userId: 'u3' },
    ]);

    await service.notifyAssigned(['u3'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: '2026-09-24',
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      userId: 'u3',
      type: 'task_assigned',
      commentId: null,
      excerpt: 'In Build · due 24 Sep',
      taskReference: 'UNITY-066',
    });
    expect(published).toEqual([{ userId: 'u3', type: 'task_assigned' }]);

    // The DM quotes exactly what the inbox row shows.
    expect(slackNotifier.sendAssignedDm).toHaveBeenCalledWith(
      'u3',
      'u3@example.com',
      expect.objectContaining({
        taskId: 't1',
        actorName: 'Jun A',
        detail: 'In Build · due 24 Sep',
      }),
    );
  });

  it('leaves the due date out when the card has none', async () => {
    const { service, saved } = serviceWith([{ userId: 'u3' }]);

    await service.notifyAssigned(['u3'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: null,
    });

    expect(saved[0].excerpt).toBe('In Build');
  });

  it('keeps the column name and due date out of the stored row', async () => {
    const { service, saved } = serviceWith([{ userId: 'u3' }]);

    await service.notifyAssigned(['u3'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: '2026-09-24',
    });

    // They belong to the notice, not to the entity — there is no column for
    // either, and a stray property has no business riding into a save.
    expect(saved[0]).not.toHaveProperty('columnName');
    expect(saved[0]).not.toHaveProperty('dueDate');
  });

  it('drops the person who did the assigning', async () => {
    const { service, slackNotifier, saved } = serviceWith([
      { userId: 'u1' },
      { userId: 'u3' },
    ]);

    await service.notifyAssigned(['u1', 'u3'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: null,
    });

    expect(saved.map((row) => row.userId)).toEqual(['u3']);
    expect(slackNotifier.sendAssignedDm).toHaveBeenCalledTimes(1);
  });

  it('files nothing when the only target assigned it to themselves', async () => {
    const { service, saved } = serviceWith([{ userId: 'u1' }]);

    await service.notifyAssigned(['u1'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: null,
    });

    expect(saved).toHaveLength(0);
  });

  it('drops a target who is not a member of the project', async () => {
    const { service, saved } = serviceWith([{ userId: 'u3' }]);

    await service.notifyAssigned(['u3', 'outsider'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: null,
    });

    expect(saved.map((row) => row.userId)).toEqual(['u3']);
  });

  it('still files the in-app notice for a member with no email to DM', async () => {
    const { service, slackNotifier, saved } = serviceWith([
      { userId: 'u3', email: null },
    ]);

    await service.notifyAssigned(['u3'], 'u1', {
      ...card,
      columnName: 'In Build',
      dueDate: null,
    });

    expect(saved).toHaveLength(1);
    expect(slackNotifier.sendAssignedDm).not.toHaveBeenCalled();
  });
});

describe('notifyStatusChange', () => {
  it('files a notice whose detail line is the move it describes', async () => {
    const { service, slackNotifier, saved } = serviceWith([{ userId: 'u3' }]);

    await service.notifyStatusChange(['u3'], 'u1', {
      ...card,
      fromColumn: 'In Build',
      toColumn: 'UX Review',
    });

    expect(saved[0]).toMatchObject({
      type: 'task_status_changed',
      commentId: null,
      excerpt: 'In Build → UX Review',
    });
    expect(slackNotifier.sendStatusChangeDm).toHaveBeenCalledWith(
      'u3',
      'u3@example.com',
      expect.objectContaining({ detail: 'In Build → UX Review' }),
    );
  });
});

describe('notifyMentions', () => {
  it('still files a mention with its comment id and excerpt', async () => {
    const { service, slackNotifier, saved } = serviceWith([{ userId: 'u3' }]);

    await service.notifyMentions(['u3'], 'u1', {
      ...card,
      commentId: 'c9',
      excerpt: 'can you check the DST edge case here?',
    });

    expect(saved[0]).toMatchObject({
      type: 'comment_mention',
      commentId: 'c9',
      excerpt: 'can you check the DST edge case here?',
    });
    expect(slackNotifier.sendMentionDm).toHaveBeenCalledWith(
      'u3',
      'u3@example.com',
      expect.objectContaining({
        detail: 'can you check the DST edge case here?',
      }),
    );
  });
});
