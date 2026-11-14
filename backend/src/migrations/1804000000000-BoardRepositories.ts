import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Repositories linked per board rather than per project.
 *
 * A board may link any number of repositories and two boards may link the
 * same one, so there is no role column — only `position`, the order the board
 * lists them in. `project_repositories` is left exactly as it is: cloning, the
 * AI tools and chat still read it, and this slice does not move them.
 *
 * Backfill: every board gets one row per repository its project links today,
 * `single` / `frontend` first and `backend` after, so nothing a board could
 * reach through its project disappears from it. Only boards with no rows yet
 * are filled, so a board that already has its own set (a developer database
 * grown by `DB_SYNCHRONIZE`, or a second run) is not touched.
 *
 * Idempotent throughout, like the migrations around it.
 */
export class BoardRepositories1804000000000 implements MigrationInterface {
  name = 'BoardRepositories1804000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "board_repositories" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "boardId" uuid NOT NULL,
        "repositoryId" uuid NOT NULL,
        "position" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_board_repositories" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_board_repositories_boardId"
        ON "board_repositories" ("boardId")
    `);
    // Deleting a repository cascades through this column.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_board_repositories_repositoryId"
        ON "board_repositories" ("repositoryId")
    `);
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_board_repositories_board_repository',
      `ALTER TABLE "board_repositories"
         ADD CONSTRAINT "UQ_board_repositories_board_repository"
         UNIQUE ("boardId", "repositoryId")`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_board_repositories_board',
      `ALTER TABLE "board_repositories"
         ADD CONSTRAINT "FK_board_repositories_board"
         FOREIGN KEY ("boardId") REFERENCES "kanban_boards"("id") ON DELETE CASCADE`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_board_repositories_repository',
      `ALTER TABLE "board_repositories"
         ADD CONSTRAINT "FK_board_repositories_repository"
         FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE CASCADE`,
    );

    // DISTINCT ON collapses a project that links one repository under two
    // roles into a single row, keeping its earliest role for the ordering.
    await queryRunner.query(`
      INSERT INTO "board_repositories" ("boardId", "repositoryId", "position")
      SELECT "boardId", "repositoryId",
             (ROW_NUMBER() OVER (PARTITION BY "boardId" ORDER BY "rank", "createdAt", "repositoryId") - 1)::integer
        FROM (
          SELECT DISTINCT ON ("board"."id", "link"."repositoryId")
                 "board"."id" AS "boardId",
                 "link"."repositoryId" AS "repositoryId",
                 CASE "link"."role"
                   WHEN 'single' THEN 0
                   WHEN 'frontend' THEN 1
                   WHEN 'backend' THEN 2
                   ELSE 3
                 END AS "rank",
                 "link"."createdAt" AS "createdAt"
            FROM "kanban_boards" "board"
            JOIN "project_repositories" "link"
              ON "link"."projectId" = "board"."projectId"
           WHERE NOT EXISTS (
             SELECT 1 FROM "board_repositories" "existing"
              WHERE "existing"."boardId" = "board"."id"
           )
           ORDER BY "board"."id", "link"."repositoryId",
                    CASE "link"."role"
                      WHEN 'single' THEN 0
                      WHEN 'frontend' THEN 1
                      WHEN 'backend' THEN 2
                      ELSE 3
                    END
        ) "ranked"
      ON CONFLICT ("boardId", "repositoryId") DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "board_repositories"`);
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
