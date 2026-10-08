import { BadRequestException } from '@nestjs/common';
import { KanbanService } from './kanban.service';
import { KanbanTask } from '../entities/kanban-task.entity';

/**
 * Covers the two things the pure helper cannot see: that a patch nulls the
 * block document the editor renders from, and that a rejected patch never
 * reaches the database.
 */
function serviceWith(task: Partial<KanbanTask>) {
  const stored = {
    id: 't1',
    boardId: 'b1',
    reference: 'APRAS-004',
    description: null,
    descriptionJson: [{ stale: true }],
    technicalNotes: null,
    technicalNotesJson: [{ stale: true }],
    acceptanceCriteria: null,
    acceptanceCriteriaJson: [{ stale: true }],
    ...task,
  } as KanbanTask;

  const saved: KanbanTask[] = [];
  const taskRepo = {
    createQueryBuilder: () => ({
      innerJoin: () => taskRepo.createQueryBuilder(),
      where: () => taskRepo.createQueryBuilder(),
      andWhere: () => taskRepo.createQueryBuilder(),
      getOne: () => Promise.resolve(stored),
    }),
  };
  // Stands in for the pessimistic-write lock: the transaction hands the
  // patch a manager whose findOne/save operate on the same `stored` row,
  // same as a real locked re-read would.
  const dataSource = {
    transaction: (work: (manager: unknown) => Promise<unknown>) =>
      work({
        findOne: () => Promise.resolve(stored),
        save: (t: KanbanTask) => {
          saved.push(t);
          return Promise.resolve(t);
        },
      }),
  };

  // Positional, so the only two that matter are taskRepo (4th) and dataSource
  // (last); the rest are unused by these paths. A new constructor dependency
  // between them means one more null here — which is what adding the assignee
  // repository did.
  const service = new KanbanService(
    null as never,
    null as never,
    null as never,
    taskRepo as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    dataSource as never,
  );
  return { service, stored, saved };
}

const body = [
  '## Requirements',
  '',
  '- Reset links stay valid until used.',
].join('\n');

const patch = (
  edits: { find: string; replace: string }[],
  field = 'description',
) => ({
  reference: 'APRAS-004',
  field,
  edits,
});

describe('executeToolAction › patch_task_body', () => {
  it('nulls descriptionJson so the editor reparses the patched markdown', async () => {
    const { service, saved } = serviceWith({ description: body });

    await service.executeToolAction(
      'p1',
      'patch_task_body',
      patch([
        {
          find: '- Reset links stay valid until used.',
          replace: '- A reset link expires after an hour.',
        },
      ]),
    );

    expect(saved).toHaveLength(1);
    expect(saved[0].description).toContain('expires after an hour');
    expect(saved[0].descriptionJson).toBeNull();
  });

  it('nulls technicalNotesJson when it is the notes being patched', async () => {
    const { service, saved } = serviceWith({ technicalNotes: body });

    await service.executeToolAction(
      'p1',
      'patch_task_body',
      patch(
        [
          {
            find: '- Reset links stay valid until used.',
            replace: '- See src/auth/reset.ts.',
          },
        ],
        'technicalNotes',
      ),
    );

    expect(saved[0].technicalNotesJson).toBeNull();
    // The other body is left exactly as it was.
    expect(saved[0].descriptionJson).not.toBeNull();
  });

  it('nulls acceptanceCriteriaJson when it is the criteria being patched', async () => {
    const { service, saved } = serviceWith({ acceptanceCriteria: body });

    await service.executeToolAction(
      'p1',
      'patch_task_body',
      patch(
        [
          {
            find: '- Reset links stay valid until used.',
            replace: '- [ ] A reset link is refused an hour after it is sent.',
          },
        ],
        'acceptanceCriteria',
      ),
    );

    expect(saved[0].acceptanceCriteria).toContain('refused an hour');
    expect(saved[0].acceptanceCriteriaJson).toBeNull();
    expect(saved[0].descriptionJson).not.toBeNull();
  });

  it('saves nothing when an edit does not match', async () => {
    const { service, saved } = serviceWith({ description: body });

    await expect(
      service.executeToolAction(
        'p1',
        'patch_task_body',
        patch([{ find: 'not in the body', replace: 'x' }]),
      ),
    ).rejects.toThrow(BadRequestException);

    expect(saved).toHaveLength(0);
  });

  it('rejects an unknown field before touching the database', async () => {
    const { service, saved } = serviceWith({ description: body });

    await expect(
      service.executeToolAction(
        'p1',
        'patch_task_body',
        patch([{ find: 'a', replace: 'b' }], 'notes'),
      ),
    ).rejects.toThrow(/field must be one of "description", "technicalNotes"/);

    expect(saved).toHaveLength(0);
  });

  it('points at update_task when the field is empty', async () => {
    const { service } = serviceWith({ description: null });

    await expect(
      service.executeToolAction(
        'p1',
        'patch_task_body',
        patch([{ find: 'a', replace: 'b' }]),
      ),
    ).rejects.toThrow(/nothing to patch. Use update_task/);
  });

  it('returns the changed regions rather than the whole body', async () => {
    const { service } = serviceWith({ description: body });

    const result = JSON.parse(
      await service.executeToolAction(
        'p1',
        'patch_task_body',
        patch([
          {
            find: '- Reset links stay valid until used.',
            replace: '- A reset link expires after an hour.',
          },
        ]),
      ),
    ) as {
      patched: boolean;
      reference: string;
      field: string;
      editsApplied: number;
      edits: { context: string }[];
      text?: string;
    };

    expect(result).toMatchObject({
      patched: true,
      reference: 'APRAS-004',
      field: 'description',
      editsApplied: 1,
    });
    expect(result.edits[0].context).toContain(
      '- A reset link expires after an hour.',
    );
    expect(result.text).toBeUndefined();
  });
});
