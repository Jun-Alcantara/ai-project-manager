import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Replies on task comments.
 *
 * The shape is an adjacency list — `parentCommentId` pointing at another row in
 * the same table — which is a tree of any depth. Two denormalized columns ride
 * along with it:
 *
 * - `rootCommentId`, the comment that opened the thread, so a whole
 *   conversation is one indexed read rather than a query per level.
 * - `depth`, so the one-level-only rule the service enforces today is a column
 *   read, and so a client can indent without rebuilding the tree first.
 *
 * Nothing here caps the depth. That lives in `KanbanService.createComment`, so
 * allowing deeper threads later is a code change with no migration behind it.
 *
 * Idempotent, like the migration that added `contentJson`, and for the same
 * reason: development runs with `DB_SYNCHRONIZE=true` while production runs
 * migrations with synchronize off, so a developer's database already has the
 * columns from the entity by the time this reaches it.
 */
export class CommentReplies1795000000000 implements MigrationInterface {
  name = 'CommentReplies1795000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        ADD COLUMN IF NOT EXISTS "parentCommentId" uuid,
        ADD COLUMN IF NOT EXISTS "rootCommentId" uuid,
        ADD COLUMN IF NOT EXISTS "depth" integer NOT NULL DEFAULT 0
    `);

    // Every comment that already exists opened its own thread.
    await queryRunner.query(`
      UPDATE "kanban_task_comments"
        SET "rootCommentId" = "id"
        WHERE "rootCommentId" IS NULL
    `);

    // Deleting a comment takes its replies with it. Without this a reply would
    // outlive its parent and render as a top-level comment answering nothing.
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_kanban_task_comments_parent',
      `ALTER TABLE "kanban_task_comments"
         ADD CONSTRAINT "FK_kanban_task_comments_parent"
         FOREIGN KEY ("parentCommentId")
         REFERENCES "kanban_task_comments"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_comments_parentCommentId"
        ON "kanban_task_comments" ("parentCommentId")
    `);
    // How a thread is pulled once nesting goes deeper than one level.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_comments_rootCommentId"
        ON "kanban_task_comments" ("rootCommentId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_task_comments_rootCommentId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_task_comments_parentCommentId"`,
    );
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        DROP CONSTRAINT IF EXISTS "FK_kanban_task_comments_parent"
    `);
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        DROP COLUMN IF EXISTS "depth",
        DROP COLUMN IF EXISTS "rootCommentId",
        DROP COLUMN IF EXISTS "parentCommentId"
    `);
  }

  private async addForeignKeyIfMissing(
    queryRunner: QueryRunner,
    name: string,
    statement: string,
  ): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [name],
    )) as unknown;
    if (Array.isArray(existing) && existing.length === 0) {
      await queryRunner.query(statement);
    }
  }
}
