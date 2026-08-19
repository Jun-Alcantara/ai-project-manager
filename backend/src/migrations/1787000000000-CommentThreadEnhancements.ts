import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TD-011. Two things:
 *
 * - Comments grow a block document alongside their markdown (the same
 *   dual-storage a task description already has), a `kind` so a failed AI run
 *   can leave a note that is not mistaken for an answer, and an `editedAt` so
 *   the thread can say a comment was changed.
 * - A `notifications` table: the in-app inbox behind `@`-mentioning a
 *   teammate. Deliberately denormalized, so a notice keeps reading correctly
 *   after the comment it points at is gone.
 *
 * Written to be idempotent, which is not decoration. Development runs with
 * `DB_SYNCHRONIZE=true` while production runs migrations with synchronize off,
 * so a developer's database already has this shape from the entities by the
 * time the migration reaches it. Every statement here therefore has to be safe
 * against a database that is already partly or wholly there, and still create
 * what is missing — the two named indexes below are not derived from the
 * entities' columns, so a synchronized database will not have them.
 */
export class CommentThreadEnhancements1787000000000 implements MigrationInterface {
  name = 'CommentThreadEnhancements1787000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        ADD COLUMN IF NOT EXISTS "contentJson" jsonb,
        ADD COLUMN IF NOT EXISTS "kind" character varying NOT NULL DEFAULT 'message',
        ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP WITH TIME ZONE
    `);

    // The board asks for a count per task on every load.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_comments_taskId"
        ON "kanban_task_comments" ("taskId")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL,
        "type" character varying NOT NULL,
        "projectId" uuid NOT NULL,
        "boardId" character varying NOT NULL,
        "taskId" character varying NOT NULL,
        "commentId" character varying,
        "actorName" character varying NOT NULL,
        "taskReference" character varying,
        "taskTitle" character varying NOT NULL,
        "excerpt" text NOT NULL,
        "readAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_notifications" PRIMARY KEY ("id")
      )
    `);

    // Foreign keys have no IF NOT EXISTS, so they are added only when absent.
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_notifications_user',
      `ALTER TABLE "notifications"
         ADD CONSTRAINT "FK_notifications_user"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_notifications_project',
      `ALTER TABLE "notifications"
         ADD CONSTRAINT "FK_notifications_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_notifications_userId"
        ON "notifications" ("userId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_notifications_readAt"
        ON "notifications" ("readAt")
    `);
    // What the unread badge counts, and what the list orders by.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_notifications_user_created"
        ON "notifications" ("userId", "createdAt")
    `);
    // Delete detaches every notice pointing at the comment.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_notifications_commentId"
        ON "notifications" ("commentId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "notifications"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_task_comments_taskId"`,
    );
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        DROP COLUMN IF EXISTS "editedAt",
        DROP COLUMN IF EXISTS "kind",
        DROP COLUMN IF EXISTS "contentJson"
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
