import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { InlineImagesService } from './inline-images.service';
import { BlockNoteMarkdownService } from './blocknote-markdown.service';
import { buildTree, type BlockRow } from './block-tree';
import {
  KEEP_ALL_MS,
  planPrune,
  PrunableRevision,
  PrunePlan,
} from './history-prune';

/**
 * Key for the session-level advisory lock that makes the cleanup single-run
 * across every backend instance sharing the database. Arbitrary, but fixed:
 * all instances must agree on it, and nothing else in the app may reuse it.
 */
const CLEANUP_LOCK_KEY = '7340917263510482001';

/** Long enough after boot that the cleanup does not compete with startup work. */
const FIRST_RUN_DELAY_MS = 30_000;
const RUN_EVERY_MS = 24 * 60 * 60 * 1000;

/** Ids per DELETE, well below Postgres' 65,535 bind-parameter limit. */
const DELETE_CHUNK = 1000;

export interface HistoryCleanupResult {
  documents: number;
  deleted: number;
  updated: number;
  imagesMoved: number;
}

/**
 * Thins old document history (see history-prune.ts for the rules) and sweeps
 * inline images, once a day. History grows with every editing session and is
 * never read at full resolution after a month, so without this the revisions
 * table would outgrow the documents it describes.
 */
@Injectable()
export class DocumentHistoryCleanupService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DocumentHistoryCleanupService.name);

  private firstRun: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly inlineImages: InlineImagesService,
    private readonly markdown: BlockNoteMarkdownService,
  ) {}

  /**
   * Schedules the cleanup rather than running it inline: boot must not wait
   * on a pass over the whole revisions table. Both timers are unref'd so they
   * never keep a process alive that would otherwise exit, and tests skip
   * scheduling altogether so a run cannot land mid-suite.
   */
  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.firstRun = setTimeout(() => void this.runSafely(), FIRST_RUN_DELAY_MS);
    this.firstRun.unref();
    this.interval = setInterval(() => void this.runSafely(), RUN_EVERY_MS);
    this.interval.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.interval) clearInterval(this.interval);
    this.firstRun = null;
    this.interval = null;
  }

  /**
   * One cleanup pass. Returns zeros without doing anything when another
   * instance holds the lock — that instance is doing the same work.
   *
   * The lock is session-level, so it lives on one dedicated connection that
   * both takes and releases it; taking it through the pool could unlock on a
   * different connection and leave the real lock held until that one closes.
   */
  async run(): Promise<HistoryCleanupResult> {
    const result: HistoryCleanupResult = {
      documents: 0,
      deleted: 0,
      updated: 0,
      imagesMoved: 0,
    };
    const runner = this.dataSource.createQueryRunner();
    let locked = false;
    try {
      await runner.connect();
      const rows = (await runner.query(
        `SELECT pg_try_advisory_lock($1::bigint) AS locked`,
        [CLEANUP_LOCK_KEY],
      )) as { locked: boolean }[];
      locked = rows[0]?.locked === true;
      if (!locked) return result;

      try {
        result.imagesMoved = await this.inlineImages.sweep();
      } catch (err) {
        // The image sweep and the history prune are independent; one failing
        // is no reason to skip the other.
        this.logger.warn(`Inline image sweep failed: ${describe(err)}`);
      }
      try {
        await this.rebuildStaleMarkdown(runner);
      } catch (err) {
        this.logger.warn(`Markdown rebuild failed: ${describe(err)}`);
      }

      const now = new Date();
      const docs = (await runner.query(
        `SELECT DISTINCT "documentId" FROM "document_block_revisions" WHERE "updatedAt" < $1`,
        [new Date(now.getTime() - KEEP_ALL_MS)],
      )) as { documentId: string }[];

      for (const { documentId } of docs) {
        const { deleted, updated } = await this.pruneDocument(
          runner,
          documentId,
          now,
        );
        result.documents += 1;
        result.deleted += deleted;
        result.updated += updated;
      }
      return result;
    } finally {
      if (locked) {
        try {
          await runner.query(`SELECT pg_advisory_unlock($1::bigint)`, [
            CLEANUP_LOCK_KEY,
          ]);
        } catch (err) {
          // Releasing the connection below ends the session, which drops the
          // lock anyway; this only means it was held a moment longer.
          this.logger.warn(
            `Releasing the history cleanup lock failed: ${describe(err)}`,
          );
        }
      }
      await runner.release();
    }
  }

  /** The timer entry point: a cleanup failure is logged, never thrown into the event loop. */
  /**
   * Rebuilds the markdown copy of any document that still embeds a data URL
   * although none of its blocks does. The sweep swaps URLs in the markdown
   * too, but a document swept before that existed, or whose markdown spelled
   * the URL differently, would otherwise keep the whole blob in the copy the
   * AI reads, with nothing left to trigger a fix.
   */
  private async rebuildStaleMarkdown(runner: QueryRunner): Promise<void> {
    const stale = (await runner.query(
      `SELECT d."id" FROM "documents" d
        WHERE d."version" > 0
          AND strpos(d."content", '](data:') > 0
          AND NOT EXISTS (
            SELECT 1 FROM "document_blocks" b
             WHERE b."documentId" = d."id" AND b.props->>'url' LIKE 'data:%'
          )`,
    )) as { id: string }[];
    for (const { id } of stale) {
      const rows = (await runner.query(
        `SELECT "id", "parentId", "position", "type", "props", "content", "version"
           FROM "document_blocks" WHERE "documentId" = $1`,
        [id],
      )) as BlockRow[];
      const markdown = await this.markdown.toMarkdown(buildTree(rows));
      await runner.query(
        `UPDATE "documents" SET "content" = $2 WHERE "id" = $1`,
        [id, markdown],
      );
    }
  }

  private async runSafely(): Promise<void> {
    try {
      const r = await this.run();
      if (r.deleted || r.updated || r.imagesMoved) {
        this.logger.log(
          `History cleanup: ${r.deleted} revisions removed and ${r.updated} rewritten across ${r.documents} documents; ${r.imagesMoved} inline images moved`,
        );
      }
    } catch (err) {
      this.logger.warn(`History cleanup failed: ${describe(err)}`);
    }
  }

  /**
   * Prunes one document in its own transaction, so a document is either
   * fully thinned or untouched — never left with a survivor whose content was
   * deleted before it was copied over. Per-document transactions also keep
   * each one short, instead of one long transaction across the whole table.
   */
  private async pruneDocument(
    runner: QueryRunner,
    documentId: string,
    now: Date,
  ): Promise<{ deleted: number; updated: number }> {
    // Same instant planPrune measures from, so nothing loaded here counts as recent.
    const cutoff = new Date(now.getTime() - KEEP_ALL_MS);
    const rows = (await runner.query(
      `SELECT "id", "blockId", "version", "kind", "hasContent", "type", "props", "content", "updatedAt"
         FROM "document_block_revisions"
        WHERE "documentId" = $1 AND "updatedAt" < $2`,
      [documentId, cutoff],
    )) as PrunableRevision[];
    const plan: PrunePlan = planPrune(rows, now);
    if (plan.deleteIds.length === 0 && plan.updates.length === 0) {
      return { deleted: 0, updated: 0 };
    }

    await runner.startTransaction();
    try {
      for (const u of plan.updates) {
        await runner.query(
          `UPDATE "document_block_revisions"
              SET "kind" = $2, "hasContent" = true, "type" = $3,
                  "props" = $4::jsonb, "content" = $5::jsonb
            WHERE "id" = $1`,
          [u.id, u.kind, u.type, toJsonb(u.props), toJsonb(u.content)],
        );
      }
      for (let i = 0; i < plan.deleteIds.length; i += DELETE_CHUNK) {
        await runner.query(
          `DELETE FROM "document_block_revisions" WHERE "id" = ANY($1::uuid[])`,
          [plan.deleteIds.slice(i, i + DELETE_CHUNK)],
        );
      }
      await runner.commitTransaction();
    } catch (err) {
      await runner.rollbackTransaction();
      throw err;
    }
    return { deleted: plan.deleteIds.length, updated: plan.updates.length };
  }
}

/**
 * Serialises a jsonb parameter by hand. node-postgres would turn a JS array
 * into a Postgres array literal rather than JSON, and BlockNote content is
 * usually an array.
 */
function toJsonb(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
