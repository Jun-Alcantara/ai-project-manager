import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Open questions as resolvable comment threads.
 *
 * A drafted spec used to carry its open questions as a `## Open Questions`
 * section in the description, where they could be discussed nowhere and ticked
 * off by editing prose. They are now their own comments — `kind` gains
 * `open_question` — so each one gets a thread to be argued in, and resolving
 * one writes the agreed answer back into the card.
 *
 * `kind` is a plain varchar with no check constraint, so the new value needs no
 * DDL of its own; the three columns here are the resolution state.
 *
 * Idempotent, like the migrations around it, and for the same reason:
 * development runs with `DB_SYNCHRONIZE=true` while production runs migrations
 * with synchronize off, so a developer's database already has the columns from
 * the entity by the time this reaches it.
 */
export class OpenQuestionComments1796000000000 implements MigrationInterface {
  name = 'OpenQuestionComments1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        ADD COLUMN IF NOT EXISTS "resolvedAt" timestamp with time zone,
        ADD COLUMN IF NOT EXISTS "resolvedByUserId" character varying,
        ADD COLUMN IF NOT EXISTS "resolution" text
    `);

    // The card header counts what is still outstanding on every load, and that
    // count only ever looks at unresolved questions.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_comments_open_questions"
        ON "kanban_task_comments" ("taskId")
        WHERE "kind" = 'open_question' AND "resolvedAt" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_task_comments_open_questions"`,
    );
    // Questions raised as comments stay comments; only their resolution state
    // goes. Rewriting them back into a description section is not something a
    // down migration can do honestly.
    await queryRunner.query(`
      ALTER TABLE "kanban_task_comments"
        DROP COLUMN IF EXISTS "resolution",
        DROP COLUMN IF EXISTS "resolvedByUserId",
        DROP COLUMN IF EXISTS "resolvedAt"
    `);
  }
}
