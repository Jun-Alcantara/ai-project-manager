import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The table behind the Super Admin error log at `/admin/logs`.
 *
 * Idempotent for the same reason as `1789000000000-SlackNotificationPreferences.ts`:
 * development runs `DB_SYNCHRONIZE=true`, so a developer's database already has
 * this shape from the entity by the time the migration reaches it.
 *
 * No foreign key on `userId` on purpose — see the note on the entity. Deleting
 * an account should not erase the record of what broke while they were using it.
 */
export class ErrorLogs1790000000000 implements MigrationInterface {
  name = 'ErrorLogs1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "error_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "status" integer NOT NULL,
        "method" character varying(10) NOT NULL,
        "path" text NOT NULL,
        "name" character varying NOT NULL,
        "message" text NOT NULL,
        "stack" text,
        "userId" uuid,
        "userEmail" character varying,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_error_logs" PRIMARY KEY ("id")
      )
    `);

    // The list is always ordered by this, and the retention trim pages by it.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_error_logs_createdAt"
        ON "error_logs" ("createdAt")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_error_logs_status"
        ON "error_logs" ("status")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "error_logs"`);
  }
}
