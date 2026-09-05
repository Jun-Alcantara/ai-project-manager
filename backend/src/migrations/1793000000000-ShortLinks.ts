import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Short codes for task deep links, behind the Share button.
 *
 * Both indexes are UNIQUE and both matter. `code` is the lookup key and must
 * not collide. `taskId` is what makes "get or create" safe under a race: two
 * people hitting Share at the same instant both insert, and the loser is
 * rejected by the constraint rather than quietly creating a second code for
 * the same ticket.
 *
 * Idempotent for the same reason as the migrations before it: development runs
 * `DB_SYNCHRONIZE=true`, so the table may already exist from the entity.
 */
export class ShortLinks1793000000000 implements MigrationInterface {
  name = 'ShortLinks1793000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "short_links" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" character varying(16) NOT NULL,
        "taskId" uuid NOT NULL,
        "createdByUserId" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_short_links" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_short_links_code"
        ON "short_links" ("code")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_short_links_taskId"
        ON "short_links" ("taskId")
    `);

    await this.addConstraintIfMissing(
      queryRunner,
      'FK_short_links_task',
      `ALTER TABLE "short_links"
         ADD CONSTRAINT "FK_short_links_task"
         FOREIGN KEY ("taskId") REFERENCES "kanban_tasks"("id") ON DELETE CASCADE`,
    );
    // SET NULL, not CASCADE: deleting the person who shared a link must not
    // delete the link. Other people are still using it.
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_short_links_created_by',
      `ALTER TABLE "short_links"
         ADD CONSTRAINT "FK_short_links_created_by"
         FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "short_links"`);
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
