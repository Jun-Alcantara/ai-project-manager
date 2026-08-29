import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Epics: a project-level container for work that spans more tickets than one
 * card can hold. An epic is not a card — it never sits in a column — so it gets
 * its own table rather than a flag on `kanban_tasks`, and it hangs off the
 * project rather than a board because the work it gathers crosses boards.
 *
 * Existing tasks need no backfill. `epicId` starts null and null *is* the right
 * answer for every task that exists today, which is what separates this from
 * the reference backfill in `KanbanService.backfillReferences` — there, null
 * was the wrong value and a task with no reference was unfindable.
 *
 * Idempotent, for the reason spelled out in the TD-011 migration beside this
 * one: development runs with `DB_SYNCHRONIZE=true` while production runs
 * migrations with synchronize off, so by the time this reaches a developer's
 * database the entities have already created most of its shape. Every statement
 * has to be safe against a database that is already partly there and still
 * create what is missing. `color` carries a default because `ADD COLUMN IF NOT
 * EXISTS` of a NOT NULL column without one fails on a table that has rows.
 */
export class KanbanEpics1788000000000 implements MigrationInterface {
  name = 'KanbanEpics1788000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "kanban_epics" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" uuid NOT NULL,
        "name" character varying NOT NULL,
        "color" character varying NOT NULL DEFAULT 'slate',
        "description" text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_kanban_epics" PRIMARY KEY ("id")
      )
    `);

    // Foreign keys have no IF NOT EXISTS, so they are added only when absent.
    await this.addForeignKeyIfColumnHasNone(
      queryRunner,
      'kanban_epics',
      'projectId',
      `ALTER TABLE "kanban_epics"
         ADD CONSTRAINT "FK_kanban_epics_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE`,
    );

    // Every read of this table is "the epics of this project".
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_epics_projectId"
        ON "kanban_epics" ("projectId")
    `);

    await queryRunner.query(`
      ALTER TABLE "kanban_tasks"
        ADD COLUMN IF NOT EXISTS "epicId" uuid
    `);

    await this.addForeignKeyIfColumnHasNone(
      queryRunner,
      'kanban_tasks',
      'epicId',
      `ALTER TABLE "kanban_tasks"
         ADD CONSTRAINT "FK_kanban_tasks_epic"
         FOREIGN KEY ("epicId") REFERENCES "kanban_epics"("id") ON DELETE SET NULL`,
    );

    // Deleting an epic clears the column on every task pointing at it, and
    // Postgres scans the whole child table for that unless it is indexed. The
    // epic list's count per epic reads it too.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tasks_epicId"
        ON "kanban_tasks" ("epicId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP CONSTRAINT IF EXISTS "FK_kanban_tasks_epic"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_kanban_tasks_epicId"`);
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP COLUMN IF EXISTS "epicId"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "kanban_epics"`);
  }

  /**
   * Adds a foreign key only when the column carries none, matching on the
   * column rather than on the constraint name.
   *
   * The name would be the obvious thing to check — and the migration beside
   * this one does — but synchronize names the constraints it creates after a
   * hash of their shape, never after ours. On a developer's database, which
   * synchronize has already built from the entities, a name check finds nothing
   * and adds a second, identical foreign key over the top of the first. Two
   * constraints then police the same column: every write checks the parent
   * twice, and a delete fires the same SET NULL twice.
   *
   * The consequence of matching on the column instead is that a synchronized
   * database keeps its hash-named constraint while a migrated one gets ours.
   * That is already true of every foreign key in this schema — InitSchema's are
   * all hash-named — and `down()` drops the column and the table, which takes
   * whichever constraint is there with it.
   */
  private async addForeignKeyIfColumnHasNone(
    queryRunner: QueryRunner,
    table: string,
    column: string,
    statement: string,
  ): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1
         FROM pg_constraint c
         JOIN pg_attribute a
           ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f'
          AND c.conrelid = $1::regclass
          AND a.attname = $2`,
      [table, column],
    )) as unknown;
    if (Array.isArray(existing) && existing.length === 0) {
      await queryRunner.query(statement);
    }
  }
}
