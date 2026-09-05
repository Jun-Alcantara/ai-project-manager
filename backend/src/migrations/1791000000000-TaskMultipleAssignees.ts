import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Moves task assignment from the single `kanban_tasks.assigneeUserId` column
 * into a `kanban_task_assignees` join table, so a task can have several people
 * on it.
 *
 * Order matters: the table is created, every existing assignment is copied
 * into it, and only then is the column dropped. Nothing is lost, and the
 * `down` puts one assignee per task back on the column.
 *
 * Idempotent throughout, for the same reason as
 * `1789000000000-SlackNotificationPreferences.ts`: development runs
 * `DB_SYNCHRONIZE=true`, so a developer's database has already grown the table
 * and lost the column from the entities by the time this migration reaches it.
 * That is also why the copy is guarded on the column still existing — on a
 * synchronized database there is nothing left to copy from.
 */
export class TaskMultipleAssignees1791000000000 implements MigrationInterface {
  name = 'TaskMultipleAssignees1791000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "kanban_task_assignees" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "taskId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_kanban_task_assignees" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_assignees_taskId"
        ON "kanban_task_assignees" ("taskId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_assignees_userId"
        ON "kanban_task_assignees" ("userId")
    `);

    // The pair has to be unique before the copy, so a re-run cannot duplicate
    // an assignment.
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_kanban_task_assignee',
      `ALTER TABLE "kanban_task_assignees"
         ADD CONSTRAINT "UQ_kanban_task_assignee" UNIQUE ("taskId", "userId")`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_task_assignees_task',
      `ALTER TABLE "kanban_task_assignees"
         ADD CONSTRAINT "FK_kanban_task_assignees_task"
         FOREIGN KEY ("taskId") REFERENCES "kanban_tasks"("id") ON DELETE CASCADE`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_task_assignees_user',
      `ALTER TABLE "kanban_task_assignees"
         ADD CONSTRAINT "FK_kanban_task_assignees_user"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );

    if (await this.hasAssigneeColumn(queryRunner)) {
      // ON CONFLICT rather than a NOT EXISTS probe: the unique constraint above
      // is the authority on what a duplicate is, so a partly-applied run
      // resumes cleanly.
      await queryRunner.query(`
        INSERT INTO "kanban_task_assignees" ("taskId", "userId")
        SELECT "id", "assigneeUserId" FROM "kanban_tasks"
         WHERE "assigneeUserId" IS NOT NULL
        ON CONFLICT ("taskId", "userId") DO NOTHING
      `);

      await queryRunner.query(
        `ALTER TABLE "kanban_tasks" DROP COLUMN "assigneeUserId"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasAssigneeColumn(queryRunner))) {
      await queryRunner.query(
        `ALTER TABLE "kanban_tasks" ADD COLUMN "assigneeUserId" uuid`,
      );
      // TypeORM's own generated name from 1786758316220-InitSchema, reused
      // deliberately: a rollback should leave the schema identical to what
      // created it, not carry a constraint under a name nothing else uses.
      await queryRunner.query(`
        ALTER TABLE "kanban_tasks"
          ADD CONSTRAINT "FK_ba99fba0e6076ecacbc3b87c50a"
          FOREIGN KEY ("assigneeUserId") REFERENCES "users"("id")
          ON DELETE SET NULL ON UPDATE NO ACTION
      `);
    }

    // One column cannot hold several people, so the oldest assignment wins and
    // the rest are dropped. This is the lossy half of the round trip and the
    // reason to take a backup before reverting a deployed release.
    await queryRunner.query(`
      UPDATE "kanban_tasks" AS t
         SET "assigneeUserId" = a."userId"
        FROM (
          SELECT DISTINCT ON ("taskId") "taskId", "userId"
            FROM "kanban_task_assignees"
           ORDER BY "taskId", "createdAt" ASC
        ) AS a
       WHERE a."taskId" = t."id"
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "kanban_task_assignees"`);
  }

  private async hasAssigneeColumn(queryRunner: QueryRunner): Promise<boolean> {
    // `query` is typed `any`; the cast is what keeps the probes below off the
    // no-unsafe-member-access rule the older migrations trip over.
    const rows = (await queryRunner.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'kanban_tasks' AND column_name = 'assigneeUserId'`,
    )) as unknown[];
    return rows.length > 0;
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
