import type { BlockRevisionKind } from '../entities/document-block-revision.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Revisions younger than this are all kept: recent history is worth every step. */
export const KEEP_ALL_DAYS = 30;

/**
 * Up to this age, one revision per block per UTC day survives; beyond it, one
 * per block per UTC month. Nobody needs last year's autosaves one by one.
 */
export const KEEP_DAILY_DAYS = 365;

export const KEEP_ALL_MS = KEEP_ALL_DAYS * DAY_MS;
export const KEEP_DAILY_MS = KEEP_DAILY_DAYS * DAY_MS;

/** The columns of a `document_block_revisions` row that pruning needs. */
export interface PrunableRevision {
  id: string;
  blockId: string;
  version: number;
  kind: BlockRevisionKind;
  hasContent: boolean;
  type: string | null;
  props: Record<string, unknown> | null;
  content: unknown;
  updatedAt: Date;
}

export interface PrunePlan {
  deleteIds: string[];
  updates: {
    id: string;
    kind: BlockRevisionKind;
    hasContent: true;
    type: string | null;
    props: Record<string, unknown> | null;
    content: unknown;
  }[];
}

/**
 * Which bucket a revision falls into, or null when it is recent enough to be
 * kept outright. The tier is part of the key so a calendar month straddling
 * the 365-day line never merges its daily-tier days into one month.
 */
function bucketKey(rev: PrunableRevision, now: Date): string | null {
  const age = now.getTime() - rev.updatedAt.getTime();
  if (age <= KEEP_ALL_MS) return null;
  const iso = rev.updatedAt.toISOString();
  const period =
    age <= KEEP_DAILY_MS ? `d:${iso.slice(0, 10)}` : `m:${iso.slice(0, 7)}`;
  // JSON keeps a blockId containing the separator from colliding with another.
  return JSON.stringify([rev.blockId, period]);
}

/**
 * Thins one document's old history down to one revision per block per bucket.
 *
 * The survivor of a bucket is its highest version, because that is the state
 * the block was left in at the end of the bucket — what a reader browsing at
 * that granularity would expect to see. Dropping the rest is safe for
 * placement (the survivor carries its own), but not for content: a `moved`
 * survivor points back to an earlier revision for its content, and that
 * revision may be one we are about to delete. So the survivor inherits the
 * newest content in its bucket and becomes a full-state revision itself.
 *
 * Input is expected to be the revisions older than KEEP_ALL_DAYS; anything
 * newer is left alone regardless.
 */
export function planPrune(revisions: PrunableRevision[], now: Date): PrunePlan {
  const buckets = new Map<string, PrunableRevision[]>();
  for (const rev of revisions) {
    const key = bucketKey(rev, now);
    if (key === null) continue;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(rev);
    else buckets.set(key, [rev]);
  }

  const plan: PrunePlan = { deleteIds: [], updates: [] };

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    bucket.sort((a, b) => b.version - a.version);
    const [kept, ...dropped] = bucket;
    for (const rev of dropped) plan.deleteIds.push(rev.id);

    // A deleted survivor needs no content: nothing reads content past a delete.
    if (kept.hasContent || kept.kind === 'deleted') continue;

    // `dropped` is sorted newest first, so the first match is the newest.
    const source = dropped.find((rev) => rev.hasContent);
    if (!source) continue;

    const bornHere =
      kept.kind === 'created' || dropped.some((rev) => rev.kind === 'created');
    plan.updates.push({
      id: kept.id,
      kind: bornHere ? 'created' : 'edited',
      hasContent: true,
      type: source.type,
      props: source.props,
      content: source.content,
    });
  }

  return plan;
}
