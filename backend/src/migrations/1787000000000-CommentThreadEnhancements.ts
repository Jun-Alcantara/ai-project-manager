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
 */
export class CommentThreadEnhancements1787000000000 implements MigrationInterface {
  name = 'CommentThreadEnhancements1787000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        ADD COLUMN "contentJson" jsonb,
        ADD COLUMN "kind" character varying NOT NULL DEFAULT 'message',
        ADD COLUMN "editedAt" TIMESTAMP WITH TIME ZONE
    `);

    // The board asks for a count per task on every load.
    await queryRunner.query(`
      CREATE INDEX "IDX_kanban_task_comments_taskId"
        ON "kanban_task_comments" ("taskId")
    `);

    await queryRunner.query(`
      CREATE TABLE "notifications" (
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

    await queryRunner.query(`
      ALTER TABLE "notifications"
        ADD CONSTRAINT "FK_notifications_user"
        FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
    `);
    await queryRunner.query(`
      ALTER TABLE "notifications"
        ADD CONSTRAINT "FK_notifications_project"
        FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_notifications_userId" ON "notifications" ("userId")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_notifications_readAt" ON "notifications" ("readAt")
    `);
    // What the unread badge counts, and what the list orders by.
    await queryRunner.query(`
      CREATE INDEX "IDX_notifications_user_created"
        ON "notifications" ("userId", "createdAt" DESC)
    `);
    // Delete detaches every notice pointing at the comment.
    await queryRunner.query(`
      CREATE INDEX "IDX_notifications_commentId" ON "notifications" ("commentId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(`DROP INDEX "IDX_kanban_task_comments_taskId"`);
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        DROP COLUMN "editedAt",
        DROP COLUMN "kind",
        DROP COLUMN "contentJson"
    `);
  }
}
