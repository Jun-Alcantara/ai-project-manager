import {
  SESSION_WINDOW_MS,
  diffStates,
  planRevisions,
  stateFromRevisions,
  type RevisionState,
} from './block-history';
import type { BlockRow } from './block-tree';

const now = new Date('2026-09-29T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

const row = (id: string, text: string, position = 1024): BlockRow => ({
  id,
  parentId: null,
  position,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text }],
  version: 5,
});

const rev = (
  over: Partial<RevisionState> & { blockId: string },
): RevisionState => ({
  id: `r-${over.blockId}`,
  version: 1,
  kind: 'edited',
  parentId: null,
  position: 1024,
  hasContent: true,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text: 'old' }],
  userId: 'u1',
  updatedAt: ago(60_000),
  ...over,
});

describe('planRevisions', () => {
  const plan = (
    kinds: Record<string, 'created' | 'edited' | 'moved'>,
    latest: RevisionState[],
    options: { deletes?: string[]; userId?: string | null } = {},
  ) =>
    planRevisions({
      kinds,
      deletes: options.deletes ?? [],
      current: new Map([
        ['a', row('a', 'new')],
        ['b', row('b', 'B')],
      ]),
      latest: new Map(latest.map((r) => [r.blockId, r])),
      version: 5,
      userId: options.userId === undefined ? 'u1' : options.userId,
      now,
    });

  it('merges a quick follow-up edit into the same session', () => {
    const [write] = plan({ a: 'edited' }, [rev({ blockId: 'a' })]);
    expect(write).toMatchObject({
      action: 'update',
      id: 'r-a',
      revision: {
        version: 5,
        kind: 'edited',
        content: [{ type: 'text', text: 'new' }],
      },
    });
  });

  it('starts a new revision once the session window has passed', () => {
    const [write] = plan({ a: 'edited' }, [
      rev({ blockId: 'a', updatedAt: ago(SESSION_WINDOW_MS + 1) }),
    ]);
    expect(write.action).toBe('insert');
  });

  it('starts a new revision when someone else edited last', () => {
    const [write] = plan({ a: 'edited' }, [
      rev({ blockId: 'a', userId: 'u2' }),
    ]);
    expect(write.action).toBe('insert');
  });

  it('never merges changes nobody made, like the legacy split', () => {
    const [write] = plan(
      { a: 'edited' },
      [rev({ blockId: 'a', userId: null })],
      {
        userId: null,
      },
    );
    expect(write.action).toBe('insert');
  });

  it('records a move without copying the content', () => {
    const [write] = plan({ b: 'moved' }, []);
    expect(write).toMatchObject({
      action: 'insert',
      revision: {
        kind: 'moved',
        hasContent: false,
        content: null,
        props: null,
      },
    });
  });

  it('keeps "created" when a block made this session is edited again', () => {
    const [write] = plan({ a: 'edited' }, [
      rev({ blockId: 'a', kind: 'created' }),
    ]);
    expect(write).toMatchObject({
      action: 'update',
      revision: { kind: 'created' },
    });
  });

  it('a move merged into an edit session keeps the content', () => {
    const [write] = plan({ a: 'moved' }, [rev({ blockId: 'a' })]);
    expect(write).toMatchObject({
      action: 'update',
      revision: {
        kind: 'edited',
        hasContent: true,
        content: [{ type: 'text', text: 'new' }],
      },
    });
  });

  it('leaves no trace of a block made and deleted in one session', () => {
    const writes = plan({}, [rev({ blockId: 'x', kind: 'created' })], {
      deletes: ['x'],
    });
    expect(writes).toEqual([{ action: 'remove', id: 'r-x' }]);
  });

  it('never merges a deliberate whole-document write like a restore', () => {
    const writes = planRevisions({
      kinds: {},
      deletes: ['x'],
      current: new Map(),
      latest: new Map([['x', rev({ blockId: 'x', kind: 'created' })]]),
      version: 5,
      userId: 'u1',
      now,
      merge: false,
    });
    // Without merge the block made minutes ago keeps its own history entry.
    expect(writes).toMatchObject([
      { action: 'insert', revision: { blockId: 'x', kind: 'deleted' } },
    ]);
  });

  it('records a delete of an older block', () => {
    const [write] = plan({}, [], { deletes: ['b'] });
    expect(write).toMatchObject({
      action: 'insert',
      revision: { blockId: 'b', kind: 'deleted', hasContent: false },
    });
  });
});

describe('stateFromRevisions', () => {
  it('takes placement from the latest revision and content from the latest with content', () => {
    const rows = stateFromRevisions(
      [
        rev({
          blockId: 'a',
          version: 3,
          kind: 'moved',
          hasContent: false,
          position: 9,
          type: null,
        }),
      ],
      [rev({ blockId: 'a', version: 2 })],
    );
    expect(rows).toEqual([
      expect.objectContaining({
        id: 'a',
        position: 9,
        content: [{ type: 'text', text: 'old' }],
      }),
    ]);
  });

  it('leaves out deleted blocks', () => {
    const rows = stateFromRevisions(
      [rev({ blockId: 'a', kind: 'deleted', hasContent: false })],
      [rev({ blockId: 'a' })],
    );
    expect(rows).toEqual([]);
  });
});

describe('diffStates', () => {
  it('sorts blocks into added, removed, edited and moved', () => {
    const before = [row('a', 'A', 1), row('b', 'B', 2), row('c', 'C', 3)];
    const after = [row('c', 'C', 0), row('a', 'A!', 1), row('d', 'D', 4)];
    const diff = diffStates(before, after);
    expect(diff.added.map((b) => b.id)).toEqual(['d']);
    expect(diff.removed.map((b) => b.id)).toEqual(['b']);
    expect(diff.edited.map((e) => e.after.id)).toEqual(['a']);
    expect(diff.moved).toEqual(['c']);
  });

  it('does not call the block after an insertion moved', () => {
    const before = [row('a', 'A', 1), row('b', 'B', 2)];
    const after = [row('a', 'A', 1), row('x', 'X', 1.5), row('b', 'B', 2)];
    expect(diffStates(before, after).moved).toEqual([]);
  });
});
