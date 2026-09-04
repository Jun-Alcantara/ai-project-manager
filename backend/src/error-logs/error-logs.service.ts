import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErrorLog } from '../entities/error-log.entity';

/** What AllExceptionsFilter hands over for a failed request. */
export interface ErrorLogEntry {
  status: number;
  method: string;
  path: string;
  name: string;
  message: string;
  stack: string | null;
  userId: string | null;
  userEmail: string | null;
}

export interface ListErrorLogsQuery {
  limit?: number;
  offset?: number;
  status?: number;
  search?: string;
}

/**
 * Retention: the newest 5,000 rows, whatever that works out to in days. A
 * time-based window would still let one bad afternoon write an unbounded table.
 */
const MAX_ROWS = 5000;

/**
 * Inserts between retention trims. Trimming on every insert would run a 5,000
 * row offset scan per failed request, which is real work to do on the unhappy
 * path; 100 rows of overshoot on a 5,000 row table does not matter.
 */
const TRIM_EVERY = 100;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** A list row. No stack — those are kilobytes each, and the list shows 50. */
export type ErrorLogSummary = Omit<ErrorLog, 'stack'>;

@Injectable()
export class ErrorLogsService implements OnModuleInit {
  private readonly logger = new Logger(ErrorLogsService.name);

  /** Inserts since the last trim. Per-process, which is all the trim needs. */
  private insertsSinceTrim = 0;

  constructor(
    @InjectRepository(ErrorLog)
    private readonly repo: Repository<ErrorLog>,
  ) {}

  /**
   * Trim once on boot, so a table left oversized by a previous process (killed
   * mid-run, or a MAX_ROWS that used to be larger) comes back into bounds
   * without waiting for the next 100 failures.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.trim();
    } catch (err) {
      // Never fatal. A trim failure is not a reason to refuse to boot.
      this.logger.warn(`Retention trim on boot failed: ${describe(err)}`);
    }
  }

  /**
   * Files one failed request. Returns immediately and on purpose: this is
   * called from inside the exception filter, where the response still has to
   * go out, and the single most likely cause of a 500 is the database itself.
   * An awaited insert there would throw inside the filter and swallow the
   * original error — so nothing about this call can fail loudly.
   */
  record(entry: ErrorLogEntry): void {
    void this.persist(entry);
  }

  private async persist(entry: ErrorLogEntry): Promise<void> {
    try {
      await this.repo.insert(entry);

      if (++this.insertsSinceTrim >= TRIM_EVERY) {
        this.insertsSinceTrim = 0;
        await this.trim();
      }
    } catch (err) {
      // Console only. Trying to record a failure to record a failure is how
      // you get a loop.
      this.logger.warn(`Could not persist error log: ${describe(err)}`);
    }
  }

  /** Deletes everything past the newest MAX_ROWS. */
  private async trim(): Promise<void> {
    await this.repo.query(
      `DELETE FROM "error_logs" WHERE "id" IN (
         SELECT "id" FROM "error_logs" ORDER BY "createdAt" DESC OFFSET $1
       )`,
      [MAX_ROWS],
    );
  }

  /** Newest first, with the total so the UI can say how many matched. */
  async list(
    query: ListErrorLogsQuery,
  ): Promise<{ rows: ErrorLogSummary[]; total: number }> {
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_LIMIT, 1),
      MAX_LIMIT,
    );
    const offset = Math.max(query.offset ?? 0, 0);

    const qb = this.repo
      .createQueryBuilder('log')
      .select([
        'log.id',
        'log.status',
        'log.method',
        'log.path',
        'log.name',
        'log.message',
        'log.userId',
        'log.userEmail',
        'log.createdAt',
      ])
      .orderBy('log.createdAt', 'DESC')
      .take(limit)
      .skip(offset);

    if (query.status) {
      qb.andWhere('log.status = :status', { status: query.status });
    }

    if (query.search?.trim()) {
      // ILIKE rather than full-text: the useful searches here are a path
      // fragment or an exception name, both substrings rather than words.
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(log.path ILIKE :term OR log.message ILIKE :term OR log.name ILIKE :term)',
        { term },
      );
    }

    const [rows, total] = await qb.getManyAndCount();
    return { rows, total };
  }

  /** The full row, stack included — what a row expands to in the UI. */
  async get(id: string): Promise<ErrorLog> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Error log not found');
    return row;
  }

  async clear(): Promise<void> {
    await this.repo.clear();
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
