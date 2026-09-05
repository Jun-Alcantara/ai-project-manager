import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { ShortLink } from '../entities/short-link.entity';
import { KanbanTask } from '../entities/kanban-task.entity';

/**
 * Unambiguous by construction is not the goal — nobody types these, they are
 * copied. Base62 keeps them short; 8 characters is 2.2e14 codes, so collisions
 * are a formality the unique index handles rather than something to plan for.
 */
const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const CODE_LENGTH = 8;

/** Attempts before giving up on a colliding code. Two would already be odd. */
const MAX_ATTEMPTS = 5;

/** Postgres unique-violation. */
const UNIQUE_VIOLATION = '23505';

@Injectable()
export class ShortLinksService {
  constructor(
    @InjectRepository(ShortLink)
    private readonly linkRepo: Repository<ShortLink>,
    @InjectRepository(KanbanTask)
    private readonly taskRepo: Repository<KanbanTask>,
    private readonly config: ConfigService,
  ) {}

  /**
   * The code for a task, creating one the first time.
   *
   * The caller has already proved it can see the task — this is reached
   * through KanbanController, which guards every route and resolves the board
   * from the project. Nothing here re-checks access, and nothing here accepts
   * a URL.
   */
  async getOrCreateForTask(taskId: string, userId: string): Promise<ShortLink> {
    const existing = await this.linkRepo.findOne({ where: { taskId } });
    if (existing) return existing;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        return await this.linkRepo.save(
          this.linkRepo.create({
            code: generateCode(),
            taskId,
            createdByUserId: userId,
          }),
        );
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;

        // Two ways to land here, and they need opposite answers. If someone
        // else created the link for this task between the read above and this
        // insert, their row is the answer. If it was the code that collided,
        // there is no row to find and the loop tries another.
        const raced = await this.linkRepo.findOne({ where: { taskId } });
        if (raced) return raced;
      }
    }

    throw new Error(
      `Could not allocate a unique short code after ${MAX_ATTEMPTS} attempts`,
    );
  }

  /**
   * The destination for a code, rebuilt from the task's *current* board.
   *
   * Not a stored URL: a task that moves to another board would otherwise leave
   * its shared link pointing somewhere it no longer lives. The trade is a join
   * per resolve, which is what a redirect can afford.
   */
  async resolve(code: string): Promise<{ url: string; taskId: string }> {
    const link = await this.linkRepo.findOne({ where: { code } });
    if (!link) throw new NotFoundException('Link not found');

    const task = await this.taskRepo.findOne({
      where: { id: link.taskId },
      relations: { board: true },
    });
    // The FK cascades, so a missing task means the row is mid-delete rather
    // than orphaned. Either way there is nowhere to send the reader.
    if (!task?.board) throw new NotFoundException('Link not found');

    const base = this.config
      .get<string>('FRONTEND_URL', 'http://localhost:3000')
      .replace(/\/$/, '');
    return {
      url: `${base}/projects/${task.board.projectId}/kanban/${task.boardId}?taskId=${task.id}`,
      // Returned so the /s page can build its own og: tags. A crawler that
      // does not follow redirects never reaches the board page, and would
      // otherwise unfurl the site's generic card instead of the ticket.
      taskId: task.id,
    };
  }
}

/**
 * Rejection sampling, because 62 does not divide 256: a plain `byte % 62`
 * would make the first eight letters of the alphabet ~1.6% likelier than the
 * rest. 248 is the largest multiple of 62 under 256, so anything at or above
 * it is thrown away and the remainder is uniform.
 *
 * The outer loop is what guarantees a full-length code — a fixed buffer could
 * in principle be exhausted by rejections, and returning a short code would
 * silently shrink the keyspace.
 */
function generateCode(): string {
  const limit = 248;
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of randomBytes(CODE_LENGTH)) {
      if (byte >= limit) continue;
      code += ALPHABET[byte % ALPHABET.length];
      if (code.length === CODE_LENGTH) break;
    }
  }
  return code;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof QueryFailedError &&
    (err as QueryFailedError & { code?: string }).code === UNIQUE_VIOLATION
  );
}
