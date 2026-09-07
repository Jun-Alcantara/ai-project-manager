import { PageContextService } from './page-context.service';
import type { KanbanService } from '../kanban/kanban.service';
import type { DocumentsService } from '../documents/documents.service';

const PROJECT = 'p1';
const USER = 'u1';

function build(overrides?: {
  kanban?: Partial<KanbanService>;
  documents?: Partial<DocumentsService>;
}) {
  const kanban = {
    getBoardSummary: jest
      .fn()
      .mockResolvedValue({ id: 'b1', name: 'Unity Console 2026' }),
    getTaskPreview: jest.fn().mockResolvedValue({
      reference: 'UNITY-017',
      title: 'Add automated weekly invoicing',
      excerpt: '',
      boardName: 'Unity Console 2026',
      projectName: 'UnityConsole',
    }),
    ...overrides?.kanban,
  } as unknown as KanbanService;

  const documents = {
    getDocument: jest.fn().mockResolvedValue({ title: 'Payment Spec' }),
    ...overrides?.documents,
  } as unknown as DocumentsService;

  return {
    service: new PageContextService(kanban, documents),
    kanban,
    documents,
  };
}

describe('PageContextService', () => {
  it('returns null when no pathname is given', async () => {
    const { service } = build();
    expect(await service.build(PROJECT, USER, undefined)).toBeNull();
  });

  it.each([
    ['/projects/p1', 'the project root'],
    ['/projects/p1/users', 'an unrelated project page'],
    ['/repositories', 'a non-project page'],
    ['/projects/p1/chat', 'the full chat page'],
  ])('returns null for %s (%s)', async (pathname) => {
    const { service } = build();
    expect(await service.build(PROJECT, USER, pathname)).toBeNull();
  });

  it('describes the board list', async () => {
    const { service } = build();
    const out = await service.build(PROJECT, USER, '/projects/p1/kanban');
    expect(out).toContain('the list of kanban boards');
  });

  it('describes an open board, and says no card is open', async () => {
    const { service, kanban } = build();
    const out = await service.build(PROJECT, USER, '/projects/p1/kanban/b1');

    expect(kanban.getBoardSummary).toHaveBeenCalledWith(PROJECT, 'b1', USER);
    expect(out).toContain('Board: Unity Console 2026 (id b1)');
    expect(out).toContain('No card is open');
  });

  it('describes an open task by reference and title', async () => {
    const { service, kanban } = build();
    const out = await service.build(
      PROJECT,
      USER,
      '/projects/p1/kanban/b1',
      't1',
    );

    expect(kanban.getTaskPreview).toHaveBeenCalledWith('t1');
    expect(out).toContain(
      'Open task: UNITY-017 — Add automated weekly invoicing (id t1)',
    );
    expect(out).toContain('get_task');
  });

  it('falls back to the bare title when a task has no reference', async () => {
    const { service } = build({
      kanban: {
        getTaskPreview: jest.fn().mockResolvedValue({
          reference: null,
          title: 'Untitled work',
        }),
      } as unknown as Partial<KanbanService>,
    });
    const out = await service.build(
      PROJECT,
      USER,
      '/projects/p1/kanban/b1',
      't1',
    );
    expect(out).toContain('Open task: Untitled work (id t1)');
    expect(out).not.toContain('—');
  });

  it('describes an open document', async () => {
    const { service, documents } = build();
    const out = await service.build(PROJECT, USER, '/projects/p1/documents/d1');

    expect(documents.getDocument).toHaveBeenCalledWith(PROJECT, 'd1', USER);
    expect(out).toContain('Open document: Payment Spec (id d1)');
  });

  it('treats /documents/folder/:id as the library, not a document', async () => {
    const { service, documents } = build();
    const out = await service.build(
      PROJECT,
      USER,
      '/projects/p1/documents/folder/f1',
    );

    expect(documents.getDocument).not.toHaveBeenCalled();
    expect(out).toContain('the document library');
  });

  it('describes the document library', async () => {
    const { service } = build();
    const out = await service.build(PROJECT, USER, '/projects/p1/documents');
    expect(out).toContain('the document library');
  });

  it('swallows lookup failures rather than breaking the conversation', async () => {
    const { service } = build({
      kanban: {
        getBoardSummary: jest
          .fn()
          .mockRejectedValue(new Error('Board not found')),
      } as unknown as Partial<KanbanService>,
    });

    expect(
      await service.build(PROJECT, USER, '/projects/p1/kanban/gone'),
    ).toBeNull();
  });
});
