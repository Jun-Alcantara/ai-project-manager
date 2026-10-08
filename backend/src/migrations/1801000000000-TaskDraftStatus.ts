import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Where an AI draft of a card has got to, so "Generate" can file the card up
 * front and let the agent write it afterwards.
 *
 * Both columns are nullable and nothing is backfilled: every card that already
 * exists was finished before it was filed, which is exactly what a null
 * `draftStatus` means.
 *
 * Idempotent, like the migrations around it: development runs with
 * `DB_SYNCHRONIZE=true`, so a developer's database has already grown both
 * columns from the entity by the time this reaches it.
 */
export class TaskDraftStatus1801000000000 implements MigrationInterface {
  name = 'TaskDraftStatus1801000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        ADD COLUMN IF NOT EXISTS "draftStatus" character varying
    `);
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        ADD COLUMN IF NOT EXISTS "draftError" text
    `);

    // A run only ever lives in one app process, so a row still marked
    // `drafting` when this migration lands belongs to a process that is gone.
    // The service clears these on boot too; doing it here as well means a
    // deploy never shows a card stuck mid-thought.
    await queryRunner.query(`
      UPDATE "kanban_tasks" SET "draftStatus" = NULL
       WHERE "draftStatus" = 'drafting'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP COLUMN IF EXISTS "draftError"`,
    );
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP COLUMN IF EXISTS "draftStatus"`,
    );
  }
}
