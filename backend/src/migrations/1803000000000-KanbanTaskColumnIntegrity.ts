import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Makes a task whose board and column disagree impossible at the database
 * level.
 *
 * `InitSchema` created `FK_d5378a1902c46aedf8513319cb0` (`boardId` →
 * `kanban_boards`) and `FK_b1356866b145f6d22183020bdb8` (`columnId` →
 * `kanban_columns`) as two independent constraints, with no composite key and
 * no CHECK between them (1786758316220-InitSchema.ts:57-58). Nothing stopped a
 * row pointing at one board and a column belonging to another, and such a card
 * renders on neither board: `getBoard` filters by `boardId` and then matches
 * tasks to columns in JavaScript, so it falls out of both halves — and it is
 * cascade-deleted when the other board's column goes.
 *
 * No code path could create one until now. Transferring a card between boards
 * is the first, and it rewrites both fields inside one transaction; this is the
 * guard that does not depend on a human getting that transaction right.
 *
 * A composite foreign key needs something to point at, so `kanban_columns`
 * gains `UNIQUE ("boardId", "id")` first. It is redundant with the primary key
 * by itself — `id` is already unique — and exists only to be the target.
 *
 * The pre-flight is deliberately loud. A half-applied constraint is worse than
 * a failed migration, and a row that violates this is a card someone has lost
 * rather than a row to quietly repoint: only a person can say which of the two
 * boards it was meant to be on.
 */
export class KanbanTaskColumnIntegrity1803000000000 implements MigrationInterface {
  name = 'KanbanTaskColumnIntegrity1803000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const offending = (await queryRunner.query(`
      SELECT "task"."id" AS "id", "task"."reference" AS "reference"
        FROM "kanban_tasks" "task"
        JOIN "kanban_columns" "column" ON "column"."id" = "task"."columnId"
       WHERE "column"."boardId" <> "task"."boardId"
       ORDER BY "task"."id"
    `)) as { id: string; reference: string | null }[];

    if (offending.length > 0) {
      const named = offending
        .map((row) => (row.reference ? `${row.reference} (${row.id})` : row.id))
        .join(', ');
      throw new Error(
        `Cannot add the kanban task/column integrity constraint: ${offending.length} task(s) point at a column on a different board — ${named}. ` +
          'Each one is already invisible on both boards. Decide which board each belongs on and repoint its boardId or columnId, then run this migration again.',
      );
    }

    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_kanban_columns_board_id',
      `ALTER TABLE "kanban_columns"
         ADD CONSTRAINT "UQ_kanban_columns_board_id" UNIQUE ("boardId", "id")`,
    );
    // Cascades for the same reason the plain columnId key does: deleting a
    // column takes its cards with it, and that has always been the behaviour.
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_tasks_board_column',
      `ALTER TABLE "kanban_tasks"
         ADD CONSTRAINT "FK_kanban_tasks_board_column"
         FOREIGN KEY ("boardId", "columnId")
         REFERENCES "kanban_columns"("boardId", "id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "kanban_tasks" DROP CONSTRAINT IF EXISTS "FK_kanban_tasks_board_column"`,
    );
    await queryRunner.query(
      `ALTER TABLE "kanban_columns" DROP CONSTRAINT IF EXISTS "UQ_kanban_columns_board_id"`,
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
