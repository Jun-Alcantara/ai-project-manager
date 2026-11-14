import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every chat session belongs to one board: the AI reads that board's cloned
 * repositories, never the project folder.
 *
 * `boardId` is nullable with ON DELETE SET NULL rather than CASCADE.
 * Deleting a board should not silently destroy every conversation (and its
 * messages and tool-call logs) that happened to be held on it; the session
 * stays readable, and the chat stream refuses it with "Pick a board for this
 * chat." because a session's board is fixed once chosen. New sessions must
 * name a board (the DTO requires it), so NULL only ever means "its board was
 * deleted" or a row this backfill could not place.
 *
 * Backfill: each session without a board gets its project's first board.
 * Boards have no `position` column, so "first" is the oldest by `createdAt`
 * (ties broken by id) — the order `KanbanService.listBoards` returns them
 * in. A project with no boards leaves its sessions NULL.
 *
 * Idempotent like the migrations around it: the column, index and
 * constraint are each added only when missing, and the backfill only fills
 * NULLs.
 */
export class ChatSessionBoard1805000000000 implements MigrationInterface {
  name = 'ChatSessionBoard1805000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "boardId" uuid
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_chat_sessions_boardId"
        ON "chat_sessions" ("boardId")
    `);
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_chat_sessions_board',
      `ALTER TABLE "chat_sessions"
         ADD CONSTRAINT "FK_chat_sessions_board"
         FOREIGN KEY ("boardId") REFERENCES "kanban_boards"("id") ON DELETE SET NULL`,
    );

    await queryRunner.query(`
      UPDATE "chat_sessions" "session"
         SET "boardId" = (
           SELECT "board"."id"
             FROM "kanban_boards" "board"
            WHERE "board"."projectId" = "session"."projectId"
            ORDER BY "board"."createdAt" ASC, "board"."id" ASC
            LIMIT 1
         )
       WHERE "session"."boardId" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "chat_sessions" DROP CONSTRAINT IF EXISTS "FK_chat_sessions_board"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_chat_sessions_boardId"`);
    await queryRunner.query(
      `ALTER TABLE "chat_sessions" DROP COLUMN IF EXISTS "boardId"`,
    );
  }

  private async addConstraintIfMissing(
    queryRunner: QueryRunner,
    name: string,
    sql: string,
  ): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [name],
    )) as unknown[];
    if (existing.length === 0) {
      await queryRunner.query(sql);
    }
  }
}
