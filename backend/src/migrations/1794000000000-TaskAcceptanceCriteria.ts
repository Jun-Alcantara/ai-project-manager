import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The ticket's third body: the checklist a reviewer signs off against.
 *
 * Nullable and without a default, like the two bodies before it — an empty
 * acceptance criteria field and one nobody has written yet are the same thing,
 * and a default would have every existing ticket claim criteria it does not
 * have.
 *
 * Idempotent for the same reason as the migrations before it: development runs
 * `DB_SYNCHRONIZE=true`, so the columns may already exist from the entity.
 */
export class TaskAcceptanceCriteria1794000000000 implements MigrationInterface {
  name = 'TaskAcceptanceCriteria1794000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" ADD COLUMN IF NOT EXISTS "acceptanceCriteria" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" ADD COLUMN IF NOT EXISTS "acceptanceCriteriaJson" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP COLUMN IF EXISTS "acceptanceCriteriaJson"`,
    );
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP COLUMN IF EXISTS "acceptanceCriteria"`,
    );
  }
}
