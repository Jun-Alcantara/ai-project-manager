import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Indexes for reading a whole project's kanban at once.
 *
 * The project kanban home loads every board, column, tag and task in one
 * request — `boardRepo.find({ projectId })`, then `columnRepo` / `tagRepo` /
 * `taskRepo.find({ boardId: In(ids) })`. Every one of those is a sequential
 * scan today: `kanban_tasks` carries exactly one index, on `reference`
 * (1786758316220-InitSchema.ts:22), `kanban_boards` and `kanban_columns` carry
 * none at all, and Postgres does not index a foreign key column just because it
 * is one. The single-board `getBoard` has always paid that cost; a project-wide
 * read pays it once per board.
 *
 * Only the columns nothing covers yet are here. `kanban_tags ("boardId")`
 * (1799000000000-KanbanTags.ts:30) and `kanban_task_assignees ("userId")`
 * (1791000000000-TaskMultipleAssignees.ts:38) already exist and are not
 * recreated.
 *
 * Idempotent, like the migrations around it: development runs with
 * `DB_SYNCHRONIZE=true`, so a developer's database may already have grown some
 * of these from the entities by the time this reaches it.
 */
export class KanbanWorkspaceIndexes1802000000000 implements MigrationInterface {
  name = 'KanbanWorkspaceIndexes1802000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // "every board in this project", the first query of the overview read and
    // of the board list page that has always been there.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_boards_projectId"
        ON "kanban_boards" ("projectId")
    `);

    // "every column on these boards" — and every findColumn on the board
    // detail route, which is the same lookup one board at a time.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_columns_boardId"
        ON "kanban_columns" ("boardId")
    `);

    // "every task on these boards". The hottest read in the module.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tasks_boardId"
        ON "kanban_tasks" ("boardId")
    `);

    // nextTaskPosition and the reorder after a move both read a single
    // column's tasks, and deleting a column cascades through this column.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tasks_columnId"
        ON "kanban_tasks" ("columnId")
    `);

    // Subtask reads, and the self-referencing cascade that deletes a card's
    // children with it.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tasks_parentTaskId"
        ON "kanban_tasks" ("parentTaskId")
    `);

    // Partial, because most cards have no deadline and an index entry per null
    // would be bulk for nothing. Overdue and due-soon are worked out in the
    // browser today; this is what lets either move onto the server without a
    // second migration.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tasks_dueDate"
        ON "kanban_tasks" ("dueDate")
        WHERE "dueDate" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Only the six created above. "IDX_5908494f802a3bb6bb3f7aaf28" on
    // kanban_tasks ("reference") belongs to InitSchema and stays.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_kanban_tasks_dueDate"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_tasks_parentTaskId"`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_kanban_tasks_columnId"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_kanban_tasks_boardId"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_columns_boardId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_kanban_boards_projectId"`,
    );
  }
}
