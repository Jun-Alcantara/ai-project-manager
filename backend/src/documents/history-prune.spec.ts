import {
  KEEP_ALL_DAYS,
  KEEP_DAILY_DAYS,
  planPrune,
  PrunableRevision,
} from './history-prune';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-09-29T12:00:00.000Z');

let seq = 0;
function rev(
  overrides: Partial<PrunableRevision> &
    Pick<PrunableRevision, 'version' | 'updatedAt'>,
): PrunableRevision {
  seq += 1;
  return {
    id: `r${seq}`,
    blockId: 'b1',
    kind: 'edited',
    hasContent: true,
    type: 'paragraph',
    props: { level: seq },
    content: [{ type: 'text', text: `v${overrides.version}` }],
    ...overrides,
  };
}

const moved = (
  o: Partial<PrunableRevision> &
    Pick<PrunableRevision, 'version' | 'updatedAt'>,
) =>
  rev({
    kind: 'moved',
    hasContent: false,
    type: null,
    props: null,
    content: null,
    ...o,
  });

const deleted = (
  o: Partial<PrunableRevision> &
    Pick<PrunableRevision, 'version' | 'updatedAt'>,
) =>
  rev({
    kind: 'deleted',
    hasContent: false,
    type: null,
    props: null,
    content: null,
    ...o,
  });

/** A time `days` days (plus `ms`) before NOW. */
const ago = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY - ms);

/** A fixed UTC instant, for tests that care about calendar edges. */
const at = (iso: string) => new Date(iso);

describe('planPrune', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('returns an empty plan for no revisions', () => {
    expect(planPrune([], NOW)).toEqual({ deleteIds: [], updates: [] });
  });

  it('leaves revisions from the last 30 days alone, however many there are', () => {
    const revs = [1, 2, 3, 4].map((v) =>
      rev({ version: v, updatedAt: ago(5, v * 1000) }),
    );
    expect(planPrune(revs, NOW)).toEqual({ deleteIds: [], updates: [] });
  });

  it('keeps one revision per block per UTC day in the daily tier — the highest version', () => {
    const a = rev({ version: 1, updatedAt: at('2026-06-10T01:00:00Z') });
    const b = rev({ version: 3, updatedAt: at('2026-06-10T09:00:00Z') });
    const c = rev({ version: 2, updatedAt: at('2026-06-10T23:59:59Z') });
    const nextDay = rev({ version: 4, updatedAt: at('2026-06-11T00:00:00Z') });
    const plan = planPrune([a, b, c, nextDay], NOW);
    expect(plan.deleteIds.sort()).toEqual([a.id, c.id].sort());
    expect(plan.updates).toEqual([]);
  });

  it('uses UTC days, not local ones', () => {
    // Same local evening in UTC-8, but two different UTC days.
    const a = rev({ version: 1, updatedAt: at('2026-06-10T23:30:00Z') });
    const b = rev({ version: 2, updatedAt: at('2026-06-11T00:30:00Z') });
    expect(planPrune([a, b], NOW).deleteIds).toEqual([]);
  });

  it('keeps one revision per block per UTC month in the monthly tier', () => {
    const a = rev({ version: 1, updatedAt: at('2025-03-01T00:00:00Z') });
    const b = rev({ version: 2, updatedAt: at('2025-03-15T00:00:00Z') });
    const c = rev({ version: 5, updatedAt: at('2025-03-31T23:59:59Z') });
    const april = rev({ version: 6, updatedAt: at('2025-04-01T00:00:00Z') });
    const plan = planPrune([a, b, c, april], NOW);
    expect(plan.deleteIds.sort()).toEqual([a.id, b.id].sort());
    expect(plan.updates).toEqual([]);
  });

  it('never merges revisions of different blocks', () => {
    const a = rev({
      blockId: 'b1',
      version: 1,
      updatedAt: at('2025-03-01T00:00:00Z'),
    });
    const b = rev({
      blockId: 'b2',
      version: 2,
      updatedAt: at('2025-03-02T00:00:00Z'),
    });
    const c = rev({
      blockId: 'b1',
      version: 3,
      updatedAt: at('2026-06-10T01:00:00Z'),
    });
    const d = rev({
      blockId: 'b2',
      version: 4,
      updatedAt: at('2026-06-10T02:00:00Z'),
    });
    expect(planPrune([a, b, c, d], NOW)).toEqual({
      deleteIds: [],
      updates: [],
    });
  });

  it('copies the newest dropped content into a kept `moved` revision', () => {
    const older = rev({
      version: 1,
      updatedAt: at('2026-06-10T01:00:00Z'),
      type: 'heading',
    });
    const newest = rev({
      version: 2,
      updatedAt: at('2026-06-10T02:00:00Z'),
      type: 'paragraph',
      props: { textColor: 'red' },
      content: [{ type: 'text', text: 'latest' }],
    });
    const move = moved({ version: 3, updatedAt: at('2026-06-10T03:00:00Z') });
    const plan = planPrune([move, older, newest], NOW);
    expect(plan.deleteIds.sort()).toEqual([older.id, newest.id].sort());
    expect(plan.updates).toEqual([
      {
        id: move.id,
        kind: 'edited',
        hasContent: true,
        type: 'paragraph',
        props: { textColor: 'red' },
        content: [{ type: 'text', text: 'latest' }],
      },
    ]);
  });

  it('leaves a kept `moved` alone when the bucket held only other moves', () => {
    const m1 = moved({ version: 1, updatedAt: at('2026-06-10T01:00:00Z') });
    const m2 = moved({ version: 2, updatedAt: at('2026-06-10T02:00:00Z') });
    const plan = planPrune([m1, m2], NOW);
    expect(plan.deleteIds).toEqual([m1.id]);
    expect(plan.updates).toEqual([]);
  });

  it('does not give a kept `deleted` revision any content', () => {
    const edit = rev({ version: 1, updatedAt: at('2025-03-01T00:00:00Z') });
    const gone = deleted({ version: 2, updatedAt: at('2025-03-20T00:00:00Z') });
    const plan = planPrune([edit, gone], NOW);
    expect(plan.deleteIds).toEqual([edit.id]);
    expect(plan.updates).toEqual([]);
  });

  it('makes a kept `moved` a `created` when the block was born in that bucket', () => {
    const born = rev({
      kind: 'created',
      version: 1,
      updatedAt: at('2026-06-10T01:00:00Z'),
    });
    const move = moved({ version: 2, updatedAt: at('2026-06-10T02:00:00Z') });
    const plan = planPrune([born, move], NOW);
    expect(plan.deleteIds).toEqual([born.id]);
    expect(plan.updates).toEqual([
      {
        id: move.id,
        kind: 'created',
        hasContent: true,
        type: born.type,
        props: born.props,
        content: born.content,
      },
    ]);
  });

  it('takes content from a later edit, not the creation, when both were dropped', () => {
    const born = rev({
      kind: 'created',
      version: 1,
      updatedAt: at('2026-06-10T01:00:00Z'),
    });
    const edit = rev({ version: 2, updatedAt: at('2026-06-10T02:00:00Z') });
    const move = moved({ version: 3, updatedAt: at('2026-06-10T03:00:00Z') });
    const plan = planPrune([born, edit, move], NOW);
    expect(plan.updates).toEqual([
      {
        id: move.id,
        kind: 'created',
        hasContent: true,
        type: edit.type,
        props: edit.props,
        content: edit.content,
      },
    ]);
  });

  it('leaves a kept content-bearing revision as it is', () => {
    const born = rev({
      kind: 'created',
      version: 1,
      updatedAt: at('2026-06-10T01:00:00Z'),
    });
    const edit = rev({ version: 2, updatedAt: at('2026-06-10T02:00:00Z') });
    const plan = planPrune([born, edit], NOW);
    expect(plan.deleteIds).toEqual([born.id]);
    expect(plan.updates).toEqual([]);
  });

  it('keeps each bucket independent within one block', () => {
    const d1a = rev({ version: 1, updatedAt: at('2026-06-10T01:00:00Z') });
    const d1b = moved({ version: 2, updatedAt: at('2026-06-10T02:00:00Z') });
    const d2a = moved({ version: 3, updatedAt: at('2026-06-11T01:00:00Z') });
    const d2b = moved({ version: 4, updatedAt: at('2026-06-11T02:00:00Z') });
    const plan = planPrune([d1a, d1b, d2a, d2b], NOW);
    expect(plan.deleteIds.sort()).toEqual([d1a.id, d2a.id].sort());
    // Day two had no content of its own to lose; day one's survivor now holds it.
    expect(plan.updates.map((u) => u.id)).toEqual([d1b.id]);
  });

  describe('tier boundaries', () => {
    it('keeps everything at exactly 30 days old', () => {
      const a = rev({ version: 1, updatedAt: ago(KEEP_ALL_DAYS) });
      const b = rev({ version: 2, updatedAt: ago(KEEP_ALL_DAYS) });
      expect(planPrune([a, b], NOW).deleteIds).toEqual([]);
    });

    it('thins revisions one millisecond past 30 days', () => {
      const a = rev({ version: 1, updatedAt: ago(KEEP_ALL_DAYS, 2) });
      const b = rev({ version: 2, updatedAt: ago(KEEP_ALL_DAYS, 1) });
      expect(planPrune([a, b], NOW).deleteIds).toEqual([a.id]);
    });

    it('does not bucket a revision at exactly 30 days with an older one the same day', () => {
      // NOW is noon, so 30 days ago at noon and 30 days ago plus 1 hour share a UTC day.
      const recent = rev({ version: 2, updatedAt: ago(KEEP_ALL_DAYS) });
      const old = rev({
        version: 1,
        updatedAt: ago(KEEP_ALL_DAYS, 60 * 60 * 1000),
      });
      expect(planPrune([recent, old], NOW).deleteIds).toEqual([]);
    });

    it('treats exactly 365 days old as the daily tier', () => {
      // 365 days before 2026-09-29T12:00Z is 2025-09-29T12:00Z.
      const edge = rev({ version: 2, updatedAt: ago(KEEP_DAILY_DAYS) });
      const sameMonthEarlierDay = rev({
        version: 1,
        updatedAt: at('2025-09-20T00:00:00Z'),
      });
      // One is daily-tier, one is monthly-tier: they must not share a bucket.
      expect(planPrune([edge, sameMonthEarlierDay], NOW).deleteIds).toEqual([]);
    });

    it('treats one millisecond past 365 days as the monthly tier', () => {
      const edge = rev({ version: 2, updatedAt: ago(KEEP_DAILY_DAYS, 1) });
      const sameMonthEarlierDay = rev({
        version: 1,
        updatedAt: at('2025-09-20T00:00:00Z'),
      });
      expect(planPrune([edge, sameMonthEarlierDay], NOW).deleteIds).toEqual([
        sameMonthEarlierDay.id,
      ]);
    });

    it('keeps two daily-tier days of the same month apart', () => {
      const a = rev({ version: 1, updatedAt: ago(KEEP_DAILY_DAYS - 1) });
      const b = rev({ version: 2, updatedAt: ago(KEEP_DAILY_DAYS - 2) });
      expect(planPrune([a, b], NOW).deleteIds).toEqual([]);
    });
  });
});
