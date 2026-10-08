import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-board tags, and the join table that puts them on cards.
 *
 * Nothing is migrated: every board starts with no tags and every task with
 * none, which is the correct starting state — a tag means what the board says
 * it means, and there is no earlier column here to infer one from.
 *
 * Idempotent throughout, like the migrations around it: development runs with
 * `DB_SYNCHRONIZE=true`, so a developer's database has already grown both
 * tables from the entities by the time this reaches it.
 */
export class KanbanTags1799000000000 implements MigrationInterface {
  name = 'KanbanTags1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "kanban_tags" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "boardId" uuid NOT NULL,
        "name" character varying NOT NULL,
        "color" character varying(7) NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_kanban_tags" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_tags_boardId"
        ON "kanban_tags" ("boardId")
    `);
    // Two tags reading the same on one board are indistinguishable on a card,
    // so the pair is unique rather than merely discouraged in the UI.
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_kanban_tag_name',
      `ALTER TABLE "kanban_tags"
         ADD CONSTRAINT "UQ_kanban_tag_name" UNIQUE ("boardId", "name")`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_tags_board',
      `ALTER TABLE "kanban_tags"
         ADD CONSTRAINT "FK_kanban_tags_board"
         FOREIGN KEY ("boardId") REFERENCES "kanban_boards"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "kanban_task_tags" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "taskId" uuid NOT NULL,
        "tagId" uuid NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_kanban_task_tags" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_tags_taskId"
        ON "kanban_task_tags" ("taskId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_kanban_task_tags_tagId"
        ON "kanban_task_tags" ("tagId")
    `);
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_kanban_task_tag',
      `ALTER TABLE "kanban_task_tags"
         ADD CONSTRAINT "UQ_kanban_task_tag" UNIQUE ("taskId", "tagId")`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_task_tags_task',
      `ALTER TABLE "kanban_task_tags"
         ADD CONSTRAINT "FK_kanban_task_tags_task"
         FOREIGN KEY ("taskId") REFERENCES "kanban_tasks"("id") ON DELETE CASCADE`,
    );
    // Cascades, so deleting a tag takes it off every card that wore it — which
    // is what "delete this tag" means to the person doing it.
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_kanban_task_tags_tag',
      `ALTER TABLE "kanban_task_tags"
         ADD CONSTRAINT "FK_kanban_task_tags_tag"
         FOREIGN KEY ("tagId") REFERENCES "kanban_tags"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // The labellings go with the tags: there is nowhere else to keep them.
    await queryRunner.query(`DROP TABLE IF EXISTS "kanban_task_tags"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "kanban_tags"`);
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
