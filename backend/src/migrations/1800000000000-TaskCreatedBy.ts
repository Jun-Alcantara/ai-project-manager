import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who filed each ticket.
 *
 * Both columns are nullable and nothing is backfilled: every task that already
 * exists was filed by somebody this database never recorded, and guessing —
 * the project owner, the first assignee — would put a name on a card that
 * nobody can correct. Null reads as "unknown", which is the truth.
 *
 * `createdByUserId` releases rather than cascades: a card outlives the account
 * that filed it, and losing the person should not lose the ticket.
 *
 * Idempotent, like the migrations around it: development runs with
 * `DB_SYNCHRONIZE=true`, so a developer's database has already grown both
 * columns from the entity by the time this reaches it.
 */
export class TaskCreatedBy1800000000000 implements MigrationInterface {
  name = 'TaskCreatedBy1800000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        ADD COLUMN IF NOT EXISTS "createdByUserId" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        ADD COLUMN IF NOT EXISTS "createdByAgentName" character varying
    `);

    const existing = (await queryRunner.query(`
      SELECT 1 FROM pg_constraint WHERE conname = 'FK_kanban_tasks_created_by'
    `)) as unknown[];
    if (existing.length === 0) {
      await queryRunner.query(`
        ALTER TABLE "kanban_tasks"
          ADD CONSTRAINT "FK_kanban_tasks_created_by"
          FOREIGN KEY ("createdByUserId") REFERENCES "users"("id")
          ON DELETE SET NULL
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        DROP CONSTRAINT IF EXISTS "FK_kanban_tasks_created_by"
    `);
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        DROP COLUMN IF EXISTS "createdByAgentName"
    `);
    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        DROP COLUMN IF EXISTS "createdByUserId"
    `);
  }
}
